package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"keydock/internal/store"
)

// lanTestIndex 为测试用的最小首页，包含后台加密脚本标签。
const lanTestIndex = `<html><head>
<script src="/shared/crypto.js"></script>
<script src="/js/app.js"></script>
</head><body></body></html>`

// newLanTestEnv 构造启用内网通道的测试环境。
// 默认来源地址是 192.0.2.1（非私网），需要私网来源时调用 private()。
func newLanTestEnv(t *testing.T, onlyPrivate bool) *testEnv {
	t.Helper()
	clock := &testClock{t: time.Date(2026, 12, 12, 20, 0, 0, 0, time.UTC)}
	path := filepath.Join(t.TempDir(), "keydock.db")
	st, err := store.OpenWith(path, store.Options{Now: clock.Now})
	if err != nil {
		t.Fatalf("打开测试库失败: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	h := New(Deps{
		Version: "1.1.0",
		Store:   st,
		Now:     clock.Now,
		Web:     fstest.MapFS{"index.html": {Data: []byte(lanTestIndex)}},
		UserJS: func() ([]byte, error) {
			return []byte("// ==UserScript==\n// @name 公网版\n// ==/UserScript==\nBASE=public\n"), nil
		},
		Lan: LanConfig{
			Enabled:             true,
			TTL:                 2160 * time.Hour,
			DownloadOnlyPrivate: onlyPrivate,
			BaseURL:             "http://192.168.1.10:10086",
			Port:                "10086",
		},
		LanUserJS: func(baseURL string) ([]byte, error) {
			return []byte("// ==UserScript==\n// @name 内网版\n// ==/UserScript==\nBASE=" + baseURL + "\n"), nil
		},
		PureJS: []byte("/* pure crypto */\n"),
	})
	return &testEnv{store: st, h: h, clock: clock}
}

// requestFrom 以指定来源地址发请求（同时可指定 scheme）。
func (e *testEnv) requestFrom(t *testing.T, method, target, remoteAddr string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, nil)
	req.RemoteAddr = remoteAddr
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

// TestLanUserJSDownload 校验内网版脚本的下载护栏与地址注入。
func TestLanUserJSDownload(t *testing.T) {
	e := newLanTestEnv(t, true)

	// 私网来源：按当前访问地址生成。
	rec := e.requestFrom(t, http.MethodGet, "http://192.168.1.10:10086/keydock.lan.user.js",
		"192.168.1.50:51234", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("私网下载 = %d, 体=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "BASE=http://192.168.1.10:10086") {
		t.Fatalf("内网版应注入当前访问地址，实际=%s", rec.Body.String())
	}

	// 公网来源：默认禁止下载。
	rec = e.requestFrom(t, http.MethodGet, "http://192.168.1.10:10086/keydock.lan.user.js",
		"203.0.113.9:51234", nil)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("公网下载 = %d, want 403", rec.Code)
	}
	if code := decodeErr(t, rec).Error.Code; code != "LAN_ONLY" {
		t.Fatalf("错误码 = %q, want LAN_ONLY", code)
	}

	// 关掉限制后公网来源可用探测到的地址下载。
	e2 := newLanTestEnv(t, false)
	rec = e2.requestFrom(t, http.MethodGet, "https://nas.example.com:10086/keydock.lan.user.js",
		"203.0.113.9:51234", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("放开限制后下载 = %d, 体=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "BASE=http://192.168.1.10:10086") {
		t.Fatalf("公网下载应使用探测地址，实际=%s", rec.Body.String())
	}

	// meta 只保留元数据块。
	rec = e.requestFrom(t, http.MethodGet, "http://192.168.1.10:10086/keydock.lan.meta.js",
		"192.168.1.50:51234", nil)
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "BASE=") {
		t.Fatalf("meta 输出异常: %d %s", rec.Code, rec.Body.String())
	}
}

// TestLanDisabled 校验未启用内网通道时相关路由全部 404，公网通道不受影响。
func TestLanDisabled(t *testing.T) {
	e := newTestEnv(t) // 未配置 Lan
	for _, path := range []string{"/keydock.lan.user.js", "/api/v1/lan/epoch", "/shared/crypto-pure.js"} {
		rec := e.request(t, http.MethodGet, path, nil, nil)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s = %d, want 404", path, rec.Code)
		}
	}
	rec := e.request(t, http.MethodGet, "/api/v1/status", nil, nil)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"lan":{"enabled":false`) {
		t.Fatalf("status 应带 lan.enabled=false，实际 = %s", rec.Body.String())
	}
}

// TestLanEpochRevoke 校验吊销保险丝：epoch 递增，且吊销需要令牌。
func TestLanEpochRevoke(t *testing.T) {
	e := newLanTestEnv(t, true)

	var info struct {
		Enabled bool  `json:"enabled"`
		Epoch   int64 `json:"epoch"`
	}
	rec := e.requestFrom(t, http.MethodGet, "http://192.168.1.10:10086/api/v1/lan/epoch",
		"192.168.1.50:51234", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("epoch = %d, 体=%s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &info); err != nil {
		t.Fatalf("解析 epoch 失败: %v", err)
	}
	if !info.Enabled || info.Epoch != 0 {
		t.Fatalf("初始 epoch = %+v, want enabled=true epoch=0", info)
	}

	// 无令牌吊销 → 401。
	rec = e.requestFrom(t, http.MethodPost, "http://192.168.1.10:10086/api/v1/lan/revoke",
		"192.168.1.50:51234", nil)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("无令牌吊销 = %d, want 401", rec.Code)
	}

	token := e.initOK(t)
	rec = e.requestFrom(t, http.MethodPost, "http://192.168.1.10:10086/api/v1/lan/revoke",
		"192.168.1.50:51234", map[string]string{
			"X-KD-Device":   tDeviceA,
			"Authorization": "Bearer " + token,
		})
	if rec.Code != http.StatusOK {
		t.Fatalf("吊销 = %d, 体=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"epoch":1`) {
		t.Fatalf("吊销后 epoch 应为 1，实际=%s", rec.Body.String())
	}

	rec = e.requestFrom(t, http.MethodGet, "http://192.168.1.10:10086/api/v1/lan/epoch",
		"192.168.1.50:51234", nil)
	if !strings.Contains(rec.Body.String(), `"epoch":1`) {
		t.Fatalf("epoch 未持久化，实际=%s", rec.Body.String())
	}
}

// TestLanTTLBySource 校验令牌有效期按来源分流：私网 90 天，公网默认 7 天。
func TestLanTTLBySource(t *testing.T) {
	e := newLanTestEnv(t, true)
	e.initOK(t)

	login := func(remote string) int64 {
		req := httptest.NewRequest(http.MethodPost, "http://192.168.1.10:10086/api/v1/login",
			strings.NewReader(`{"authKey":"`+b64(tAuthKey)+`"}`))
		req.RemoteAddr = remote
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-KD-Device", tDeviceA)
		rec := httptest.NewRecorder()
		e.h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("登录(%s) = %d, 体=%s", remote, rec.Code, rec.Body.String())
		}
		var tr tokenResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &tr); err != nil {
			t.Fatalf("解析登录响应失败: %v", err)
		}
		return tr.ExpiresAt
	}

	now := e.clock.Now().UnixMilli()
	privateTTL := time.Duration(login("192.168.1.50:5000")-now) * time.Millisecond
	publicTTL := time.Duration(login("203.0.113.9:5000")-now) * time.Millisecond

	if privateTTL < 2159*time.Hour || privateTTL > 2161*time.Hour {
		t.Fatalf("私网令牌有效期 = %v, want 2160h", privateTTL)
	}
	if publicTTL < 167*time.Hour || publicTTL > 169*time.Hour {
		t.Fatalf("公网令牌有效期 = %v, want 168h", publicTTL)
	}
}

// TestIndexCryptoBackend 校验内网 HTTP 通道把后台加密后端换成纯 JS 版。
func TestIndexCryptoBackend(t *testing.T) {
	e := newLanTestEnv(t, true)

	rec := e.requestFrom(t, http.MethodGet, "http://192.168.1.10:10086/", "192.168.1.50:5000", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("内网首页 = %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "/shared/crypto-pure.js") ||
		strings.Contains(rec.Body.String(), "/shared/crypto.js") {
		t.Fatalf("内网首页应使用纯 JS 加密后端，实际=%s", rec.Body.String())
	}

	rec = e.requestFrom(t, http.MethodGet, "https://nas.example.com:10086/", "203.0.113.9:5000", nil)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "/shared/crypto.js") {
		t.Fatalf("公网首页应保持原生加密后端，实际=%d %s", rec.Code, rec.Body.String())
	}
}
