package api

import (
	"database/sql"
	"encoding/json"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"keydock/internal/store"

	_ "modernc.org/sqlite"
)

const sampleUserJS = `// ==UserScript==
// @name         密钥坞探针
// @version      9.9.9
// @match        *://*/*
// ==/UserScript==
console.log('probe body');
`

type statusBody struct {
	Inited     bool   `json:"inited"`
	Version    string `json:"version"`
	ServerTime int64  `json:"serverTime"`
	Sess       string `json:"sess"`
}

type errorBody struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func openTestStore(t *testing.T) (*store.Store, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "keydock.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatalf("打开测试库失败: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s, path
}

// insertVault 通过独立连接写入 vault 行，模拟已初始化。
func insertVault(t *testing.T, path string) {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(`INSERT INTO vault(id) VALUES(1)`); err != nil {
		t.Fatalf("写入 vault 失败: %v", err)
	}
}

func newTestHandler(t *testing.T, s *store.Store) http.Handler {
	now := time.Date(2026, 12, 12, 17, 35, 0, 0, time.FixedZone("CST", 8*3600))
	web := fstest.MapFS{
		"index.html":       &fstest.MapFile{Data: []byte("<!doctype html><title>密钥坞 KeyDock</title>")},
		"icon.svg":         &fstest.MapFile{Data: []byte("<svg></svg>")},
		"shared/crypto.js": &fstest.MapFile{Data: []byte("globalThis.KDCrypto = {};")},
		"shared/psl.js":    &fstest.MapFile{Data: []byte("globalThis.KDPsl = {};")},
	}
	return New(Deps{
		Version: "1.0.0",
		Store:   s,
		Now:     func() time.Time { return now },
		Web:     web,
		UserJS:  func() ([]byte, error) { return []byte(sampleUserJS), nil },
	})
}

func do(t *testing.T, h http.Handler, method, target string, hdr map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, nil)
	req.RemoteAddr = "192.168.1.50:40000" // 默认内网来源；公网限制由专门用例验证
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestStatusNewSession(t *testing.T) {
	s, _ := openTestStore(t)
	h := newTestHandler(t, s)

	rec := do(t, h, http.MethodGet, "/api/v1/status", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("状态码 = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Fatalf("Content-Type = %q", ct)
	}
	var body statusBody
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("解析 JSON 失败: %v (%s)", err, rec.Body.String())
	}
	if body.Version != "1.0.0" {
		t.Fatalf("version = %q", body.Version)
	}
	if body.Inited {
		t.Fatal("inited 应为 false")
	}
	wantTime := time.Date(2026, 12, 12, 17, 35, 0, 0, time.FixedZone("CST", 8*3600)).UnixMilli()
	if body.ServerTime != wantTime {
		t.Fatalf("serverTime = %d, want %d", body.ServerTime, wantTime)
	}
	if body.Sess != "new" {
		t.Fatalf("sess = %q, want new", body.Sess)
	}

	cookies := rec.Header().Values("Set-Cookie")
	if len(cookies) != 1 {
		t.Fatalf("Set-Cookie 数量 = %d, want 1: %v", len(cookies), cookies)
	}
	sc := cookies[0]
	if !strings.HasPrefix(sc, "kd_sess=") {
		t.Fatalf("cookie 名不符: %q", sc)
	}
	for _, attr := range []string{"Path=/", "Secure", "HttpOnly", "SameSite=None"} {
		if !strings.Contains(sc, attr) {
			t.Fatalf("cookie 缺少属性 %q: %q", attr, sc)
		}
	}
	if !strings.Contains(sc, "Max-Age=604800") {
		t.Fatalf("cookie 应记住 7 天（Max-Age=604800）: %q", sc)
	}
}

func TestStatusKeepsSessionAndInited(t *testing.T) {
	s, path := openTestStore(t)
	h := newTestHandler(t, s)

	rec := do(t, h, http.MethodGet, "/api/v1/status", map[string]string{"Cookie": "kd_sess=abc"})
	if rec.Code != http.StatusOK {
		t.Fatalf("状态码 = %d", rec.Code)
	}
	var body statusBody
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Sess != "kept" {
		t.Fatalf("sess = %q, want kept", body.Sess)
	}
	if len(rec.Header().Values("Set-Cookie")) != 0 {
		t.Fatalf("已带 cookie 时不应重复下发: %v", rec.Header().Values("Set-Cookie"))
	}

	insertVault(t, path)
	rec = do(t, h, http.MethodGet, "/api/v1/status", map[string]string{"Cookie": "kd_sess=abc"})
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if !body.Inited {
		t.Fatal("写入 vault 后 inited 应为 true")
	}
}

func TestNotFoundAndMethodNotAllowed(t *testing.T) {
	s, _ := openTestStore(t)
	h := newTestHandler(t, s)

	rec := do(t, h, http.MethodGet, "/api/v1/nope", nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("404 状态码 = %d", rec.Code)
	}
	var eb errorBody
	if err := json.Unmarshal(rec.Body.Bytes(), &eb); err != nil {
		t.Fatalf("解析错误体失败: %v", err)
	}
	if eb.Error.Code != "NOT_FOUND" || eb.Error.Message == "" {
		t.Fatalf("错误体不符: %+v", eb)
	}

	rec = do(t, h, http.MethodPost, "/api/v1/status", nil)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("405 状态码 = %d", rec.Code)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &eb); err != nil {
		t.Fatalf("解析错误体失败: %v", err)
	}
	if eb.Error.Code != "METHOD_NOT_ALLOWED" || eb.Error.Message == "" {
		t.Fatalf("错误体不符: %+v", eb)
	}
}

func TestSecurityHeaders(t *testing.T) {
	s, _ := openTestStore(t)
	h := newTestHandler(t, s)

	for _, target := range []string{"/api/v1/status", "/api/v1/nope", "/"} {
		rec := do(t, h, http.MethodGet, target, nil)
		want := map[string]string{
			"Content-Security-Policy":   "default-src 'self'; frame-ancestors 'none'",
			"X-Content-Type-Options":    "nosniff",
			"Referrer-Policy":           "no-referrer",
			"Strict-Transport-Security": "max-age=31536000",
		}
		for k, v := range want {
			if got := rec.Header().Get(k); got != v {
				t.Fatalf("%s 的 %s = %q, want %q", target, k, got, v)
			}
		}
	}
}

func TestIndexAndUserScripts(t *testing.T) {
	s, _ := openTestStore(t)
	h := newTestHandler(t, s)

	rec := do(t, h, http.MethodGet, "/", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("首页状态码 = %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Fatalf("首页 Content-Type = %q", ct)
	}
	if !strings.Contains(rec.Body.String(), "密钥坞 KeyDock") {
		t.Fatalf("首页内容不符: %s", rec.Body.String())
	}

	rec = do(t, h, http.MethodGet, "/keydock.user.js", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("user.js 状态码 = %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/javascript; charset=utf-8" {
		t.Fatalf("user.js Content-Type = %q", ct)
	}
	if !strings.Contains(rec.Body.String(), "probe body") {
		t.Fatalf("user.js 内容不符: %s", rec.Body.String())
	}

	rec = do(t, h, http.MethodGet, "/keydock.meta.js", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("meta.js 状态码 = %d", rec.Code)
	}
	meta := rec.Body.String()
	if !strings.HasPrefix(meta, metaStart) || !strings.HasSuffix(strings.TrimSpace(meta), metaEnd) {
		t.Fatalf("meta.js 内容不符: %q", meta)
	}
	if strings.Contains(meta, "probe body") {
		t.Fatalf("meta.js 不应包含脚本正文: %q", meta)
	}
}

func TestStaticFile(t *testing.T) {
	s, _ := openTestStore(t)
	h := newTestHandler(t, s)

	rec := do(t, h, http.MethodGet, "/icon.svg", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("icon.svg 状态码 = %d", rec.Code)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-cache, must-revalidate" {
		t.Fatalf("静态资源 Cache-Control = %q，升级后可能沿用旧副本", got)
	}
	body, _ := io.ReadAll(rec.Body)
	if string(body) != "<svg></svg>" {
		t.Fatalf("icon.svg 内容不符: %q", string(body))
	}

	recReq := httptest.NewRequest(http.MethodGet, "/missing.txt", nil)
	rec = httptest.NewRecorder()
	fsHandler := newTestHandler(t, s)
	fsHandler.ServeHTTP(rec, recReq)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("缺失静态文件状态码 = %d, want 404", rec.Code)
	}
}

func TestExtractMeta(t *testing.T) {
	meta, err := extractMeta([]byte(sampleUserJS))
	if err != nil {
		t.Fatalf("extractMeta 失败: %v", err)
	}
	if !strings.HasPrefix(string(meta), metaStart) || !strings.HasSuffix(string(meta), metaEnd+"\n") {
		t.Fatalf("元数据块不符: %q", string(meta))
	}
	if _, err := extractMeta([]byte("console.log(1)")); err == nil {
		t.Fatal("缺少元数据块应返回错误")
	}
}

// 确保 fs.FS 接口用于静态文件的写法可编译。
var _ fs.FS = fstest.MapFS{}

func TestSharedModules(t *testing.T) {
	s, _ := openTestStore(t)
	h := newTestHandler(t, s)

	for _, name := range []string{"crypto.js", "psl.js"} {
		rec := do(t, h, http.MethodGet, "/shared/"+name, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s 状态码 = %d, want 200", name, rec.Code)
		}
		if ct := rec.Header().Get("Content-Type"); ct != "application/javascript; charset=utf-8" {
			t.Fatalf("%s Content-Type = %q", name, ct)
		}
		if rec.Body.Len() == 0 {
			t.Fatalf("%s 内容为空", name)
		}
		if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
			t.Fatalf("%s 缺少安全头: %q", name, got)
		}
	}

	rec := do(t, h, http.MethodGet, "/shared/other.js", nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("白名单外模块状态码 = %d, want 404", rec.Code)
	}
	rec = do(t, h, http.MethodPost, "/shared/crypto.js", nil)
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST /shared/crypto.js 状态码 = %d, want 405", rec.Code)
	}
}

func TestTestPages(t *testing.T) {
	s, _ := openTestStore(t)
	web := fstest.MapFS{
		"index.html": &fstest.MapFile{Data: []byte("<!doctype html>")},
	}
	mk := func(d Deps) http.Handler {
		d.Version = "1.0.0"
		d.Store = s
		d.Web = web
		d.UserJS = func() ([]byte, error) { return []byte(sampleUserJS), nil }
		return New(d)
	}

	// 默认关闭：404。
	h := mk(Deps{})
	rec := do(t, h, http.MethodGet, "/test/crypto.test.html", nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("未开启时状态码 = %d, want 404", rec.Code)
	}

	// 开启但无 TestFS：404。
	h = mk(Deps{TestPages: true})
	rec = do(t, h, http.MethodGet, "/test/crypto.test.html", nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("无 TestFS 时状态码 = %d, want 404", rec.Code)
	}

	// 开启且有 TestFS：200 + text/html + 放宽 CSP。
	h = mk(Deps{
		TestPages: true,
		TestFS: fstest.MapFS{
			"crypto.test.html": &fstest.MapFile{Data: []byte("<html>自检</html>")},
		},
	})
	rec = do(t, h, http.MethodGet, "/test/crypto.test.html", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("开启时状态码 = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "text/html; charset=utf-8" {
		t.Fatalf("测试页 Content-Type = %q", ct)
	}
	if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "unsafe-inline") {
		t.Fatalf("测试页 CSP 应放宽内联脚本: %q", csp)
	}
	if !strings.Contains(rec.Body.String(), "自检") {
		t.Fatalf("测试页内容不符: %s", rec.Body.String())
	}

	// 缺失文件与路径穿越：404。
	for _, target := range []string{"/test/nope.html", "/test/../app.css"} {
		rec = do(t, h, http.MethodGet, target, nil)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s 状态码 = %d, want 404", target, rec.Code)
		}
	}
}
