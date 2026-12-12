package blackbox

// 阶段 2b HTTP 接口黑盒测试（S2b-T02 ～ S2b-T07）。
// 只依据 doc/tasks/stage2b_interfaces.md 第 2、3 节与 doc/PROJECT.md 第 5、7 节。
// 采用真实二进制 + 自签 HTTPS 调用：不依赖 api.Deps 的未约定字段，
// 同时可核对日志文件中的脱敏结果。

import (
	"bytes"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

// ---------- 通用装配 ----------

type s2bServer struct {
	base   string
	client *http.Client
	root   string
}

func s2bStartServer(t *testing.T) *s2bServer {
	t.Helper()
	bin := buildKeydock(t, testVersion)
	root := testTempDir(t)
	base, client := startKeydockInDir(t, bin, "", map[string]string{
		"KD_ROOT":      root,
		"KD_LOG_LEVEL": "INFO",
	})
	// 沿用 helper 的传输层与自签证书配置，只放宽超时：WSL 磁盘偶发 fsync 抖动时
	// 默认 5 秒超时会让个别请求假失败（与本阶段功能无关）。
	clone := *client
	clone.Timeout = 30 * time.Second
	return &s2bServer{base: base, client: &clone, root: root}
}

type s2bResp struct {
	status int
	header http.Header
	body   []byte
}

func (s *s2bServer) call(t *testing.T, method, path string, payload any, headers map[string]string) s2bResp {
	t.Helper()
	var body io.Reader
	if payload != nil {
		data, err := json.Marshal(payload)
		if err != nil {
			t.Fatalf("序列化请求体失败: %v", err)
		}
		body = bytes.NewReader(data)
	}
	req, err := http.NewRequest(method, s.base+path, body)
	if err != nil {
		t.Fatalf("构造请求失败: %v", err)
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		t.Fatalf("%s %s 请求失败: %v", method, path, err)
	}
	defer func() { _ = resp.Body.Close() }()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("%s %s 读取响应失败: %v", method, path, err)
	}
	return s2bResp{status: resp.StatusCode, header: resp.Header, body: data}
}

func s2bMerge(ms ...map[string]string) map[string]string {
	out := map[string]string{}
	for _, m := range ms {
		for k, v := range m {
			out[k] = v
		}
	}
	return out
}

func s2bDevice(id string) map[string]string { return map[string]string{"X-KD-Device": id} }

func s2bBearer(token string) map[string]string {
	if token == "" {
		return nil
	}
	return map[string]string{"Authorization": "Bearer " + token}
}

// s2bDeviceID 生成 22–64 位合法设备 ID（[A-Za-z0-9_-]）。
func s2bDeviceID(n int) string { return fmt.Sprintf("s2b-device-%015d", n) }

func s2bErrorCode(t *testing.T, r s2bResp) string {
	t.Helper()
	var e struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(r.body, &e); err != nil {
		t.Fatalf("错误响应不是合法 JSON: %v，体: %s", err, r.body)
	}
	return e.Error.Code
}

func s2bCipherJSON() string {
	return fmt.Sprintf(`{"v":1,"iv":%q,"ct":%q}`,
		base64.StdEncoding.EncodeToString(make([]byte, 12)),
		base64.StdEncoding.EncodeToString(make([]byte, 32)))
}

// ---------- 请求体 ----------

type s2bInitBody struct {
	KdfSalt     []byte `json:"kdfSalt"`
	KdfIter     int    `json:"kdfIter"`
	AuthKey     []byte `json:"authKey"`
	WrappedVK   string `json:"wrappedVK"`
	RkSalt      []byte `json:"rkSalt"`
	RkAuth      []byte `json:"rkAuth"`
	WrappedVKRk string `json:"wrappedVKRk"`
	DeviceName  string `json:"deviceName"`
}

func s2bDefaultInit(tag byte) s2bInitBody {
	return s2bInitBody{
		KdfSalt:     bytes.Repeat([]byte{tag}, 16),
		KdfIter:     100000,
		AuthKey:     bytes.Repeat([]byte{tag + 1}, 32),
		WrappedVK:   s2bCipherJSON(),
		RkSalt:      bytes.Repeat([]byte{tag + 2}, 16),
		RkAuth:      bytes.Repeat([]byte{tag + 3}, 32),
		WrappedVKRk: s2bCipherJSON(),
		DeviceName:  "测试设备",
	}
}

type s2bLoginBody struct {
	AuthKey    []byte `json:"authKey"`
	DeviceName string `json:"deviceName"`
}

type s2bRecoverBody struct {
	RkAuth      []byte `json:"rkAuth"`
	KdfSalt     []byte `json:"kdfSalt"`
	AuthKey     []byte `json:"authKey"`
	WrappedVK   string `json:"wrappedVK"`
	RkSalt      []byte `json:"rkSalt"`
	RkAuthNew   []byte `json:"rkAuthNew"`
	WrappedVKRk string `json:"wrappedVKRk"`
	DeviceName  string `json:"deviceName"`
}

type s2bTokenResp struct {
	Token     string `json:"token"`
	ExpiresAt int64  `json:"expiresAt"`
	WrappedVK string `json:"wrappedVK"`
}

type s2bDeviceObj struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	FirstAt   int64  `json:"firstAt"`
	LastAt    int64  `json:"lastAt"`
	LastIP    string `json:"lastIp"`
	LoggedIn  bool   `json:"loggedIn"`
	FailCount int    `json:"failCount"`
}

type s2bUnlock struct {
	ID     int64  `json:"id"`
	At     int64  `json:"at"`
	IP     string `json:"ip"`
	Result string `json:"result"`
}

func s2bDecode(t *testing.T, r s2bResp, v any) {
	t.Helper()
	if err := json.Unmarshal(r.body, v); err != nil {
		t.Fatalf("响应不是合法 JSON: %v，体: %s", err, r.body)
	}
}

func s2bInit(t *testing.T, srv *s2bServer, dev string, body s2bInitBody, ua string) s2bTokenResp {
	t.Helper()
	h := s2bDevice(dev)
	if ua != "" {
		h["User-Agent"] = ua
	}
	r := srv.call(t, http.MethodPost, "/api/v1/init", body, h)
	if r.status != http.StatusCreated {
		t.Fatalf("init 状态码 = %d，期望 201，体: %s", r.status, r.body)
	}
	var tr s2bTokenResp
	s2bDecode(t, r, &tr)
	if tr.Token == "" || tr.ExpiresAt == 0 {
		t.Fatalf("init 响应缺少 token/expiresAt: %s", r.body)
	}
	return tr
}

func s2bLogin(t *testing.T, srv *s2bServer, dev string, authKey []byte, name, ua string) s2bResp {
	t.Helper()
	h := s2bDevice(dev)
	if ua != "" {
		h["User-Agent"] = ua
	}
	return srv.call(t, http.MethodPost, "/api/v1/login", s2bLoginBody{AuthKey: authKey, DeviceName: name}, h)
}

func s2bListDevices(t *testing.T, srv *s2bServer, token string) []s2bDeviceObj {
	t.Helper()
	r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, s2bBearer(token))
	if r.status != http.StatusOK {
		t.Fatalf("GET /devices 状态码 = %d，期望 200，体: %s", r.status, r.body)
	}
	var list []s2bDeviceObj
	s2bDecode(t, r, &list)
	return list
}

func s2bFindDevice(t *testing.T, list []s2bDeviceObj, id string) *s2bDeviceObj {
	t.Helper()
	for i := range list {
		if list[i].ID == id {
			return &list[i]
		}
	}
	t.Fatalf("设备列表中没有 %s，实际: %+v", id, list)
	return nil
}

// s2bInited 断言 /api/v1/status 的 inited 与 vault 真实状态一致。
func s2bInited(t *testing.T, srv *s2bServer, want bool) {
	t.Helper()
	r := srv.call(t, http.MethodGet, "/api/v1/status", nil, nil)
	if r.status != http.StatusOK {
		t.Fatalf("GET /status = %d，期望 200，体: %s", r.status, r.body)
	}
	var st struct {
		Inited *bool `json:"inited"`
	}
	s2bDecode(t, r, &st)
	if st.Inited == nil {
		t.Fatalf("status 响应缺少 inited 字段: %s", r.body)
	}
	if *st.Inited != want {
		t.Errorf("status.inited = %v，期望 %v", *st.Inited, want)
	}
}

// ---------- 直接查库（表结构来自 PROJECT.md 第 4 节） ----------

func s2bQueryBlob(t *testing.T, path, query string, args ...any) []byte {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库文件失败: %v", err)
	}
	defer func() { _ = db.Close() }()
	var b []byte
	if err := db.QueryRow(query, args...).Scan(&b); err != nil {
		t.Fatalf("查询 %q 失败: %v", query, err)
	}
	return b
}

func s2bQueryString(t *testing.T, path, query string, args ...any) string {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库文件失败: %v", err)
	}
	defer func() { _ = db.Close() }()
	var s string
	if err := db.QueryRow(query, args...).Scan(&s); err != nil {
		t.Fatalf("查询 %q 失败: %v", query, err)
	}
	return s
}

func (s *s2bServer) dbPath() string { return filepath.Join(s.root, "data", "keydock.db") }

// ---------- S2b-T02 init / prelogin / login 前置 ----------

func TestS2bT02InitAndValidation(t *testing.T) {
	srv := s2bStartServer(t)
	devA := s2bDeviceID(1)

	// /status 的 inited 随 vault 真实变化。
	s2bInited(t, srv, false)

	// 未初始化时三个入口均为 404 NOT_INITED。
	if r := srv.call(t, http.MethodGet, "/api/v1/prelogin", nil, nil); r.status != http.StatusNotFound || s2bErrorCode(t, r) != "NOT_INITED" {
		t.Errorf("未初始化 prelogin = %d/%s，期望 404/NOT_INITED", r.status, s2bErrorCode(t, r))
	}
	if r := s2bLogin(t, srv, devA, s2bDefaultInit(0x10).AuthKey, "x", ""); r.status != http.StatusNotFound || s2bErrorCode(t, r) != "NOT_INITED" {
		t.Errorf("未初始化 login = %d/%s，期望 404/NOT_INITED", r.status, s2bErrorCode(t, r))
	}
	if r := srv.call(t, http.MethodGet, "/api/v1/recover/prelogin", nil, nil); r.status != http.StatusNotFound || s2bErrorCode(t, r) != "NOT_INITED" {
		t.Errorf("未初始化 recover/prelogin = %d/%s，期望 404/NOT_INITED", r.status, s2bErrorCode(t, r))
	}

	// 设备头缺失 / 非法。
	body := s2bDefaultInit(0x10)
	if r := srv.call(t, http.MethodPost, "/api/v1/init", body, nil); r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "BAD_DEVICE" {
		t.Errorf("缺 X-KD-Device = %d/%s，期望 400/BAD_DEVICE", r.status, s2bErrorCode(t, r))
	}
	for _, dev := range []string{"short", "bad!device-0000000000000000", strings.Repeat("A", 65)} {
		if r := srv.call(t, http.MethodPost, "/api/v1/init", body, s2bDevice(dev)); r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "BAD_DEVICE" {
			t.Errorf("设备 ID %q = %d/%s，期望 400/BAD_DEVICE", dev, r.status, s2bErrorCode(t, r))
		}
	}

	// 字段校验逐条。
	cases := []struct {
		name string
		mut  func(*s2bInitBody)
	}{
		{"kdfSalt 15 字节", func(b *s2bInitBody) { b.KdfSalt = bytes.Repeat([]byte{1}, 15) }},
		{"kdfSalt 17 字节", func(b *s2bInitBody) { b.KdfSalt = bytes.Repeat([]byte{1}, 17) }},
		{"kdfSalt 缺失", func(b *s2bInitBody) { b.KdfSalt = nil }},
		{"kdfIter 99999", func(b *s2bInitBody) { b.KdfIter = 99999 }},
		{"kdfIter 0", func(b *s2bInitBody) { b.KdfIter = 0 }},
		{"authKey 31 字节", func(b *s2bInitBody) { b.AuthKey = bytes.Repeat([]byte{1}, 31) }},
		{"authKey 33 字节", func(b *s2bInitBody) { b.AuthKey = bytes.Repeat([]byte{1}, 33) }},
		{"rkAuth 31 字节", func(b *s2bInitBody) { b.RkAuth = bytes.Repeat([]byte{1}, 31) }},
		{"rkAuth 33 字节", func(b *s2bInitBody) { b.RkAuth = bytes.Repeat([]byte{1}, 33) }},
		{"rkSalt 15 字节", func(b *s2bInitBody) { b.RkSalt = bytes.Repeat([]byte{1}, 15) }},
		{"rkSalt 17 字节", func(b *s2bInitBody) { b.RkSalt = bytes.Repeat([]byte{1}, 17) }},
		{"wrappedVK 非 JSON", func(b *s2bInitBody) { b.WrappedVK = "not-json" }},
		{"wrappedVK 缺字段", func(b *s2bInitBody) { b.WrappedVK = `{"v":1}` }},
		{"wrappedVKRk 非 JSON", func(b *s2bInitBody) { b.WrappedVKRk = "not-json" }},
		{"wrappedVKRk 缺字段", func(b *s2bInitBody) { b.WrappedVKRk = `{"v":1}` }},
	}
	for _, c := range cases {
		b := s2bDefaultInit(0x10)
		c.mut(&b)
		r := srv.call(t, http.MethodPost, "/api/v1/init", b, s2bDevice(s2bDeviceID(2)))
		if r.status != http.StatusBadRequest {
			t.Errorf("%s: 状态码 = %d，期望 400，体: %s", c.name, r.status, r.body)
			continue
		}
		if code := s2bErrorCode(t, r); code != "BAD_REQUEST" {
			t.Errorf("%s: code = %s，期望 BAD_REQUEST", c.name, code)
		}
	}

	// 未知字段忽略；成功后写 vault、设备与 ok 解锁记录。
	raw, err := json.Marshal(s2bDefaultInit(0x20))
	if err != nil {
		t.Fatalf("序列化初始请求失败: %v", err)
	}
	var withUnknown map[string]any
	if err := json.Unmarshal(raw, &withUnknown); err != nil {
		t.Fatalf("构造未知字段请求失败: %v", err)
	}
	withUnknown["unknownField"] = "ignored"
	ok := srv.call(t, http.MethodPost, "/api/v1/init", withUnknown,
		s2bMerge(s2bDevice(devA), map[string]string{"User-Agent": "Mozilla/5.0 Chrome/120.0"}))
	if ok.status != http.StatusCreated {
		t.Fatalf("含未知字段的 init = %d，期望 201，体: %s", ok.status, ok.body)
	}
	var initResp s2bTokenResp
	s2bDecode(t, ok, &initResp)
	if initResp.Token == "" {
		t.Fatalf("init 未返回令牌")
	}
	s2bInited(t, srv, true)

	// 初始化后：登录、恢复缺设备头同样是 400 BAD_DEVICE。
	if r := srv.call(t, http.MethodPost, "/api/v1/login", s2bLoginBody{AuthKey: s2bDefaultInit(0x20).AuthKey}, nil); r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "BAD_DEVICE" {
		t.Errorf("login 缺 X-KD-Device = %d/%s，期望 400/BAD_DEVICE", r.status, s2bErrorCode(t, r))
	}
	rb := s2bRecoverBody{
		RkAuth: s2bDefaultInit(0x20).RkAuth, KdfSalt: bytes.Repeat([]byte{1}, 16),
		AuthKey: bytes.Repeat([]byte{2}, 32), WrappedVK: s2bCipherJSON(),
		RkSalt: bytes.Repeat([]byte{3}, 16), RkAuthNew: bytes.Repeat([]byte{4}, 32),
		WrappedVKRk: s2bCipherJSON(), DeviceName: "x",
	}
	if r := srv.call(t, http.MethodPost, "/api/v1/recover", rb, nil); r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "BAD_DEVICE" {
		t.Errorf("recover 缺 X-KD-Device = %d/%s，期望 400/BAD_DEVICE", r.status, s2bErrorCode(t, r))
	}

	r := srv.call(t, http.MethodPost, "/api/v1/init", s2bDefaultInit(0x21), s2bDevice(s2bDeviceID(3)))
	if r.status != http.StatusConflict || s2bErrorCode(t, r) != "ALREADY_INITED" {
		t.Errorf("重复 init = %d/%s，期望 409/ALREADY_INITED", r.status, s2bErrorCode(t, r))
	}

	path := srv.dbPath()
	if n := s2bQueryInt(t, path, `SELECT COUNT(*) FROM vault`); n != 1 {
		t.Errorf("vault 行数 = %d，期望 1", n)
	}
	if n := s2bQueryInt(t, path, `SELECT LENGTH(server_salt) FROM vault WHERE id=1`); n != 16 {
		t.Errorf("server_salt 长度 = %d，期望 16", n)
	}
	initBody := s2bDefaultInit(0x20)
	hash := s2bQueryBlob(t, path, `SELECT auth_hash FROM vault WHERE id=1`)
	if bytes.Equal(hash, initBody.AuthKey) {
		t.Errorf("auth_hash 不能等于 authKey 原文")
	}
	if len(hash) != 32 {
		t.Errorf("auth_hash 长度 = %d，期望 32", len(hash))
	}
	if n := s2bQueryInt(t, path, `SELECT COUNT(*) FROM unlock_log WHERE result='ok'`); n < 1 {
		t.Errorf("init 未写入 unlock_log(ok)")
	}
	if n := s2bQueryInt(t, path, `SELECT COUNT(*) FROM devices WHERE id=?`, devA); n != 1 {
		t.Errorf("init 未写入设备 %s", devA)
	}

	// 初始化后 prelogin 返回 kdf 参数。
	pr := srv.call(t, http.MethodGet, "/api/v1/prelogin", nil, nil)
	if pr.status != http.StatusOK {
		t.Fatalf("初始化后 prelogin = %d，期望 200", pr.status)
	}
	var pre struct {
		KdfSalt []byte `json:"kdfSalt"`
		KdfIter int    `json:"kdfIter"`
	}
	s2bDecode(t, pr, &pre)
	if len(pre.KdfSalt) != 16 || pre.KdfIter != 100000 {
		t.Errorf("prelogin 返回 kdfSalt=%d 字节、iter=%d，期望 16/100000", len(pre.KdfSalt), pre.KdfIter)
	}
}

// S2b-T02 设备 ID 长度边界 22 / 64 位可用；init 的 deviceName 为空时默认「未命名设备」。
func TestS2bT02DeviceHeaderBoundaries(t *testing.T) {
	// 22 位（下界）+ 空设备名。
	srv := s2bStartServer(t)
	dev22 := strings.Repeat("a", 22)
	body := s2bDefaultInit(0x11)
	body.DeviceName = ""
	tr := s2bInit(t, srv, dev22, body, s2bUAChrome)
	devs := s2bListDevices(t, srv, tr.Token)
	d := s2bFindDevice(t, devs, dev22)
	if d.Name != "未命名设备" {
		t.Errorf("空 deviceName 初始化的设备名 = %q，期望 未命名设备", d.Name)
	}
	if d.Kind != "Chrome" {
		t.Errorf("Chrome UA 初始化的设备 kind = %q，期望 Chrome", d.Kind)
	}

	// 64 位（上界）。
	srv2 := s2bStartServer(t)
	dev64 := strings.Repeat("B", 64)
	if r := srv2.call(t, http.MethodPost, "/api/v1/init", s2bDefaultInit(0x12), s2bDevice(dev64)); r.status != http.StatusCreated {
		t.Errorf("64 位设备 ID init = %d，期望 201，体: %s", r.status, r.body)
	}
}

// ---------- S2b-T03 login 与限流 ----------

func TestS2bT03LoginAndLock(t *testing.T) {
	srv := s2bStartServer(t)
	devA, devB := s2bDeviceID(10), s2bDeviceID(11)
	init := s2bDefaultInit(0x30)
	s2bInit(t, srv, devA, init, "Chrome/120")

	r := s2bLogin(t, srv, devB, init.AuthKey, "笔记本", "Edg/120")
	if r.status != http.StatusOK {
		t.Fatalf("正确凭证 login = %d，期望 200，体: %s", r.status, r.body)
	}
	var tr s2bTokenResp
	s2bDecode(t, r, &tr)
	if tr.Token == "" || tr.ExpiresAt <= time.Now().UnixMilli() {
		t.Errorf("login 响应 token/expiresAt 不合法: %+v", tr)
	}
	if tr.WrappedVK != init.WrappedVK {
		t.Errorf("login 返回 wrappedVK 与 init 提交的不一致")
	}

	wrong := bytes.Repeat([]byte{0xEE}, 32)
	r = s2bLogin(t, srv, devB, wrong, "笔记本", "Edg/120")
	if r.status != http.StatusUnauthorized || s2bErrorCode(t, r) != "AUTH_FAILED" {
		t.Fatalf("错误凭证 login = %d/%s，期望 401/AUTH_FAILED", r.status, s2bErrorCode(t, r))
	}

	devs := s2bListDevices(t, srv, tr.Token)
	b := s2bFindDevice(t, devs, devB)
	if b.FailCount < 1 {
		t.Errorf("错误登录后设备 failCount = %d，期望 >= 1", b.FailCount)
	}
	if !b.LoggedIn {
		t.Errorf("设备有未过期令牌，loggedIn 应为 true")
	}

	// 再错 4 次（共 5 次），第 6 次即使凭证正确也应 429 LOCKED。
	for i := 0; i < 4; i++ {
		_ = s2bLogin(t, srv, devB, wrong, "笔记本", "Edg/120")
	}
	r = s2bLogin(t, srv, devB, init.AuthKey, "笔记本", "Edg/120")
	if r.status != http.StatusTooManyRequests {
		t.Fatalf("锁定后正确凭证 = %d，期望 429，体: %s", r.status, r.body)
	}
	if code := s2bErrorCode(t, r); code != "LOCKED" {
		t.Errorf("锁定 code = %s，期望 LOCKED", code)
	}
	if ra := r.header.Get("Retry-After"); ra == "" {
		t.Errorf("LOCKED 响应缺少 Retry-After 头")
	} else if n, err := strconv.Atoi(ra); err != nil || n <= 0 {
		t.Errorf("Retry-After = %q，期望正整数秒", ra)
	}
	var le struct {
		Error struct {
			RetryAfter int `json:"retryAfter"`
		} `json:"error"`
	}
	s2bDecode(t, r, &le)
	if le.Error.RetryAfter <= 0 {
		t.Errorf("LOCKED 错误体 retryAfter = %d，期望正数秒", le.Error.RetryAfter)
	}
}

func TestS2bT03GlobalRateLimit(t *testing.T) {
	srv := s2bStartServer(t)
	devA := s2bDeviceID(20)
	init := s2bDefaultInit(0x40)
	s2bInit(t, srv, devA, init, "Chrome/120")

	// 同一 IP 的成功登录会清零失败计数，只累计全局次数。
	for i := 0; i < 20; i++ {
		r := s2bLogin(t, srv, s2bDeviceID(100+i), init.AuthKey, "设备", "Chrome/120")
		if r.status != http.StatusOK {
			t.Fatalf("第 %d 次成功登录 = %d，期望 200，体: %s", i+1, r.status, r.body)
		}
	}
	r := s2bLogin(t, srv, s2bDeviceID(999), init.AuthKey, "设备", "Chrome/120")
	if r.status != http.StatusTooManyRequests {
		t.Fatalf("第 21 次登录 = %d，期望 429，体: %s", r.status, r.body)
	}
	if code := s2bErrorCode(t, r); code != "RATE_LIMITED" {
		t.Errorf("全局限流 code = %s，期望 RATE_LIMITED", code)
	}
	// 接口第 2 节只要求 LOCKED 携带 Retry-After；RATE_LIMITED 若携带则须为正整数秒。
	if ra := r.header.Get("Retry-After"); ra != "" {
		if n, err := strconv.Atoi(ra); err != nil || n <= 0 {
			t.Errorf("RATE_LIMITED 的 Retry-After = %q，期望正整数秒", ra)
		}
	}
}

func TestS2bT03RecoverSharesLimit(t *testing.T) {
	srv := s2bStartServer(t)
	devA := s2bDeviceID(30)
	init := s2bDefaultInit(0x50)
	s2bInit(t, srv, devA, init, "Chrome/120")

	newSet := func(tag byte) s2bRecoverBody {
		return s2bRecoverBody{
			RkAuth:      init.RkAuth,
			KdfSalt:     bytes.Repeat([]byte{tag}, 16),
			AuthKey:     bytes.Repeat([]byte{tag + 1}, 32),
			WrappedVK:   s2bCipherJSON(),
			RkSalt:      bytes.Repeat([]byte{tag + 2}, 16),
			RkAuthNew:   bytes.Repeat([]byte{tag + 3}, 32),
			WrappedVKRk: s2bCipherJSON(),
			DeviceName:  "恢复设备",
		}
	}

	// 先错 1 次确认计数生效，再补足 5 次；第 6 次即使 rkAuth 正确也 429。
	wrong := bytes.Repeat([]byte{0xDD}, 32)
	first := newSet(0x60)
	first.RkAuth = wrong
	r := srv.call(t, http.MethodPost, "/api/v1/recover", first, s2bDevice(devA))
	if r.status != http.StatusUnauthorized || s2bErrorCode(t, r) != "AUTH_FAILED" {
		t.Fatalf("错误 rkAuth recover = %d/%s，期望 401/AUTH_FAILED", r.status, s2bErrorCode(t, r))
	}
	for i := 0; i < 4; i++ {
		b := newSet(0x60)
		b.RkAuth = wrong
		_ = srv.call(t, http.MethodPost, "/api/v1/recover", b, s2bDevice(devA))
	}
	r = srv.call(t, http.MethodPost, "/api/v1/recover", newSet(0x70), s2bDevice(devA))
	if r.status != http.StatusTooManyRequests {
		t.Fatalf("锁定后正确 rkAuth recover = %d，期望 429，体: %s", r.status, r.body)
	}
	if code := s2bErrorCode(t, r); code != "LOCKED" {
		t.Errorf("恢复锁定 code = %s，期望 LOCKED", code)
	}
}

// ---------- S2b-T04 令牌 ----------

func TestS2bT04Tokens(t *testing.T) {
	srv := s2bStartServer(t)
	devA, devB, devC := s2bDeviceID(40), s2bDeviceID(41), s2bDeviceID(42)
	init := s2bDefaultInit(0x80)
	tokenA := s2bInit(t, srv, devA, init, "Chrome/120").Token

	// 无 Authorization、无效令牌、格式合法但不存在，统一 401 UNAUTHORIZED。
	for _, hdr := range []map[string]string{
		nil,
		s2bBearer("garbage"),
		s2bBearer(strings.Repeat("A", 43)),
	} {
		r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, hdr)
		if r.status != http.StatusUnauthorized {
			t.Errorf("GET devices 认证头 %v = %d，期望 401", hdr, r.status)
			continue
		}
		if code := s2bErrorCode(t, r); code != "UNAUTHORIZED" {
			t.Errorf("认证失败 code = %s，期望 UNAUTHORIZED", code)
		}
	}

	// 续签：旧令牌立即失效。
	rr := srv.call(t, http.MethodPost, "/api/v1/token/refresh", nil, s2bBearer(tokenA))
	if rr.status != http.StatusOK {
		t.Fatalf("refresh = %d，期望 200，体: %s", rr.status, rr.body)
	}
	var tr s2bTokenResp
	s2bDecode(t, rr, &tr)
	if tr.Token == "" || tr.Token == tokenA {
		t.Fatalf("refresh 未返回新令牌: %s", rr.body)
	}
	if r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, s2bBearer(tokenA)); r.status != http.StatusUnauthorized {
		t.Errorf("续签后旧令牌 = %d，期望 401", r.status)
	}
	if r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, s2bBearer(tr.Token)); r.status != http.StatusOK {
		t.Errorf("续签后新令牌 = %d，期望 200", r.status)
	}

	// 退出：204，之后 401。
	if r := srv.call(t, http.MethodPost, "/api/v1/logout", nil, s2bBearer(tr.Token)); r.status != http.StatusNoContent {
		t.Fatalf("logout = %d，期望 204，体: %s", r.status, r.body)
	}
	if r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, s2bBearer(tr.Token)); r.status != http.StatusUnauthorized {
		t.Errorf("logout 后令牌 = %d，期望 401", r.status)
	}

	// 两台设备在线，全部吊销（含当前令牌）。
	loginBR := s2bLogin(t, srv, devB, init.AuthKey, "B", "Chrome/120")
	if loginBR.status != http.StatusOK {
		t.Fatalf("设备 B 登录 = %d，体: %s", loginBR.status, loginBR.body)
	}
	var tb s2bTokenResp
	s2bDecode(t, loginBR, &tb)
	if tb.Token == "" {
		t.Fatalf("设备 B 登录未返回令牌")
	}
	tokenCResp := s2bLogin(t, srv, devC, init.AuthKey, "C", "Chrome/120")
	var tc s2bTokenResp
	s2bDecode(t, tokenCResp, &tc)
	if tc.Token == "" {
		t.Fatalf("设备 C 登录失败")
	}
	ra := srv.call(t, http.MethodPost, "/api/v1/sessions/revoke-all", nil, s2bBearer(tb.Token))
	if ra.status != http.StatusOK {
		t.Fatalf("revoke-all = %d，期望 200，体: %s", ra.status, ra.body)
	}
	var revoked struct {
		Revoked int `json:"revoked"`
	}
	s2bDecode(t, ra, &revoked)
	if revoked.Revoked < 2 {
		t.Errorf("revoke-all revoked = %d，期望 >= 2（含当前令牌）", revoked.Revoked)
	}
	for _, tok := range []string{tb.Token, tc.Token} {
		if r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, s2bBearer(tok)); r.status != http.StatusUnauthorized {
			t.Errorf("revoke-all 后令牌 = %d，期望 401", r.status)
		}
	}
	// 退出所有设备只吊销令牌，设备本身保留：重新登录即可，列表仍含相关设备。
	relogin := s2bLogin(t, srv, devB, init.AuthKey, "B", "Chrome/120")
	if relogin.status != http.StatusOK {
		t.Fatalf("revoke-all 后重新登录 = %d，期望 200，体: %s", relogin.status, relogin.body)
	}
	var tb2 s2bTokenResp
	s2bDecode(t, relogin, &tb2)
	devs := s2bListDevices(t, srv, tb2.Token)
	s2bFindDevice(t, devs, devB)
	s2bFindDevice(t, devs, devC)
}

// ---------- S2b-T05 恢复密钥 ----------

func TestS2bT05Recover(t *testing.T) {
	srv := s2bStartServer(t)
	devA, devB := s2bDeviceID(50), s2bDeviceID(51)
	old := s2bDefaultInit(0x90)
	tokenA := s2bInit(t, srv, devA, old, "Chrome/120").Token
	tokenB := func() string {
		r := s2bLogin(t, srv, devB, old.AuthKey, "第二设备", "Chrome/120")
		if r.status != http.StatusOK {
			t.Fatalf("第二设备登录 = %d，体: %s", r.status, r.body)
		}
		var tr s2bTokenResp
		s2bDecode(t, r, &tr)
		return tr.Token
	}()

	v0 := s2bQueryInt(t, srv.dbPath(), `SELECT vault_version FROM vault WHERE id=1`)

	newWrapped := s2bCipherJSON()
	newBody := s2bRecoverBody{
		RkAuth:      old.RkAuth,
		KdfSalt:     bytes.Repeat([]byte{0xA1}, 16),
		AuthKey:     bytes.Repeat([]byte{0xA2}, 32),
		WrappedVK:   newWrapped,
		RkSalt:      bytes.Repeat([]byte{0xA3}, 16),
		RkAuthNew:   bytes.Repeat([]byte{0xA4}, 32),
		WrappedVKRk: s2bCipherJSON(),
		DeviceName:  "恢复后的设备",
	}
	r := srv.call(t, http.MethodPost, "/api/v1/recover", newBody, s2bDevice(devA))
	if r.status != http.StatusOK {
		t.Fatalf("recover = %d，期望 200，体: %s", r.status, r.body)
	}
	var tr s2bTokenResp
	s2bDecode(t, r, &tr)
	if tr.Token == "" {
		t.Fatalf("recover 未返回新令牌")
	}

	if v1 := s2bQueryInt(t, srv.dbPath(), `SELECT vault_version FROM vault WHERE id=1`); v1 != v0+1 {
		t.Errorf("recover 后 vault_version = %d，期望 %d", v1, v0+1)
	}
	if got := s2bQueryString(t, srv.dbPath(), `SELECT wrapped_vk FROM vault WHERE id=1`); got != newWrapped {
		t.Errorf("recover 后 wrapped_vk 未替换")
	}

	// 旧主密码、旧令牌全部失效。
	if r := s2bLogin(t, srv, s2bDeviceID(52), old.AuthKey, "旧密码", "Chrome/120"); r.status != http.StatusUnauthorized {
		t.Errorf("旧主密码登录 = %d，期望 401", r.status)
	}
	for _, tok := range []string{tokenA, tokenB} {
		if r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, s2bBearer(tok)); r.status != http.StatusUnauthorized {
			t.Errorf("recover 后旧令牌 = %d，期望 401", r.status)
		}
	}
	if r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, s2bBearer(tr.Token)); r.status != http.StatusOK {
		t.Errorf("recover 新令牌 = %d，期望 200", r.status)
	}

	// 新主密码可登录，返回新的 wrappedVK。
	nr := s2bLogin(t, srv, s2bDeviceID(53), newBody.AuthKey, "新密码设备", "Chrome/120")
	if nr.status != http.StatusOK {
		t.Fatalf("新主密码登录 = %d，期望 200，体: %s", nr.status, nr.body)
	}
	var ntr s2bTokenResp
	s2bDecode(t, nr, &ntr)
	if ntr.WrappedVK != newWrapped {
		t.Errorf("新主密码登录返回的 wrappedVK 不是恢复时提交的新值")
	}

	// 旧 rkAuth 已作废。
	again := newBody
	again.RkAuth = old.RkAuth
	again.KdfSalt = bytes.Repeat([]byte{0xB1}, 16)
	again.AuthKey = bytes.Repeat([]byte{0xB2}, 32)
	again.RkSalt = bytes.Repeat([]byte{0xB3}, 16)
	again.RkAuthNew = bytes.Repeat([]byte{0xB4}, 32)
	if r := srv.call(t, http.MethodPost, "/api/v1/recover", again, s2bDevice(devA)); r.status != http.StatusUnauthorized || s2bErrorCode(t, r) != "AUTH_FAILED" {
		t.Errorf("旧 rkAuth 再次 recover = %d/%s，期望 401/AUTH_FAILED", r.status, s2bErrorCode(t, r))
	}
	// 失败的恢复也要写 unlock_log(fail)，设备的 failCount 应体现出来。
	if fc := s2bFindDevice(t, s2bListDevices(t, srv, tr.Token), devA).FailCount; fc < 1 {
		t.Errorf("恢复失败后设备 failCount = %d，期望 >= 1", fc)
	}

	// 新 rkAuth 可继续恢复。
	next := again
	next.RkAuth = newBody.RkAuthNew
	next.AuthKey = bytes.Repeat([]byte{0xC2}, 32)
	next.RkSalt = bytes.Repeat([]byte{0xC3}, 16)
	next.RkAuthNew = bytes.Repeat([]byte{0xC4}, 32)
	if r := srv.call(t, http.MethodPost, "/api/v1/recover", next, s2bDevice(devA)); r.status != http.StatusOK {
		t.Errorf("新 rkAuth recover = %d，期望 200，体: %s", r.status, r.body)
	}
}

// ---------- S2b-T06 设备与解锁记录 ----------

const (
	s2bUAChrome  = "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0"
	s2bUAEdge    = "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Edg/120.0"
	s2bUAFirefox = "Mozilla/5.0 (Windows NT 10.0; rv:121.0) Gecko/20100101 Firefox/121.0"
	s2bUAOther   = "curl/8.5.0"
)

func TestS2bT06Devices(t *testing.T) {
	srv := s2bStartServer(t)
	devA, devB, devC, devD := s2bDeviceID(60), s2bDeviceID(61), s2bDeviceID(62), s2bDeviceID(63)
	init := s2bDefaultInit(0xA0)
	tokenA := s2bInit(t, srv, devA, init, s2bUAChrome).Token

	loginB1 := s2bLogin(t, srv, devB, init.AuthKey, "工作本", s2bUAEdge)
	if loginB1.status != http.StatusOK {
		t.Fatalf("设备 B 登录 = %d，体: %s", loginB1.status, loginB1.body)
	}
	// 已有设备再次登录不改变 kind。
	if r := s2bLogin(t, srv, devB, init.AuthKey, "工作本", s2bUAFirefox); r.status != http.StatusOK {
		t.Fatalf("设备 B 二次登录 = %d", r.status)
	}
	var tb2 s2bTokenResp
	s2bDecode(t, s2bLogin(t, srv, devB, init.AuthKey, "工作本", s2bUAEdge), &tb2)

	loginC := s2bLogin(t, srv, devC, init.AuthKey, "", s2bUAFirefox)
	if loginC.status != http.StatusOK {
		t.Fatalf("设备 C 登录 = %d", loginC.status)
	}
	var tc s2bTokenResp
	s2bDecode(t, loginC, &tc)

	loginD := s2bLogin(t, srv, devD, init.AuthKey, "脚本", s2bUAOther)
	if loginD.status != http.StatusOK {
		t.Fatalf("设备 D 登录 = %d", loginD.status)
	}

	devs := s2bListDevices(t, srv, tokenA)
	a := s2bFindDevice(t, devs, devA)
	b := s2bFindDevice(t, devs, devB)
	c := s2bFindDevice(t, devs, devC)
	d := s2bFindDevice(t, devs, devD)
	if a.Kind == "" {
		t.Errorf("init 创建的设备 kind 为空")
	}
	if b.Kind != "Edge" {
		t.Errorf("Edge UA 的 kind = %q，期望 Edge（二次登录不应改写）", b.Kind)
	}
	if c.Kind != "Firefox" {
		t.Errorf("Firefox UA 的 kind = %q，期望 Firefox", c.Kind)
	}
	if d.Kind != "Other" {
		t.Errorf("未知 UA 的 kind = %q，期望 Other", d.Kind)
	}
	if c.Name != "未命名设备" {
		t.Errorf("空 deviceName 的设备名 = %q，期望 未命名设备", c.Name)
	}
	for _, obj := range []*s2bDeviceObj{a, b, c, d} {
		if !obj.LoggedIn {
			t.Errorf("设备 %s 有未过期令牌，loggedIn 应为 true", obj.ID)
		}
	}

	// 改名边界：0 / 31 字符拒绝，1 / 30 字符接受，不存在 404。
	for _, name := range []string{"", strings.Repeat("a", 31)} {
		r := srv.call(t, http.MethodPatch, "/api/v1/devices/"+devB, map[string]string{"name": name}, s2bBearer(tokenA))
		if r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "BAD_NAME" {
			t.Errorf("改名 %d 字符 = %d/%s，期望 400/BAD_NAME", len(name), r.status, s2bErrorCode(t, r))
		}
	}
	for _, name := range []string{"x", strings.Repeat("b", 30)} {
		r := srv.call(t, http.MethodPatch, "/api/v1/devices/"+devB, map[string]string{"name": name}, s2bBearer(tokenA))
		if r.status != http.StatusOK {
			t.Fatalf("改名 %d 字符 = %d，期望 200，体: %s", len(name), r.status, r.body)
		}
		var obj s2bDeviceObj
		s2bDecode(t, r, &obj)
		if obj.Name != name {
			t.Errorf("改名后 name = %q，期望 %q", obj.Name, name)
		}
	}
	if r := srv.call(t, http.MethodPatch, "/api/v1/devices/"+s2bDeviceID(9999), map[string]string{"name": "x"}, s2bBearer(tokenA)); r.status != http.StatusNotFound {
		t.Errorf("改名不存在设备 = %d，期望 404", r.status)
	}
	// 长度按「字符」计：30 个汉字应接受，31 个应拒绝（若按字节计则 30 汉字会被误拒）。
	if r := srv.call(t, http.MethodPatch, "/api/v1/devices/"+devB, map[string]string{"name": strings.Repeat("汉", 30)}, s2bBearer(tokenA)); r.status != http.StatusOK {
		t.Errorf("改名 30 个汉字 = %d，期望 200，体: %s", r.status, r.body)
	}
	if r := srv.call(t, http.MethodPatch, "/api/v1/devices/"+devB, map[string]string{"name": strings.Repeat("汉", 31)}, s2bBearer(tokenA)); r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "BAD_NAME" {
		t.Errorf("改名 31 个汉字 = %d/%s，期望 400/BAD_NAME", r.status, s2bErrorCode(t, r))
	}

	// failCount：对已有设备做一次错误登录。
	wrong := bytes.Repeat([]byte{0xEF}, 32)
	if r := s2bLogin(t, srv, devB, wrong, "工作本", s2bUAEdge); r.status != http.StatusUnauthorized {
		t.Fatalf("设备 B 错误登录 = %d，期望 401", r.status)
	}
	devs = s2bListDevices(t, srv, tokenA)
	if got := s2bFindDevice(t, devs, devB).FailCount; got != 1 {
		t.Errorf("设备 B failCount = %d，期望 1", got)
	}

	// loggedIn：退出 C 后变 false。
	if r := srv.call(t, http.MethodPost, "/api/v1/logout", nil, s2bBearer(tc.Token)); r.status != http.StatusNoContent {
		t.Fatalf("设备 C logout = %d，期望 204", r.status)
	}
	devs = s2bListDevices(t, srv, tokenA)
	if s2bFindDevice(t, devs, devC).LoggedIn {
		t.Errorf("设备 C 已退出，loggedIn 应为 false")
	}

	// 删除设备：连带解锁记录与令牌；该设备令牌 401。
	if r := srv.call(t, http.MethodDelete, "/api/v1/devices/"+devB, nil, s2bBearer(tokenA)); r.status != http.StatusNoContent {
		t.Fatalf("删除设备 B = %d，期望 204，体: %s", r.status, r.body)
	}
	if r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, s2bBearer(tb2.Token)); r.status != http.StatusUnauthorized {
		t.Errorf("被删设备令牌 = %d，期望 401", r.status)
	}
	devs = s2bListDevices(t, srv, tokenA)
	for _, obj := range devs {
		if obj.ID == devB {
			t.Errorf("删除后设备列表仍含 %s", devB)
		}
	}
	if n := s2bQueryInt(t, srv.dbPath(), `SELECT COUNT(*) FROM sessions WHERE device_id=?`, devB); n != 0 {
		t.Errorf("删除设备后仍有 %d 个令牌", n)
	}
	if n := s2bQueryInt(t, srv.dbPath(), `SELECT COUNT(*) FROM unlock_log WHERE device_id=?`, devB); n != 0 {
		t.Errorf("删除设备后仍有 %d 条解锁记录", n)
	}

	// 重复删除 404。
	if r := srv.call(t, http.MethodDelete, "/api/v1/devices/"+devB, nil, s2bBearer(tokenA)); r.status != http.StatusNotFound {
		t.Errorf("重复删除设备 = %d，期望 404", r.status)
	}
}

func TestS2bT06DeleteCurrentDevice(t *testing.T) {
	srv := s2bStartServer(t)
	devA := s2bDeviceID(70)
	init := s2bDefaultInit(0xB0)
	tokenA := s2bInit(t, srv, devA, init, s2bUAChrome).Token

	if r := srv.call(t, http.MethodDelete, "/api/v1/devices/"+devA, nil, s2bBearer(tokenA)); r.status != http.StatusNoContent {
		t.Fatalf("删除当前设备 = %d，期望 204，体: %s", r.status, r.body)
	}
	if r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, s2bBearer(tokenA)); r.status != http.StatusUnauthorized {
		t.Errorf("删除当前设备后令牌 = %d，期望 401", r.status)
	}
}

func TestS2bT06Unlocks(t *testing.T) {
	srv := s2bStartServer(t)
	devA := s2bDeviceID(80)
	init := s2bDefaultInit(0xC0)
	tokenA := s2bInit(t, srv, devA, init, s2bUAChrome).Token
	for i := 0; i < 3; i++ {
		if r := s2bLogin(t, srv, devA, init.AuthKey, "主机", s2bUAChrome); r.status != http.StatusOK {
			t.Fatalf("第 %d 次登录 = %d", i+1, r.status)
		}
	}

	now := time.Now().UnixMilli()
	offline := func(ats ...int64) map[string]any {
		items := make([]map[string]int64, 0, len(ats))
		for _, at := range ats {
			items = append(items, map[string]int64{"at": at})
		}
		return map[string]any{"items": items}
	}
	r := srv.call(t, http.MethodPost, "/api/v1/unlocks/offline",
		offline(now-3*3600*1000, now-2*3600*1000, now-3600*1000), s2bBearer(tokenA))
	if r.status != http.StatusOK {
		t.Fatalf("离线补传 = %d，期望 200，体: %s", r.status, r.body)
	}
	var added struct {
		Added int `json:"added"`
	}
	s2bDecode(t, r, &added)
	if added.Added != 3 {
		t.Errorf("离线补传 added = %d，期望 3", added.Added)
	}

	ur := srv.call(t, http.MethodGet, "/api/v1/devices/"+devA+"/unlocks", nil, s2bBearer(tokenA))
	if ur.status != http.StatusOK {
		t.Fatalf("GET unlocks = %d，期望 200，体: %s", ur.status, ur.body)
	}
	var unlocks []s2bUnlock
	s2bDecode(t, ur, &unlocks)
	if len(unlocks) == 0 {
		t.Fatalf("解锁记录为空")
	}
	for i := 1; i < len(unlocks); i++ {
		if unlocks[i-1].At < unlocks[i].At {
			t.Errorf("解锁记录未按 at 降序：第 %d 条 %d < 第 %d 条 %d", i-1, unlocks[i-1].At, i, unlocks[i].At)
		}
	}
	offlineCount, okCount := 0, 0
	for _, u := range unlocks {
		switch u.Result {
		case "offline":
			offlineCount++
			if u.IP != "—" {
				t.Errorf("离线记录 ip = %q，期望 —", u.IP)
			}
		case "ok":
			okCount++
		}
	}
	if offlineCount != 3 {
		t.Errorf("offline 记录数 = %d，期望 3", offlineCount)
	}
	if okCount < 1 {
		t.Errorf("缺少 ok 解锁记录")
	}

	// 删除一条记录；再次删除同一 id 404；不存在设备 404。
	firstID := unlocks[0].ID
	if dr := srv.call(t, http.MethodDelete, fmt.Sprintf("/api/v1/unlocks/%d", firstID), nil, s2bBearer(tokenA)); dr.status != http.StatusNoContent {
		t.Fatalf("删除解锁记录 = %d，期望 204", dr.status)
	}
	if dr := srv.call(t, http.MethodDelete, fmt.Sprintf("/api/v1/unlocks/%d", firstID), nil, s2bBearer(tokenA)); dr.status != http.StatusNotFound {
		t.Errorf("重复删除解锁记录 = %d，期望 404", dr.status)
	}
	if dr := srv.call(t, http.MethodGet, "/api/v1/devices/"+s2bDeviceID(9998)+"/unlocks", nil, s2bBearer(tokenA)); dr.status != http.StatusNotFound {
		t.Errorf("不存在设备的解锁记录 = %d，期望 404", dr.status)
	}

	// 上限：100 条接受，101 条拒绝。
	ats100 := make([]int64, 100)
	for i := range ats100 {
		ats100[i] = now - int64(i+1)*1000
	}
	r = srv.call(t, http.MethodPost, "/api/v1/unlocks/offline", offline(ats100...), s2bBearer(tokenA))
	if r.status != http.StatusOK {
		t.Errorf("100 条离线补传 = %d，期望 200，体: %s", r.status, r.body)
	} else {
		s2bDecode(t, r, &added)
		if added.Added != 100 {
			t.Errorf("100 条离线补传 added = %d，期望 100", added.Added)
		}
	}
	ats101 := make([]int64, 101)
	for i := range ats101 {
		ats101[i] = now - int64(i+1)*1000
	}
	if r := srv.call(t, http.MethodPost, "/api/v1/unlocks/offline", offline(ats101...), s2bBearer(tokenA)); r.status != http.StatusBadRequest {
		t.Errorf("101 条离线补传 = %d，期望 400", r.status)
	}
	// 时间校验：Now+5min 以内接受，超过拒绝。
	if r := srv.call(t, http.MethodPost, "/api/v1/unlocks/offline",
		offline(time.Now().Add(4*time.Minute).UnixMilli()), s2bBearer(tokenA)); r.status != http.StatusOK {
		t.Errorf("Now+4min 离线补传 = %d，期望 200，体: %s", r.status, r.body)
	}
	if r := srv.call(t, http.MethodPost, "/api/v1/unlocks/offline",
		offline(time.Now().Add(10*time.Minute).UnixMilli()), s2bBearer(tokenA)); r.status != http.StatusBadRequest {
		t.Errorf("未来时间离线补传 = %d，期望 400", r.status)
	}
}

// S2b-T06 解锁记录每台设备只保留最近 100 条（PROJECT.md 第 4 节 / 测试计划 T09）。
func TestS2bT06UnlockTrim(t *testing.T) {
	srv := s2bStartServer(t)
	devA := s2bDeviceID(85)
	init := s2bDefaultInit(0xC5)
	tokenA := s2bInit(t, srv, devA, init, s2bUAChrome).Token

	now := time.Now().UnixMilli()
	offline := func(base int64) map[string]any {
		items := make([]map[string]int64, 0, 100)
		for i := 0; i < 100; i++ {
			items = append(items, map[string]int64{"at": base - int64(i)*1000})
		}
		return map[string]any{"items": items}
	}
	// 两批共 200 条（加上 init 的 1 条 ok），明显超过 100 条上限。
	for _, base := range []int64{now - 10*60*1000, now - 60*1000} {
		r := srv.call(t, http.MethodPost, "/api/v1/unlocks/offline", offline(base), s2bBearer(tokenA))
		if r.status != http.StatusOK {
			t.Fatalf("离线补传 = %d，期望 200，体: %s", r.status, r.body)
		}
	}

	r := srv.call(t, http.MethodGet, "/api/v1/devices/"+devA+"/unlocks", nil, s2bBearer(tokenA))
	if r.status != http.StatusOK {
		t.Fatalf("GET unlocks = %d，期望 200", r.status)
	}
	var unlocks []s2bUnlock
	s2bDecode(t, r, &unlocks)
	if len(unlocks) > 100 {
		t.Errorf("解锁记录 = %d 条，期望最多 100 条", len(unlocks))
	}
	if len(unlocks) == 0 {
		t.Fatalf("解锁记录为空")
	}
	// 最近一批补传的首条（最新的一条补传记录）必须仍在；最旧的应被裁掉。
	newest := now - 60*1000
	found := false
	for _, u := range unlocks {
		if u.At == newest {
			found = true
		}
	}
	if !found {
		t.Errorf("裁剪后缺少最新补传记录 at=%d，首条 at=%d", newest, unlocks[0].At)
	}
	if oldest := now - 10*60*1000; unlocks[len(unlocks)-1].At == oldest {
		t.Errorf("裁剪后仍保留最旧记录 at=%d", oldest)
	}
}

// ---------- S2b-T07 安全 ----------

func TestS2bT07ResponsesAndLogsRedacted(t *testing.T) {
	srv := s2bStartServer(t)
	devA, devB := s2bDeviceID(90), s2bDeviceID(91)
	init := s2bDefaultInit(0xE0)
	tokenA := s2bInit(t, srv, devA, init, s2bUAChrome).Token

	lr := s2bLogin(t, srv, devB, init.AuthKey, "日志设备", s2bUAChrome)
	if lr.status != http.StatusOK {
		t.Fatalf("登录失败: %d %s", lr.status, lr.body)
	}
	var tr s2bTokenResp
	s2bDecode(t, lr, &tr)

	// 非令牌签发接口的响应体不得回显敏感原文。
	r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, s2bBearer(tokenA))
	salt := s2bQueryBlob(t, srv.dbPath(), `SELECT server_salt FROM vault WHERE id=1`)
	sum := sha256.Sum256(append(append([]byte{}, salt...), init.AuthKey...))
	combined := string(r.body)
	for _, ev := range []string{
		s2bB64(init.AuthKey), hex.EncodeToString(init.AuthKey),
		s2bB64(init.RkAuth), hex.EncodeToString(init.RkAuth),
		s2bB64(sum[:]), hex.EncodeToString(sum[:]),
		tr.Token,
	} {
		if strings.Contains(combined, ev) {
			t.Errorf("设备列表响应出现敏感原文 %q", ev)
		}
	}

	// 错误响应不得回显请求中的敏感字段。
	bad := s2bDefaultInit(0xE1)
	bad.AuthKey = bytes.Repeat([]byte{0xFA}, 32)
	br := srv.call(t, http.MethodPost, "/api/v1/init", bad, s2bDevice(s2bDeviceID(92)))
	if strings.Contains(string(br.body), s2bB64(bad.AuthKey)) || strings.Contains(string(br.body), hex.EncodeToString(bad.AuthKey)) {
		t.Errorf("错误响应回显了 authKey: %s", br.body)
	}

	// 日志文件：不得出现 authKey / rkAuth / token 原文与 Authorization 值。
	logs := s2bReadLogs(t, srv.root)
	if !strings.Contains(logs, "/login") {
		t.Fatalf("日志中未找到登录请求记录，无法验证脱敏，日志内容: %s", logs)
	}
	for _, ev := range []string{
		s2bB64(init.AuthKey), hex.EncodeToString(init.AuthKey),
		s2bB64(init.RkAuth), hex.EncodeToString(init.RkAuth),
		tr.Token, "Bearer " + tr.Token,
	} {
		if strings.Contains(logs, ev) {
			t.Errorf("日志中出现敏感原文 %q", ev)
		}
	}

	// auth_hash 也不得出现在日志里（按接口 SHA256(server_salt‖authKey) 重算）。
	for _, ev := range []string{s2bB64(sum[:]), hex.EncodeToString(sum[:])} {
		if strings.Contains(logs, ev) {
			t.Errorf("日志中出现 auth_hash 值 %q", ev)
		}
	}
}

func TestS2bT07BodyTooLarge(t *testing.T) {
	srv := s2bStartServer(t)
	devA := s2bDeviceID(95)

	// 恰好 1 MB 不应因大小被拒。
	exact := s2bBigBody(1024 * 1024)
	if len(exact) != 1024*1024 {
		t.Fatalf("构造的请求体长度 = %d，期望 1048576", len(exact))
	}
	r := srv.callRaw(t, http.MethodPost, "/api/v1/init", exact, s2bDevice(devA))
	if r.status == http.StatusRequestEntityTooLarge {
		t.Errorf("恰好 1 MB 的请求体被 413 拒绝")
	}

	over := s2bBigBody(1024*1024 + 1)
	r = srv.callRaw(t, http.MethodPost, "/api/v1/init", over, s2bDevice(devA))
	if r.status != http.StatusRequestEntityTooLarge {
		t.Fatalf("1 MB+1 字节请求体 = %d，期望 413，体: %s", r.status, r.body)
	}
	if code := s2bErrorCode(t, r); code != "TOO_LARGE" {
		t.Errorf("413 code = %s，期望 TOO_LARGE", code)
	}
}

// s2bB64 返回 Go JSON 编码 []byte 时使用的标准 Base64。
func s2bB64(b []byte) string { return base64.StdEncoding.EncodeToString(b) }

// s2bBigBody 构造总长度恰为 size 的 JSON 对象（未知字段被忽略）。
func s2bBigBody(size int) []byte {
	const prefix = `{"x":"`
	const suffix = `"}`
	n := size - len(prefix) - len(suffix)
	if n < 0 {
		n = 0
	}
	return []byte(prefix + strings.Repeat("a", n) + suffix)
}

// callRaw 直接发送原始请求体（用于体积上限测试）。
func (s *s2bServer) callRaw(t *testing.T, method, path string, body []byte, headers map[string]string) s2bResp {
	t.Helper()
	req, err := http.NewRequest(method, s.base+path, bytes.NewReader(body))
	if err != nil {
		t.Fatalf("构造请求失败: %v", err)
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		t.Fatalf("%s %s 请求失败: %v", method, path, err)
	}
	defer func() { _ = resp.Body.Close() }()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("读取响应失败: %v", err)
	}
	return s2bResp{status: resp.StatusCode, header: resp.Header, body: data}
}

// s2bReadLogs 汇总 KD_ROOT 下日志文件的全部内容。
func s2bReadLogs(t *testing.T, root string) string {
	t.Helper()
	var dirs []string
	for _, d := range []string{filepath.Join(root, "data", "logs"), filepath.Join(root, "logs")} {
		if st, err := os.Stat(d); err == nil && st.IsDir() {
			dirs = append(dirs, d)
		}
	}
	if len(dirs) == 0 {
		t.Fatalf("未找到日志目录（查找 %s/data/logs 与 %s/logs）", root, root)
	}
	var sb strings.Builder
	for _, dir := range dirs {
		entries, err := os.ReadDir(dir)
		if err != nil {
			t.Fatalf("读取日志目录 %s 失败: %v", dir, err)
		}
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".log") {
				continue
			}
			data, err := os.ReadFile(filepath.Join(dir, e.Name()))
			if err != nil {
				t.Fatalf("读取日志 %s 失败: %v", e.Name(), err)
			}
			sb.Write(data)
			sb.WriteByte('\n')
		}
	}
	return sb.String()
}
