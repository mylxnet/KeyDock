// Package api 实现阶段 0 的 HTTP 接口与静态页面路由。
package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"keydock/internal/auth"
	"keydock/internal/backup"
	"keydock/internal/lan"
	"keydock/internal/logx"
	"keydock/internal/store"
)

// sessMaxAge 为 kd_sess 会话 cookie 的有效期：7 天。
// 关浏览器后不再立即失效，重新打开浏览器仍可复用解锁状态（DESIGN 4.11）；
// 与令牌默认有效期（KD_TOKEN_TTL=168h）一致。改这里等于改「记住解锁」的天数。
const sessMaxAge = 7 * 24 * time.Hour

// Deps 为 api 的依赖注入项。
type Deps struct {
	Version   string
	Store     *store.Store
	Now       func() time.Time       // 可注入时钟
	Web       fs.FS                  // 后台静态文件（生产为 embed，测试可传 fstest.MapFS）
	UserJS    func() ([]byte, error) // 生成油猴脚本内容（公网版）
	TestPages bool                   // 是否提供 /test/* 测试页（KD_TEST_PAGES=1）
	TestFS    fs.FS                  // 测试页文件系统（仅 TestPages 为真时使用）
	Auth      *auth.Service          // 认证服务；nil 时按 Store+Now 自动创建
	Logger    *logx.Logger           // 可选：API 访问日志（不含请求体与敏感头）
	Root      string                 // KD_ROOT，用于 rekey 的 pre_change 备份目录
	Backup    *backup.Service        // 备份服务；nil 时按 Store+Root+Now 自动创建

	// 内网免密通道（DESIGN 第 17 节）。
	Lan       LanConfig                        // 内网通道参数；Enabled 为假时相关路由返回 404
	LanUserJS func(baseURL string) ([]byte, error) // 按内网地址生成内网版脚本
	PureJS    []byte                           // 纯 JS 加密后端（内网 HTTP 后台使用）
}

// LanConfig 描述内网免密通道的对外行为。
type LanConfig struct {
	Enabled             bool          // 是否启用内网 http 监听
	TTL                 time.Duration // 私网来源令牌有效期（KD_LAN_TTL）
	DownloadOnlyPrivate bool          // 内网版脚本是否仅限私网来源下载
	BaseURL             string        // 探测到的内网访问地址，如 http://192.168.1.10:10087
}

// tokenTTLFor 按请求来源返回应签发的令牌有效期：私网来源用内网 TTL，其余用默认 TTL。
func (h *handler) tokenTTLFor(r *http.Request) time.Duration {
	if h.deps.Lan.Enabled && lan.SourceIsPrivate(r) {
		return h.deps.Lan.TTL
	}
	return 0 // 0 表示使用 auth 服务默认有效期
}

// New 构造 HTTP 处理器。
func New(d Deps) http.Handler {
	if d.Now == nil {
		d.Now = time.Now
	}
	if d.Auth == nil && d.Store != nil {
		d.Auth = auth.New(d.Store, auth.Config{Now: d.Now})
	}
	if d.Backup == nil && d.Store != nil {
		var lg backup.Logger
		if d.Logger != nil {
			lg = d.Logger
		}
		d.Backup = backup.New(d.Store, d.Root, d.Now, lg)
	}
	h := &handler{deps: d}
	if d.Web != nil {
		h.files = http.FileServer(http.FS(d.Web))
	}
	return h
}

type handler struct {
	deps  Deps
	files http.Handler

	// rekey 状态保存在内存：同一时刻只允许一个未过期的 rekeyId。
	rekeyMu sync.Mutex
	rekey   *rekeyState

	// restoring 表示正在恢复数据库；为真时其他 /api/v1/* 请求返回 503。
	restoring atomic.Bool
}

// isAdminWebPath 判断路径是否属于管理后台页面或其静态资源。
// 公网来源访问这些路径一律 403，看不到后台登录页与界面；脚本下载与脚本 API 不受影响。
func isAdminWebPath(p string) bool {
	if p == "/" || p == "/index.html" || p == "/app.js" || p == "/app.css" ||
		p == "/icon.svg" || p == "/test-assist.js" {
		return true
	}
	return strings.HasPrefix(p, "/js/") || strings.HasPrefix(p, "/shared/") || strings.HasPrefix(p, "/test/")
}

// writeLANOnlyPage 拒绝公网来源访问管理后台页面。
func writeLANOnlyPage(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusForbidden)
	_, _ = w.Write([]byte("403 管理后台仅允许内网访问\n"))
}

// publicScriptAPIs 是公网来源仍可调用的接口白名单（公网版油猴脚本所需）：
// 登录、令牌刷新、同步（仅密文）与离线补传；其余管理类接口一律仅限内网。
var publicScriptAPIs = map[string]bool{
	"/api/v1/prelogin":        true,
	"/api/v1/login":           true,
	"/api/v1/token/refresh":   true,
	"/api/v1/logout":          true,
	"/api/v1/sync":            true,
	"/api/v1/sync/push":       true,
	"/api/v1/unlocks/offline": true,
}

func publicScriptAPIAllowed(p string) bool {
	return p == "/api/v1/status" || publicScriptAPIs[p]
}

type publicListenerKey struct{}

// PublicListener 包装公网监听端口的处理器，标记请求来自公网端口。
// 启用内网通道后，公网监听上即使来源地址是私网（端口映射/反代改写来源），
// 也一律不提供管理后台与管理接口，避免按来源 IP 判断被绕过。
func PublicListener(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := context.WithValue(r.Context(), publicListenerKey{}, true)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func fromPublicListener(r *http.Request) bool {
	v, _ := r.Context().Value(publicListenerKey{}).(bool)
	return v
}

// adminAllowed 判断当前请求是否允许访问管理后台与管理接口。
// 启用内网通道时只认内网监听端口；未启用内网通道时退回按来源 IP 判断。
func (h *handler) adminAllowed(r *http.Request) bool {
	if fromPublicListener(r) && h.deps.Lan.Enabled {
		return false
	}
	return lan.SourceIsPrivate(r)
}

// ServeHTTP 统一设置安全头后分发路由。
func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h.setSecurityHeaders(w)

	// A1 访问控制：管理后台页面与静态资源只允许内网访问。
	if isAdminWebPath(r.URL.Path) && !h.adminAllowed(r) {
		writeLANOnlyPage(w)
		return
	}

	if strings.HasPrefix(r.URL.Path, "/api/") {
		h.serveAPI(w, r)
		return
	}

	switch {
	case r.URL.Path == "/keydock.user.js":
		h.userJS(w, r)
	case r.URL.Path == "/keydock.meta.js":
		h.userMeta(w, r)
	case r.URL.Path == "/keydock.lan.user.js":
		h.lanUserJS(w, r, false)
	case r.URL.Path == "/keydock.lan.meta.js":
		h.lanUserJS(w, r, true)
	case r.URL.Path == "/shared/crypto-pure.js":
		h.pureCrypto(w, r)
	case r.URL.Path == "/test-assist.js":
		h.testAssist(w, r)
	case strings.HasPrefix(r.URL.Path, "/shared/"):
		h.shared(w, r)
	case strings.HasPrefix(r.URL.Path, "/test/"):
		h.testPage(w, r)
	case r.URL.Path == "/":
		h.index(w, r)
	default:
		h.static(w, r)
	}
}

func (h *handler) setSecurityHeaders(w http.ResponseWriter) {
	hdr := w.Header()
	hdr.Set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'")
	hdr.Set("X-Content-Type-Options", "nosniff")
	hdr.Set("Referrer-Policy", "no-referrer")
	hdr.Set("Strict-Transport-Security", "max-age=31536000")
}

func (h *handler) status(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}

	inited := false
	if h.deps.Store != nil {
		v, err := h.deps.Store.Inited()
		if err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL", "读取 vault 状态失败")
			return
		}
		inited = v
	}

	sess := "kept"
	if _, err := r.Cookie("kd_sess"); err != nil {
		sess = "new"
		value, err := randomToken()
		if err == nil {
			// 记住 7 天：关浏览器后 cookie 不消失，7 天内重新打开仍复用解锁状态。
			http.SetCookie(w, &http.Cookie{
				Name:     "kd_sess",
				Value:    value,
				Path:     "/",
				MaxAge:   int(sessMaxAge / time.Second),
				Secure:   true,
				HttpOnly: true,
				SameSite: http.SameSiteNoneMode,
			})
		}
	}

	body := map[string]any{
		"inited":     inited,
		"version":    h.deps.Version,
		"serverTime": h.deps.Now().UnixMilli(),
		"sess":       sess,
		"lan":        h.lanStatus(r),
	}
	writeJSON(w, http.StatusOK, body)
}

// lanStatus 返回内网通道的对外信息：设置页据此展示下载入口与吊销状态，
// 内网版脚本用其中的 epoch 判断会话是否已被吊销。
func (h *handler) lanStatus(r *http.Request) map[string]any {
	info := map[string]any{
		"enabled": h.deps.Lan.Enabled,
		"epoch":   h.lanEpoch(),
	}
	if !h.deps.Lan.Enabled {
		return info
	}
	info["private"] = lan.SourceIsPrivate(r)
	info["ttlHours"] = int(h.deps.Lan.TTL / time.Hour)
	// 只有私网来源才能确定内网地址：直接用当前访问地址（含宿主机映射端口），
	// 容器内的网卡枚举拿到的是容器地址，拿去展示会误导。
	if lan.SourceIsPrivate(r) {
		info["url"] = "http://" + r.Host
	}
	return info
}

func (h *handler) index(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if h.deps.Web == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "静态文件不可用")
		return
	}
	data, err := fs.ReadFile(h.deps.Web, "index.html")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取首页失败")
		return
	}
	// 内网通道是 HTTP：该页面下浏览器不提供 crypto.subtle，
	// 把后台的加密后端换成纯 JS 版，页面其余结构完全不变。
	if r.TLS == nil {
		data = bytes.Replace(data,
			[]byte(`<script src="/shared/crypto.js"></script>`),
			[]byte(`<script src="/shared/crypto-pure.js"></script>`), 1)
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

func (h *handler) static(w http.ResponseWriter, r *http.Request) {
	if h.files == nil {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "资源不存在")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	// 静态资源随镜像更新（embed.FS 没有修改时间，也就没有 ETag），
	// 禁止浏览器沿用旧副本，避免升级后页面还在跑上一版 JS / CSS。
	w.Header().Set("Cache-Control", "no-cache, must-revalidate")
	h.files.ServeHTTP(w, r)
}

// testAssist 提供用户测试辅助脚本：KD_TEST_PAGES=1 时返回内容，否则返回空内容。
// 正式模式下保持 200 + application/javascript + 长度 0，页面引用该地址不会报错。
func (h *handler) testAssist(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
	if !h.deps.TestPages || h.deps.Web == nil {
		w.WriteHeader(http.StatusOK)
		return
	}
	data, err := fs.ReadFile(h.deps.Web, "test-assist.js")
	if err != nil {
		w.WriteHeader(http.StatusOK)
		return
	}
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

// sharedFiles 为允许通过 /shared/ 访问的前端模块白名单。
var sharedFiles = map[string]bool{
	"crypto.js": true,
	"psl.js":    true,
	"api.js":    true,
	"csv.js":    true,
}

// shared 提供后台与油猴脚本共用的前端模块（Content-Type 固定为 JavaScript）。
func (h *handler) shared(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/shared/")
	if !sharedFiles[name] {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "资源不存在")
		return
	}
	if h.deps.Web == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "静态文件不可用")
		return
	}
	data, err := fs.ReadFile(h.deps.Web, "shared/"+name)
	if err != nil {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "资源不存在")
		return
	}
	w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

// testPage 提供开发期测试页；默认关闭（KD_TEST_PAGES 未设置时返回 404）。
func (h *handler) testPage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if !h.deps.TestPages || h.deps.TestFS == nil {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "资源不存在")
		return
	}
	// 测试页含内联脚本与样式，单独放宽 CSP；正式页面不受影响。
	w.Header().Set("Content-Security-Policy",
		"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")

	name := strings.TrimPrefix(r.URL.Path, "/test/")
	if name == "" || name == "." || !fs.ValidPath(name) {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "测试页不存在")
		return
	}
	data, err := fs.ReadFile(h.deps.TestFS, name)
	if err != nil {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "测试页不存在")
		return
	}
	w.Header().Set("Content-Type", contentTypeOf(name))
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

// contentTypeOf 按扩展名返回测试页的 Content-Type。
func contentTypeOf(name string) string {
	switch {
	case strings.HasSuffix(name, ".html"):
		return "text/html; charset=utf-8"
	case strings.HasSuffix(name, ".js"):
		return "application/javascript; charset=utf-8"
	case strings.HasSuffix(name, ".css"):
		return "text/css; charset=utf-8"
	case strings.HasSuffix(name, ".json"):
		return "application/json"
	case strings.HasSuffix(name, ".svg"):
		return "image/svg+xml"
	default:
		return "application/octet-stream"
	}
}

func (h *handler) userJS(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if h.deps.UserJS == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "脚本不可用")
		return
	}
	data, err := h.deps.UserJS()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "生成脚本失败")
		return
	}
	w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

func (h *handler) userMeta(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if h.deps.UserJS == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "脚本不可用")
		return
	}
	data, err := h.deps.UserJS()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "生成脚本失败")
		return
	}
	meta, err := extractMeta(data)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(meta)
	}
}

const (
	metaStart = "// ==UserScript=="
	metaEnd   = "// ==/UserScript=="
)

// extractMeta 只保留 UserScript 元数据块（含起止标记）。
func extractMeta(data []byte) ([]byte, error) {
	start := bytes.Index(data, []byte(metaStart))
	if start < 0 {
		return nil, fmt.Errorf("脚本缺少 %s 元数据块", metaStart)
	}
	end := bytes.Index(data[start:], []byte(metaEnd))
	if end < 0 {
		return nil, fmt.Errorf("脚本缺少 %s 结束标记", metaEnd)
	}
	block := data[start : start+end+len(metaEnd)]
	// 末尾补一个换行，便于客户端按文本处理。
	out := make([]byte, len(block), len(block)+1)
	copy(out, block)
	if len(out) == 0 || out[len(out)-1] != '\n' {
		out = append(out, '\n')
	}
	return out, nil
}

func randomToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// writeError 输出统一错误体 {"error":{"code","message"}}。
func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{
		"error": map[string]string{
			"code":    code,
			"message": message,
		},
	})
}
