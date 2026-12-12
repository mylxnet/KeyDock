package blackbox

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"keydock/internal/api"
	"keydock/internal/store"
)

const (
	testVersion = "9.9.9-test"
	testUserJS  = "// ==UserScript==\n// @name 密钥坞探针\n// @version 9.9.9-test\n// ==/UserScript==\n// BODY_MARKER\n"
)

type statusBody struct {
	Inited     bool   `json:"inited"`
	Version    string `json:"version"`
	ServerTime int64  `json:"serverTime"`
	Sess       string `json:"sess"`
}

// newAPIEnv 用接口规定的注入点装配一个被测 handler：注入时钟、内存静态文件、固定油猴脚本。
func newAPIEnv(t *testing.T) (h http.Handler, dbPath string, fixed time.Time) {
	t.Helper()
	dir := testTempDir(t)
	dbPath = filepath.Join(dir, "data", "keydock.db")

	s, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("为 api 测试打开 store 失败: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })

	fixed = time.Date(2026, 12, 12, 17, 0, 0, 123000000, time.FixedZone("CST", 8*3600))
	deps := api.Deps{
		Version: testVersion,
		Store:   s,
		Now:     func() time.Time { return fixed },
		Web: fstest.MapFS{
			"index.html": &fstest.MapFile{Data: []byte("<!doctype html><html><title>密钥坞 KeyDock</title><body>index-marker</body></html>")},
		},
		UserJS: func() ([]byte, error) { return []byte(testUserJS), nil },
	}
	return api.New(deps), dbPath, fixed
}

func doRequest(h http.Handler, method, target string, header http.Header) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, nil)
	for k, vs := range header {
		for _, v := range vs {
			req.Header.Add(k, v)
		}
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// checkSecurityHeaders 校验接口约定的四个安全响应头。
func checkSecurityHeaders(t *testing.T, where string, h http.Header) {
	t.Helper()
	want := map[string]string{
		"Content-Security-Policy":   "default-src 'self'; frame-ancestors 'none'",
		"X-Content-Type-Options":    "nosniff",
		"Referrer-Policy":           "no-referrer",
		"Strict-Transport-Security": "max-age=31536000",
	}
	for k, v := range want {
		if got := h.Get(k); got != v {
			t.Errorf("%s: 安全头 %s = %q，期望 %q", where, k, got, v)
		}
	}
}

// S0-T05 status JSON 字段与类型、serverTime 来自注入时钟、首次下发 kd_sess。
func TestAPIStatusJSON(t *testing.T) {
	h, _, fixed := newAPIEnv(t)
	rec := doRequest(h, http.MethodGet, "/api/v1/status", nil)

	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/status 状态码 = %d，期望 200，体: %s", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Errorf("Content-Type = %q，期望 application/json", ct)
	}
	checkSecurityHeaders(t, "status", rec.Header())

	// 用 RawMessage 校验字段存在与 JSON 类型（不依赖实现的结构体顺序）
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("status 响应不是合法 JSON: %v，体: %s", err, rec.Body.String())
	}
	for _, k := range []string{"inited", "version", "serverTime", "sess"} {
		if _, ok := raw[k]; !ok {
			t.Errorf("status JSON 缺少字段 %q，实际体: %s", k, rec.Body.String())
		}
	}
	if string(raw["inited"]) != "false" {
		t.Errorf("inited 应为 JSON 布尔 false，实际 %s", string(raw["inited"]))
	}
	if string(raw["version"]) != strconv.Quote(testVersion) {
		t.Errorf("version = %s，期望 %q", string(raw["version"]), testVersion)
	}
	if string(raw["serverTime"]) != strconv.FormatInt(fixed.UnixMilli(), 10) {
		t.Errorf("serverTime = %s，期望注入时钟的毫秒 %d", string(raw["serverTime"]), fixed.UnixMilli())
	}
	if string(raw["sess"]) != `"new"` {
		t.Errorf("首次请求 sess 应为 \"new\"，实际 %s", string(raw["sess"]))
	}
}

// S0-T05 kd_sess cookie 属性：Path=/、Secure、HttpOnly、SameSite=None、无 Expires/Max-Age；
// 带 cookie 再次请求时 sess 为 kept。
func TestAPISessionCookie(t *testing.T) {
	h, _, _ := newAPIEnv(t)

	first := doRequest(h, http.MethodGet, "/api/v1/status", nil)
	var sess *http.Cookie
	for _, c := range first.Result().Cookies() {
		if c.Name == "kd_sess" {
			sess = c
		}
	}
	if sess == nil {
		t.Fatalf("首次 status 未下发 kd_sess cookie，Set-Cookie: %v", first.Header().Values("Set-Cookie"))
	}
	if sess.Value == "" {
		t.Error("kd_sess cookie 值为空")
	}
	if sess.Path != "/" {
		t.Errorf("kd_sess Path = %q，期望 /", sess.Path)
	}
	if !sess.Secure {
		t.Error("kd_sess 缺少 Secure 属性")
	}
	if !sess.HttpOnly {
		t.Error("kd_sess 缺少 HttpOnly 属性")
	}
	if sess.SameSite != http.SameSiteNoneMode {
		t.Errorf("kd_sess SameSite = %v，期望 None", sess.SameSite)
	}
	// 无 Expires、无 Max-Age：解析后应为零值与 0
	if !sess.Expires.IsZero() {
		t.Errorf("kd_sess 不应带 Expires，实际 %v", sess.Expires)
	}
	if sess.MaxAge != 0 {
		t.Errorf("kd_sess 不应带 Max-Age，实际 %d", sess.MaxAge)
	}

	hdr := http.Header{}
	hdr.Set("Cookie", "kd_sess="+sess.Value)
	second := doRequest(h, http.MethodGet, "/api/v1/status", hdr)
	var body statusBody
	if err := json.Unmarshal(second.Body.Bytes(), &body); err != nil {
		t.Fatalf("带 cookie 的 status 响应不是合法 JSON: %v", err)
	}
	if body.Sess != "kept" {
		t.Errorf("带 kd_sess 请求时 sess = %q，期望 \"kept\"", body.Sess)
	}
	for _, c := range second.Result().Cookies() {
		if c.Name == "kd_sess" {
			t.Errorf("请求已带 kd_sess 时不应再次下发，实际 Set-Cookie: %v", second.Header().Values("Set-Cookie"))
		}
	}

	// 另一个无 cookie 的请求应下发不同的随机值。
	another := doRequest(h, http.MethodGet, "/api/v1/status", nil)
	var otherSess string
	for _, c := range another.Result().Cookies() {
		if c.Name == "kd_sess" {
			otherSess = c.Value
		}
	}
	if otherSess == "" {
		t.Error("另一次无 cookie 请求未下发 kd_sess")
	} else if otherSess == sess.Value {
		t.Errorf("两次下发的 kd_sess 相同（%q），期望随机不同", otherSess)
	}
}

// S0-T05 inited 随 vault 行变化：写入 vault 行后 status 返回 true。
func TestAPIStatusInitedFollowsVault(t *testing.T) {
	h, dbPath, _ := newAPIEnv(t)

	before := doRequest(h, http.MethodGet, "/api/v1/status", nil)
	var b1 statusBody
	if err := json.Unmarshal(before.Body.Bytes(), &b1); err != nil {
		t.Fatalf("解析 status 失败: %v", err)
	}
	if b1.Inited {
		t.Fatalf("vault 无行时 inited 应为 false，实际 true")
	}

	// 通过库文件直接写入一行 vault 数据：store 只暴露 SchemaVersion/Ping，
	// 黑盒条件下用 sqlite3 命令模拟「已完成初始化」的库。
	if _, err := exec.LookPath("sqlite3"); err != nil {
		t.Skipf("环境缺少 sqlite3 命令，无法构造已初始化的库: %v", err)
	}
	out, err := exec.Command("sqlite3", dbPath, "INSERT INTO vault(id) VALUES(1);").CombinedOutput()
	if err != nil {
		t.Fatalf("写入 vault 行失败: %v，输出: %s", err, out)
	}

	after := doRequest(h, http.MethodGet, "/api/v1/status", nil)
	var b2 statusBody
	if err := json.Unmarshal(after.Body.Bytes(), &b2); err != nil {
		t.Fatalf("解析 status 失败: %v", err)
	}
	if !b2.Inited {
		t.Errorf("vault 有行后 inited 应为 true，实际 false，体: %s", after.Body.String())
	}
}

// S0-T05 GET / 返回 Web 中的 index.html。
func TestAPIRootIndex(t *testing.T) {
	h, _, _ := newAPIEnv(t)
	rec := doRequest(h, http.MethodGet, "/", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET / 状态码 = %d，期望 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Errorf("GET / Content-Type = %q，期望 text/html", ct)
	}
	if !strings.Contains(rec.Body.String(), "密钥坞 KeyDock") {
		t.Errorf("GET / 未返回 index.html 内容，实际: %s", rec.Body.String())
	}
	checkSecurityHeaders(t, "GET /", rec.Header())
}

// S0-T05 user.js：状态码、Content-Type 与内容均来自 UserJS 注入点。
func TestAPIUserJS(t *testing.T) {
	h, _, _ := newAPIEnv(t)
	rec := doRequest(h, http.MethodGet, "/keydock.user.js", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /keydock.user.js 状态码 = %d，期望 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.EqualFold(strings.TrimSpace(ct), "application/javascript; charset=utf-8") {
		t.Errorf("Content-Type = %q，期望 application/javascript; charset=utf-8", ct)
	}
	if got := rec.Body.String(); got != testUserJS {
		t.Errorf("user.js 内容与 UserJS() 不一致:\n实际: %q\n期望: %q", got, testUserJS)
	}
	checkSecurityHeaders(t, "user.js", rec.Header())
}

// S0-T05 meta.js：只含元数据块，不含脚本主体。
func TestAPIMetaJS(t *testing.T) {
	h, _, _ := newAPIEnv(t)
	rec := doRequest(h, http.MethodGet, "/keydock.meta.js", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /keydock.meta.js 状态码 = %d，期望 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(strings.ToLower(ct), "javascript") {
		t.Errorf("meta.js Content-Type = %q，期望为 JavaScript 类型", ct)
	}
	body := rec.Body.String()
	if !strings.Contains(body, "// ==UserScript==") {
		t.Errorf("meta.js 缺少元数据起始行，实际: %q", body)
	}
	if !strings.Contains(body, "// ==/UserScript==") {
		t.Errorf("meta.js 缺少元数据结束行，实际: %q", body)
	}
	if !strings.Contains(body, "密钥坞探针") {
		t.Errorf("meta.js 未包含元数据内容，实际: %q", body)
	}
	if strings.Contains(body, "BODY_MARKER") {
		t.Errorf("meta.js 不应包含脚本主体，实际: %q", body)
	}
	checkSecurityHeaders(t, "meta.js", rec.Header())
}

// S0-T05 404/405 错误体与安全头。
func TestAPIErrorResponses(t *testing.T) {
	h, _, _ := newAPIEnv(t)

	notFound := doRequest(h, http.MethodGet, "/api/v1/not-exist", nil)
	if notFound.Code != http.StatusNotFound {
		t.Errorf("未知 /api/ 路径状态码 = %d，期望 404", notFound.Code)
	}
	if err := assertErrorBody(notFound, "NOT_FOUND"); err != nil {
		t.Errorf("404 错误体不符合约定: %v，体: %s", err, notFound.Body.String())
	}
	checkSecurityHeaders(t, "404", notFound.Header())

	badMethod := doRequest(h, http.MethodPost, "/api/v1/status", nil)
	if badMethod.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST /api/v1/status 状态码 = %d，期望 405", badMethod.Code)
	}
	if err := assertErrorBody(badMethod, "METHOD_NOT_ALLOWED"); err != nil {
		t.Errorf("405 错误体不符合约定: %v，体: %s", err, badMethod.Body.String())
	}
	checkSecurityHeaders(t, "405", badMethod.Header())
}

// assertErrorBody 校验 {"error":{"code":...,"message":...}} 结构。
func assertErrorBody(rec *httptest.ResponseRecorder, wantCode string) error {
	var body struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		return err
	}
	if body.Error.Code != wantCode {
		return fmt.Errorf("error.code = %q，期望 %q", body.Error.Code, wantCode)
	}
	if strings.TrimSpace(body.Error.Message) == "" {
		return errors.New("error.message 为空")
	}
	return nil
}
