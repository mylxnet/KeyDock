package api

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"keydock/internal/logx"
	"keydock/internal/store"
)

// testClock 为可推进的注入时钟。
type testClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *testClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

const (
	tDeviceA = "device_0123456789abcdef"
	tDeviceB = "device_fedcba9876543210"
)

var (
	tAuthKey = bytes.Repeat([]byte{0x11}, 32)
	tRKAuth  = bytes.Repeat([]byte{0x22}, 32)
	tNewKey  = bytes.Repeat([]byte{0x33}, 32)
	tNewRK   = bytes.Repeat([]byte{0x44}, 32)
)

func b64(b []byte) string { return base64.StdEncoding.EncodeToString(b) }

func cipherJSON() string {
	return `{"v":1,"iv":"AAAAAAAAAAAAAAAA","ct":"AAAAAAAAAAAAAAAAAAAAAA=="}`
}

type testEnv struct {
	store *store.Store
	h     http.Handler
	clock *testClock
}

func newTestEnv(t *testing.T) *testEnv {
	t.Helper()
	clock := &testClock{t: time.Date(2026, 12, 12, 20, 0, 0, 0, time.UTC)}
	path := filepath.Join(t.TempDir(), "keydock.db")
	st, err := store.OpenWith(path, store.Options{Now: clock.Now})
	if err != nil {
		t.Fatalf("打开测试库失败: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	h := New(Deps{
		Version: "1.0.0",
		Store:   st,
		Now:     clock.Now,
	})
	return &testEnv{store: st, h: h, clock: clock}
}

func (e *testEnv) request(t *testing.T, method, target string, body any, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	var r io.Reader
	if body != nil {
		switch v := body.(type) {
		case string:
			r = strings.NewReader(v)
		case []byte:
			r = bytes.NewReader(v)
		default:
			data, err := json.Marshal(v)
			if err != nil {
				t.Fatalf("序列化请求体失败: %v", err)
			}
			r = bytes.NewReader(data)
		}
	}
	req := httptest.NewRequest(method, target, r)
	// 默认模拟内网来源：A1 访问控制下后台与敏感接口仅允许私网来源；
	// 验证公网来源限制的用例用 requestFrom 显式指定地址。
	req.RemoteAddr = "192.168.1.50:40000"
	if headers == nil {
		headers = map[string]string{}
	}
	if _, ok := headers["X-KD-Device"]; !ok {
		// 由调用方显式传入；这里不自动补。
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		if v == "" {
			req.Header.Del(k)
			continue
		}
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

type apiErr struct {
	Error struct {
		Code       string `json:"code"`
		Message    string `json:"message"`
		RetryAfter int    `json:"retryAfter"`
	} `json:"error"`
	RetryAfter int `json:"retryAfter"`
}

func decodeErr(t *testing.T, rec *httptest.ResponseRecorder) apiErr {
	t.Helper()
	var e apiErr
	if err := json.Unmarshal(rec.Body.Bytes(), &e); err != nil {
		t.Fatalf("解析错误体失败: %v (%s)", err, rec.Body.String())
	}
	return e
}

func initBody(authKey, rkAuth []byte) map[string]any {
	return map[string]any{
		"kdfSalt":     b64(bytes.Repeat([]byte{1}, 16)),
		"kdfIter":     100000,
		"authKey":     b64(authKey),
		"wrappedVK":   cipherJSON(),
		"rkSalt":      b64(bytes.Repeat([]byte{2}, 16)),
		"rkAuth":      b64(rkAuth),
		"wrappedVKRk": cipherJSON(),
		"deviceName":  "测试设备",
	}
}

func (e *testEnv) initOK(t *testing.T) (token string) {
	t.Helper()
	rec := e.request(t, http.MethodPost, "/api/v1/init", initBody(tAuthKey, tRKAuth),
		map[string]string{"X-KD-Device": tDeviceA, "User-Agent": "Mozilla/5.0 Chrome/120"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("init 状态码 = %d, 体=%s", rec.Code, rec.Body.String())
	}
	var tr tokenResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &tr); err != nil {
		t.Fatalf("解析 init 响应失败: %v", err)
	}
	if tr.Token == "" || tr.ExpiresAt == 0 {
		t.Fatalf("init 响应不完整: %+v", tr)
	}
	return tr.Token
}

func TestInitPreloginLogin(t *testing.T) {
	e := newTestEnv(t)

	// 未初始化：prelogin / login 404。
	rec := e.request(t, http.MethodGet, "/api/v1/prelogin", nil, nil)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("未初始化 prelogin = %d, want 404", rec.Code)
	}
	if code := decodeErr(t, rec).Error.Code; code != "NOT_INITED" {
		t.Fatalf("错误码 = %q", code)
	}
	rec = e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tAuthKey)},
		map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusNotFound {
		t.Fatalf("未初始化 login = %d, want 404", rec.Code)
	}

	// init 缺设备头 / 非法字段。
	rec = e.request(t, http.MethodPost, "/api/v1/init", initBody(tAuthKey, tRKAuth), nil)
	if rec.Code != http.StatusBadRequest || decodeErr(t, rec).Error.Code != "BAD_DEVICE" {
		t.Fatalf("缺设备头 = %d %s", rec.Code, rec.Body.String())
	}
	bad := initBody(tAuthKey, tRKAuth)
	bad["kdfIter"] = 99999
	rec = e.request(t, http.MethodPost, "/api/v1/init", bad, map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("iter 过小 = %d, want 400", rec.Code)
	}
	bad = initBody(tAuthKey, tRKAuth)
	bad["authKey"] = b64(bytes.Repeat([]byte{1}, 31))
	rec = e.request(t, http.MethodPost, "/api/v1/init", bad, map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("authKey 长度错误 = %d, want 400", rec.Code)
	}
	bad = initBody(tAuthKey, tRKAuth)
	bad["wrappedVK"] = "not-json"
	rec = e.request(t, http.MethodPost, "/api/v1/init", bad, map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("wrappedVK 非法 = %d, want 400", rec.Code)
	}

	e.initOK(t)

	// 重复初始化 409。
	rec = e.request(t, http.MethodPost, "/api/v1/init", initBody(tAuthKey, tRKAuth),
		map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusConflict || decodeErr(t, rec).Error.Code != "ALREADY_INITED" {
		t.Fatalf("重复 init = %d %s", rec.Code, rec.Body.String())
	}

	// prelogin 返回 salt 与迭代次数。
	rec = e.request(t, http.MethodGet, "/api/v1/prelogin", nil, nil)
	var pre struct {
		KdfSalt string `json:"kdfSalt"`
		KdfIter int    `json:"kdfIter"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &pre); err != nil {
		t.Fatalf("解析 prelogin 失败: %v", err)
	}
	if pre.KdfIter != 100000 || pre.KdfSalt != b64(bytes.Repeat([]byte{1}, 16)) {
		t.Fatalf("prelogin = %+v", pre)
	}

	// 错误密码 401 并写 fail 记录。
	rec = e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(bytes.Repeat([]byte{0x99}, 32))},
		map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusUnauthorized || decodeErr(t, rec).Error.Code != "AUTH_FAILED" {
		t.Fatalf("错误密码 = %d %s", rec.Code, rec.Body.String())
	}
	if n, err := e.store.CountUnlocks(tDeviceA, "fail"); err != nil || n != 1 {
		t.Fatalf("fail 解锁记录 = %d, %v", n, err)
	}

	// 正确密码 200，返回 wrappedVK。
	rec = e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tAuthKey), "deviceName": "我的电脑"},
		map[string]string{"X-KD-Device": tDeviceA, "User-Agent": "Mozilla/5.0 Firefox/121"})
	if rec.Code != http.StatusOK {
		t.Fatalf("正确密码 = %d %s", rec.Code, rec.Body.String())
	}
	var lr struct {
		Token     string `json:"token"`
		ExpiresAt int64  `json:"expiresAt"`
		WrappedVK string `json:"wrappedVK"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &lr); err != nil {
		t.Fatal(err)
	}
	if lr.Token == "" || lr.WrappedVK != cipherJSON() {
		t.Fatalf("登录响应不完整: %+v", lr)
	}
}

func TestLockedAndGlobalRateLimit(t *testing.T) {
	e := newTestEnv(t)
	e.initOK(t)
	wrong := map[string]any{"authKey": b64(bytes.Repeat([]byte{0x99}, 32))}
	hdr := map[string]string{"X-KD-Device": tDeviceA}

	for i := 1; i <= 5; i++ {
		rec := e.request(t, http.MethodPost, "/api/v1/login", wrong, hdr)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("第 %d 次错误 = %d, want 401", i, rec.Code)
		}
	}
	// 第 6 次即使凭证正确也 429，并带 Retry-After 与 retryAfter。
	rec := e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tAuthKey)}, hdr)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("锁定后 = %d, want 429: %s", rec.Code, rec.Body.String())
	}
	body := decodeErr(t, rec)
	if body.Error.Code != "LOCKED" || body.Error.RetryAfter <= 0 || body.RetryAfter <= 0 {
		t.Fatalf("LOCKED 体不符: %+v", body)
	}
	if ra := rec.Header().Get("Retry-After"); ra == "" {
		t.Fatal("LOCKED 应设置 Retry-After 响应头")
	}

	// 15 分钟后解锁。
	e.clock.Advance(15 * time.Minute)
	rec = e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tAuthKey)}, hdr)
	if rec.Code != http.StatusOK {
		t.Fatalf("解锁后 = %d, want 200: %s", rec.Code, rec.Body.String())
	}

	// 全局限流：独立实例，默认每分钟 20 次。
	e2 := newTestEnv(t)
	e2.initOK(t)
	for i := 0; i < 20; i++ {
		rec := e2.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tAuthKey)}, hdr)
		if rec.Code != http.StatusOK {
			t.Fatalf("全局第 %d 次成功登录 = %d: %s", i+1, rec.Code, rec.Body.String())
		}
	}
	rec = e2.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tAuthKey)}, hdr)
	if rec.Code != http.StatusTooManyRequests || decodeErr(t, rec).Error.Code != "RATE_LIMITED" {
		t.Fatalf("第 21 次 = %d %s", rec.Code, rec.Body.String())
	}
}

func TestTokenEndpoints(t *testing.T) {
	e := newTestEnv(t)
	tok := e.initOK(t)
	hdr := map[string]string{"Authorization": "Bearer " + tok, "X-KD-Device": tDeviceA}

	// 无效令牌与不存在一律 401。
	rec := e.request(t, http.MethodGet, "/api/v1/devices", nil, map[string]string{"Authorization": "Bearer nope"})
	if rec.Code != http.StatusUnauthorized || decodeErr(t, rec).Error.Code != "UNAUTHORIZED" {
		t.Fatalf("无效令牌 = %d %s", rec.Code, rec.Body.String())
	}

	// refresh 后旧令牌 401，新令牌可用。
	rec = e.request(t, http.MethodPost, "/api/v1/token/refresh", nil, hdr)
	if rec.Code != http.StatusOK {
		t.Fatalf("refresh = %d %s", rec.Code, rec.Body.String())
	}
	var tr tokenResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &tr); err != nil {
		t.Fatal(err)
	}
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil, hdr)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("旧令牌 = %d, want 401", rec.Code)
	}
	newHdr := map[string]string{"Authorization": "Bearer " + tr.Token, "X-KD-Device": tDeviceA}
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil, newHdr)
	if rec.Code != http.StatusOK {
		t.Fatalf("新令牌 = %d %s", rec.Code, rec.Body.String())
	}

	// logout 后 401。
	rec = e.request(t, http.MethodPost, "/api/v1/logout", nil, newHdr)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("logout = %d", rec.Code)
	}
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil, newHdr)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("logout 后 = %d, want 401", rec.Code)
	}

	// revoke-all 吊销全部令牌（含当前）。
	tok2 := e.initOKLoginHelper(t)
	h2 := map[string]string{"Authorization": "Bearer " + tok2, "X-KD-Device": tDeviceA}
	rec = e.request(t, http.MethodPost, "/api/v1/sessions/revoke-all", nil, h2)
	if rec.Code != http.StatusOK {
		t.Fatalf("revoke-all = %d %s", rec.Code, rec.Body.String())
	}
	var rr struct {
		Revoked int `json:"revoked"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &rr); err != nil || rr.Revoked < 1 {
		t.Fatalf("revoked = %+v, %v", rr, err)
	}
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil, h2)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("revoke-all 后 = %d, want 401", rec.Code)
	}
}

func (e *testEnv) initOKLoginHelper(t *testing.T) string {
	t.Helper()
	rec := e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tAuthKey)},
		map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusOK {
		t.Fatalf("辅助登录 = %d %s", rec.Code, rec.Body.String())
	}
	var tr tokenResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &tr); err != nil {
		t.Fatal(err)
	}
	return tr.Token
}

func TestDevicesAndUnlocks(t *testing.T) {
	e := newTestEnv(t)
	tok := e.initOK(t)
	hA := map[string]string{"Authorization": "Bearer " + tok, "X-KD-Device": tDeviceA}

	// 第二个设备用 Firefox 登录。
	rec := e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tAuthKey), "deviceName": "笔记本"},
		map[string]string{"X-KD-Device": tDeviceB, "User-Agent": "Mozilla/5.0 Firefox/121"})
	if rec.Code != http.StatusOK {
		t.Fatalf("第二设备登录 = %d %s", rec.Code, rec.Body.String())
	}
	var tokB tokenResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &tokB); err != nil {
		t.Fatal(err)
	}
	hB := map[string]string{"Authorization": "Bearer " + tokB.Token, "X-KD-Device": tDeviceB}

	// 设备列表：kind、loggedIn、failCount。
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil, hA)
	if rec.Code != http.StatusOK {
		t.Fatalf("devices = %d %s", rec.Code, rec.Body.String())
	}
	var list []deviceResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("设备数 = %d, want 2: %+v", len(list), list)
	}
	kinds := map[string]string{}
	for _, d := range list {
		kinds[d.ID] = d.Kind
		if !d.LoggedIn {
			t.Fatalf("设备应处于登录状态: %+v", d)
		}
	}
	if kinds[tDeviceA] != "Chrome" || kinds[tDeviceB] != "Firefox" {
		t.Fatalf("kind 判断不符: %+v", kinds)
	}

	// 改名边界：0/31 失败，30 成功。
	for _, name := range []string{"", strings.Repeat("中", 31)} {
		rec = e.request(t, http.MethodPatch, "/api/v1/devices/"+tDeviceB, map[string]any{"name": name}, hB)
		if rec.Code != http.StatusBadRequest || decodeErr(t, rec).Error.Code != "BAD_NAME" {
			t.Fatalf("改名 %q = %d %s", name, rec.Code, rec.Body.String())
		}
	}
	name30 := strings.Repeat("中", 30)
	rec = e.request(t, http.MethodPatch, "/api/v1/devices/"+tDeviceB, map[string]any{"name": name30}, hB)
	if rec.Code != http.StatusOK {
		t.Fatalf("30 字改名 = %d %s", rec.Code, rec.Body.String())
	}
	rec = e.request(t, http.MethodPatch, "/api/v1/devices/device_0000000000000000", map[string]any{"name": "x"}, hA)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("改名不存在设备 = %d, want 404", rec.Code)
	}

	// 离线补传：>100、超出 Now+5min 拒绝；正常写入。
	many := make([]map[string]int64, 101)
	for i := range many {
		many[i] = map[string]int64{"at": e.clock.Now().UnixMilli() - int64(i)}
	}
	rec = e.request(t, http.MethodPost, "/api/v1/unlocks/offline", map[string]any{"items": many}, hA)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("101 条 = %d, want 400", rec.Code)
	}
	future := []map[string]int64{{"at": e.clock.Now().Add(6 * time.Minute).UnixMilli()}}
	rec = e.request(t, http.MethodPost, "/api/v1/unlocks/offline", map[string]any{"items": future}, hA)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("未来时间 = %d, want 400", rec.Code)
	}
	valid := []map[string]int64{
		{"at": e.clock.Now().UnixMilli() - 2000},
		{"at": e.clock.Now().UnixMilli() - 1000},
	}
	rec = e.request(t, http.MethodPost, "/api/v1/unlocks/offline", map[string]any{"items": valid}, hA)
	if rec.Code != http.StatusOK {
		t.Fatalf("离线补传 = %d %s", rec.Code, rec.Body.String())
	}
	var add struct {
		Added int `json:"added"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &add); err != nil || add.Added != 2 {
		t.Fatalf("added = %+v, %v", add, err)
	}

	// 解锁记录降序、ip=—、result=offline。
	rec = e.request(t, http.MethodGet, "/api/v1/devices/"+tDeviceA+"/unlocks", nil, hA)
	if rec.Code != http.StatusOK {
		t.Fatalf("unlocks = %d %s", rec.Code, rec.Body.String())
	}
	var unlocks []unlockResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &unlocks); err != nil {
		t.Fatal(err)
	}
	if len(unlocks) < 3 {
		t.Fatalf("解锁记录数 = %d", len(unlocks))
	}
	for i := 1; i < len(unlocks); i++ {
		if unlocks[i-1].At < unlocks[i].At {
			t.Fatalf("解锁记录未按 at 降序: %+v", unlocks)
		}
	}
	off := 0
	for _, u := range unlocks {
		if u.Result == "offline" {
			off++
			if u.IP != "—" {
				t.Fatalf("offline ip = %q", u.IP)
			}
		}
	}
	if off != 2 {
		t.Fatalf("offline 记录数 = %d, want 2", off)
	}

	// 删除一条解锁记录。
	delID := unlocks[0].ID
	rec = e.request(t, http.MethodDelete, fmt.Sprintf("/api/v1/unlocks/%d", delID), nil, hA)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("删除解锁记录 = %d", rec.Code)
	}
	rec = e.request(t, http.MethodDelete, "/api/v1/unlocks/99999", nil, hA)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("删除不存在记录 = %d, want 404", rec.Code)
	}

	// 删除设备连带令牌：删除 B 后 B 的令牌 401。
	rec = e.request(t, http.MethodDelete, "/api/v1/devices/"+tDeviceB, nil, hA)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("删除设备 = %d %s", rec.Code, rec.Body.String())
	}
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil, hB)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("删除设备后令牌 = %d, want 401", rec.Code)
	}
	rec = e.request(t, http.MethodGet, "/api/v1/devices/"+tDeviceA+"/unlocks", nil, hB)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("删除设备后解锁记录 = %d, want 401", rec.Code)
	}

	// 删除当前设备：当前令牌随即 401。
	rec = e.request(t, http.MethodDelete, "/api/v1/devices/"+tDeviceA, nil, hA)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("删除当前设备 = %d", rec.Code)
	}
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil, hA)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("删除当前设备后 = %d, want 401", rec.Code)
	}
}

func TestRecoverFlow(t *testing.T) {
	e := newTestEnv(t)
	oldToken := e.initOK(t)

	rec := e.request(t, http.MethodGet, "/api/v1/recover/prelogin", nil, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("recover/prelogin = %d", rec.Code)
	}
	var pre struct {
		RkSalt  string `json:"rkSalt"`
		KdfIter int    `json:"kdfIter"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &pre); err != nil || pre.RkSalt == "" || pre.KdfIter != 100000 {
		t.Fatalf("recover/prelogin 体 = %+v, %v", pre, err)
	}

	body := map[string]any{
		"rkAuth":      b64(tRKAuth),
		"kdfSalt":     b64(bytes.Repeat([]byte{3}, 16)),
		"authKey":     b64(tNewKey),
		"wrappedVK":   cipherJSON(),
		"rkSalt":      b64(bytes.Repeat([]byte{4}, 16)),
		"rkAuthNew":   b64(tNewRK),
		"wrappedVKRk": cipherJSON(),
		"deviceName":  "恢复设备",
	}
	rec = e.request(t, http.MethodPost, "/api/v1/recover", body, map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusOK {
		t.Fatalf("recover = %d %s", rec.Code, rec.Body.String())
	}
	var tr tokenResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &tr); err != nil || tr.Token == "" {
		t.Fatalf("recover 响应 = %+v, %v", tr, err)
	}

	// 旧令牌全部失效（含当前设备旧令牌）。
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil, map[string]string{"Authorization": "Bearer " + oldToken})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("恢复后旧令牌 = %d, want 401", rec.Code)
	}
	// 新令牌可用。
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil, map[string]string{"Authorization": "Bearer " + tr.Token})
	if rec.Code != http.StatusOK {
		t.Fatalf("恢复后新令牌 = %d %s", rec.Code, rec.Body.String())
	}
	// 旧主密码失效，新主密码可登录。
	rec = e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tAuthKey)},
		map[string]string{"X-KD-Device": tDeviceB})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("旧主密码 = %d, want 401", rec.Code)
	}
	rec = e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tNewKey)},
		map[string]string{"X-KD-Device": tDeviceB})
	if rec.Code != http.StatusOK {
		t.Fatalf("新主密码 = %d %s", rec.Code, rec.Body.String())
	}
	// 旧 rkAuth 失效。
	rec = e.request(t, http.MethodPost, "/api/v1/recover", body, map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("旧 rkAuth = %d, want 401 (%s)", rec.Code, rec.Body.String())
	}
	// vault_version +1。
	v, err := e.store.GetVault()
	if err != nil || v.VaultVersion != 2 {
		t.Fatalf("vault_version = %+v, %v", v, err)
	}
}

func TestSecurityAndLogging(t *testing.T) {
	clock := &testClock{t: time.Now()}
	path := filepath.Join(t.TempDir(), "keydock.db")
	st, err := store.OpenWith(path, store.Options{Now: clock.Now})
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	logDir := filepath.Join(t.TempDir(), "logs")
	var buf bytes.Buffer
	logger, err := logx.New(&buf, logDir, "INFO", clock.Now)
	if err != nil {
		t.Fatal(err)
	}
	defer logger.Close()

	h := New(Deps{Version: "1.0.0", Store: st, Now: clock.Now, Logger: logger})
	e := &testEnv{store: st, h: h, clock: clock}

	// 请求体 1 MB + 1 字节 → 413。
	big := make([]byte, maxBody+1)
	for i := range big {
		big[i] = 'a'
	}
	rec := e.request(t, http.MethodPost, "/api/v1/init", big, map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusRequestEntityTooLarge || decodeErr(t, rec).Error.Code != "TOO_LARGE" {
		t.Fatalf("超大请求体 = %d %s", rec.Code, rec.Body.String())
	}

	e.initOK(t)

	// 登录成功/失败各一次，日志与错误响应中不得出现 authKey 或令牌原文。
	wrong := b64(bytes.Repeat([]byte{0x99}, 32))
	rec = e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": wrong},
		map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("错误登录 = %d", rec.Code)
	}
	if strings.Contains(rec.Body.String(), wrong) {
		t.Fatal("错误响应不应回显 authKey")
	}
	rec = e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tAuthKey)},
		map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusOK {
		t.Fatalf("正确登录 = %d %s", rec.Code, rec.Body.String())
	}
	var tr tokenResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &tr); err != nil {
		t.Fatal(err)
	}
	_ = logger.Close()

	logs := buf.String()
	entries, err := os.ReadDir(logDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, ent := range entries {
		data, err := os.ReadFile(filepath.Join(logDir, ent.Name()))
		if err != nil {
			t.Fatal(err)
		}
		logs += string(data)
	}
	if strings.Contains(logs, tr.Token) {
		t.Fatal("日志中不应出现令牌原文")
	}
	if strings.Contains(logs, b64(tAuthKey)) || strings.Contains(logs, wrong) {
		t.Fatal("日志中不应出现 authKey")
	}
	if !strings.Contains(logs, "[api]") {
		t.Fatalf("缺少访问日志: %s", logs)
	}

	// auth_hash / token_hash 不是原文。
	v, err := st.GetVault()
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(tAuthKey)
	if bytes.Equal(v.AuthHash, tAuthKey) {
		t.Fatal("vault.auth_hash 不应是 authKey 原文")
	}
	if bytes.Equal(v.AuthHash, sum[:]) {
		t.Fatal("auth_hash 应包含 server_salt，不能只是 authKey 的哈希")
	}
}

func TestBodyTooLarge(t *testing.T) {
	e := newTestEnv(t)
	// 未初始化时 init 先校验设备头；这里同时验证解码上限。
	var sb strings.Builder
	sb.WriteString(`{"kdfSalt":"`)
	sb.WriteString(strings.Repeat("A", maxBody))
	sb.WriteString(`"}`)
	rec := e.request(t, http.MethodPost, "/api/v1/init", sb.String(), map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("超限 = %d, want 413 (%s)", rec.Code, rec.Body.String())
	}
}
