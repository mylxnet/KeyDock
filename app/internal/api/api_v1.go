package api

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"mime"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"keydock/internal/auth"
	"keydock/internal/lan"
	"keydock/internal/store"
)

// maxBody 为除导入/恢复上传外接口的请求体上限（PROJECT.md 第 7 节）。
const maxBody = 1 << 20

// deviceIDPattern 为 X-KD-Device 的格式约束。
var deviceIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{22,64}$`)

// statusRecorder 记录响应状态码，供访问日志使用。
type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}

func (r *statusRecorder) Write(p []byte) (int, error) {
	if r.status == 0 {
		r.status = http.StatusOK
	}
	return r.ResponseWriter.Write(p)
}

// serveAPI 处理 /api/ 下的全部请求，并写一条不含敏感字段的访问日志。
func (h *handler) serveAPI(w http.ResponseWriter, r *http.Request) {
	start := time.Now()
	rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
	h.routeAPI(rec, r)
	if h.deps.Logger != nil {
		dev := ""
		if v := r.Header.Get("X-KD-Device"); v != "" {
			dev = shortDevice(v)
		}
		h.deps.Logger.Infof("[api] %s %s %d %dms ip=%s dev=%s",
			r.Method, r.URL.Path, rec.status, time.Since(start).Milliseconds(), clientIP(r), dev)
	}
}

func (h *handler) routeAPI(w http.ResponseWriter, r *http.Request) {
	if h.restoring.Load() {
		writeError(w, http.StatusServiceUnavailable, "RESTORING", "正在恢复数据，请稍候")
		return
	}
	if r.URL.Path == "/api/v1/status" {
		h.status(w, r)
		return
	}
	// A1 访问控制：除公网版脚本必需接口外，管理类接口仅允许内网来源访问。
	if !lan.SourceIsPrivate(r) && !publicScriptAPIAllowed(r.URL.Path) {
		writeError(w, http.StatusForbidden, "LAN_ONLY", "管理后台与敏感操作仅允许内网访问")
		return
	}
	if !strings.HasPrefix(r.URL.Path, "/api/v1/") {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "接口不存在")
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/v1")

	switch rest {
	case "/init":
		h.init(w, r)
	case "/prelogin":
		h.prelogin(w, r)
	case "/login":
		h.login(w, r)
	case "/recover/prelogin":
		h.recoverPrelogin(w, r)
	case "/recover":
		h.recover(w, r)
	case "/token/refresh":
		h.refresh(w, r)
	case "/lan/epoch":
		h.lanEpochInfo(w, r)
	case "/lan/revoke":
		h.lanRevoke(w, r)
	case "/lan":
		h.lanInfo(w, r)
	case "/logout":
		h.logout(w, r)
	case "/sessions/revoke-all":
		h.revokeAll(w, r)
	case "/devices":
		h.devices(w, r)
	case "/unlocks/offline":
		h.unlocksOffline(w, r)
	case "/sync":
		h.syncPull(w, r)
	case "/sync/push":
		h.syncPush(w, r)
	case "/rekey/begin":
		h.rekeyBegin(w, r)
	case "/rekey/commit":
		h.rekeyCommit(w, r)
	case "/settings/backup":
		h.backupSettings(w, r)
	case "/fs/dirs":
		h.fsDirs(w, r)
	case "/fs/mkdir":
		h.fsMkdir(w, r)
	case "/backups":
		h.backups(w, r)
	case "/restore/upload":
		h.restoreUpload(w, r)
	default:
		parts := strings.Split(strings.Trim(rest, "/"), "/")
		switch {
		case len(parts) == 2 && parts[0] == "devices":
			h.deviceItem(w, r, parts[1])
		case len(parts) == 3 && parts[0] == "devices" && parts[2] == "unlocks":
			h.deviceUnlocks(w, r, parts[1])
		case len(parts) == 2 && parts[0] == "unlocks":
			h.unlockItem(w, r, parts[1])
		case len(parts) == 3 && parts[0] == "items" && parts[2] == "history":
			h.itemHistory(w, r, parts[1])
		case len(parts) == 3 && parts[0] == "items" && parts[2] == "restore":
			h.itemRestore(w, r, parts[1])
		case len(parts) >= 2 && parts[0] == "backups":
			h.backupSubroute(w, r, parts[1:])
		default:
			writeError(w, http.StatusNotFound, "NOT_FOUND", "接口不存在")
		}
	}
}

// ---------- 请求/响应结构 ----------

type initRequest struct {
	KdfSalt     string `json:"kdfSalt"`
	KdfIter     int    `json:"kdfIter"`
	AuthKey     string `json:"authKey"`
	WrappedVK   string `json:"wrappedVK"`
	RkSalt      string `json:"rkSalt"`
	RkAuth      string `json:"rkAuth"`
	WrappedVKRk string `json:"wrappedVKRk"`
	DeviceName  string `json:"deviceName"`
}

type loginRequest struct {
	AuthKey    string `json:"authKey"`
	DeviceName string `json:"deviceName"`
}

type recoverRequest struct {
	RkAuth      string `json:"rkAuth"`
	KdfSalt     string `json:"kdfSalt"`
	AuthKey     string `json:"authKey"`
	WrappedVK   string `json:"wrappedVK"`
	RkSalt      string `json:"rkSalt"`
	RkAuthNew   string `json:"rkAuthNew"`
	WrappedVKRk string `json:"wrappedVKRk"`
	DeviceName  string `json:"deviceName"`
}

type renameRequest struct {
	Name string `json:"name"`
}

type offlineRequest struct {
	Items []offlineItem `json:"items"`
}

type offlineItem struct {
	At int64 `json:"at"`
}

type tokenResponse struct {
	Token     string `json:"token"`
	ExpiresAt int64  `json:"expiresAt"`
}

type deviceResponse struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	FirstAt   int64  `json:"firstAt"`
	LastAt    int64  `json:"lastAt"`
	LastIP    string `json:"lastIp"`
	LoggedIn  bool   `json:"loggedIn"`
	FailCount int    `json:"failCount"`
}

type unlockResponse struct {
	ID     int64  `json:"id"`
	At     int64  `json:"at"`
	IP     string `json:"ip"`
	Result string `json:"result"`
}

// ---------- 认证类接口 ----------

func (h *handler) init(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	deviceID, ok := h.requireDevice(w, r)
	if !ok {
		return
	}
	if h.deps.Store == nil || h.deps.Auth == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务未就绪")
		return
	}
	inited, err := h.deps.Store.Inited()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取 vault 状态失败")
		return
	}
	if inited {
		writeError(w, http.StatusConflict, "ALREADY_INITED", "已初始化")
		return
	}

	var req initRequest
	if !h.decodeJSON(w, r, &req) {
		return
	}
	kdfSalt, err := decodeB64(req.KdfSalt, 16)
	if err != nil || req.KdfIter < 100000 {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "kdfSalt 须为 16 字节且 kdfIter 不小于 100000")
		return
	}
	authKey, err := decodeB64(req.AuthKey, 32)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "authKey 须为 32 字节")
		return
	}
	rkSalt, err := decodeB64(req.RkSalt, 16)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "rkSalt 须为 16 字节")
		return
	}
	rkAuth, err := decodeB64(req.RkAuth, 32)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "rkAuth 须为 32 字节")
		return
	}
	if !validCipher(req.WrappedVK) {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "wrappedVK 不是合法密文")
		return
	}
	if !validCipher(req.WrappedVKRk) {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "wrappedVKRk 不是合法密文")
		return
	}

	serverSalt, err := randomBytes(16)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "生成服务端盐失败")
		return
	}
	now := h.deps.Now().UnixMilli()
	v := &store.Vault{
		KdfSalt:      kdfSalt,
		KdfIter:      req.KdfIter,
		ServerSalt:   serverSalt,
		AuthHash:     auth.HashCredential(serverSalt, authKey),
		WrappedVK:    req.WrappedVK,
		RkSalt:       rkSalt,
		RkAuthHash:   auth.HashCredential(serverSalt, rkAuth),
		WrappedVKRk:  req.WrappedVKRk,
		VaultVersion: 1,
		CreatedAt:    now,
	}
	d := store.Device{
		ID:     deviceID,
		Name:   normalizeDeviceName(req.DeviceName),
		Kind:   deviceKind(r.UserAgent()),
		LastIP: clientIP(r),
	}
	token, expiresAt, err := h.deps.Auth.Init(v, d, clientIP(r))
	if errors.Is(err, auth.ErrAlreadyInited) {
		writeError(w, http.StatusConflict, "ALREADY_INITED", "已初始化")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "初始化失败")
		return
	}
	writeJSON(w, http.StatusCreated, tokenResponse{Token: token, ExpiresAt: expiresAt})
}

func (h *handler) prelogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	v, err := h.vault()
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "NOT_INITED", "尚未初始化")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取 vault 失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"kdfSalt": base64.StdEncoding.EncodeToString(v.KdfSalt),
		"kdfIter": v.KdfIter,
	})
}

func (h *handler) login(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	deviceID, ok := h.requireDevice(w, r)
	if !ok {
		return
	}
	if h.deps.Store == nil || h.deps.Auth == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务未就绪")
		return
	}
	v, err := h.vault()
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "NOT_INITED", "尚未初始化")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取 vault 失败")
		return
	}

	var req loginRequest
	if !h.decodeJSON(w, r, &req) {
		return
	}
	authKey, err := decodeB64(req.AuthKey, 32)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "authKey 须为 32 字节")
		return
	}

	ip := clientIP(r)
	err = h.deps.Auth.CheckLogin(ip, authKey)
	switch {
	case err == nil:
	case errors.Is(err, auth.ErrAuthFailed):
		_, _ = h.deps.Store.AddUnlock(store.UnlockLog{
			DeviceID: deviceID, At: h.deps.Now().UnixMilli(), IP: ip, Result: "fail",
		})
		writeError(w, http.StatusUnauthorized, "AUTH_FAILED", "认证失败")
		return
	case errors.Is(err, auth.ErrLocked):
		h.writeLocked(w, err)
		return
	case errors.Is(err, auth.ErrRateLimited):
		writeError(w, http.StatusTooManyRequests, "RATE_LIMITED", "登录尝试过于频繁")
		return
	case errors.Is(err, auth.ErrNotInited):
		writeError(w, http.StatusNotFound, "NOT_INITED", "尚未初始化")
		return
	default:
		writeError(w, http.StatusInternalServerError, "INTERNAL", "登录校验失败")
		return
	}

	d := store.Device{
		ID:     deviceID,
		Name:   normalizeDeviceName(req.DeviceName),
		Kind:   deviceKind(r.UserAgent()),
		LastIP: ip,
	}
	if err := h.deps.Store.TouchDevice(d, h.deps.Now().UnixMilli()); err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "更新设备失败")
		return
	}
	// 令牌有效期按来源分流：内网来源用 KD_LAN_TTL，公网来源用 KD_TOKEN_TTL。
	token, expiresAt, err := h.deps.Auth.IssueWithTTL(deviceID, h.tokenTTLFor(r))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "签发令牌失败")
		return
	}
	_, _ = h.deps.Store.AddUnlock(store.UnlockLog{
		DeviceID: deviceID, At: h.deps.Now().UnixMilli(), IP: ip, Result: "ok",
	})
	writeJSON(w, http.StatusOK, map[string]any{
		"token":     token,
		"expiresAt": expiresAt,
		"wrappedVK": v.WrappedVK,
	})
}

func (h *handler) recoverPrelogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	v, err := h.vault()
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "NOT_INITED", "尚未初始化")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取 vault 失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"rkSalt":      base64.StdEncoding.EncodeToString(v.RkSalt),
		"kdfIter":     v.KdfIter,
		"wrappedVKRk": v.WrappedVKRk,
	})
}

func (h *handler) recover(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	deviceID, ok := h.requireDevice(w, r)
	if !ok {
		return
	}
	if h.deps.Store == nil || h.deps.Auth == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务未就绪")
		return
	}
	v, err := h.vault()
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "NOT_INITED", "尚未初始化")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取 vault 失败")
		return
	}

	var req recoverRequest
	if !h.decodeJSON(w, r, &req) {
		return
	}
	rkAuth, err := decodeB64(req.RkAuth, 32)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "rkAuth 须为 32 字节")
		return
	}
	kdfSalt, err := decodeB64(req.KdfSalt, 16)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "kdfSalt 须为 16 字节")
		return
	}
	authKey, err := decodeB64(req.AuthKey, 32)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "authKey 须为 32 字节")
		return
	}
	rkSalt, err := decodeB64(req.RkSalt, 16)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "rkSalt 须为 16 字节")
		return
	}
	rkAuthNew, err := decodeB64(req.RkAuthNew, 32)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "rkAuthNew 须为 32 字节")
		return
	}
	if !validCipher(req.WrappedVK) || !validCipher(req.WrappedVKRk) {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "wrappedVK/wrappedVKRk 不是合法密文")
		return
	}

	ip := clientIP(r)
	err = h.deps.Auth.CheckRecovery(ip, rkAuth)
	switch {
	case err == nil:
	case errors.Is(err, auth.ErrAuthFailed):
		_, _ = h.deps.Store.AddUnlock(store.UnlockLog{
			DeviceID: deviceID, At: h.deps.Now().UnixMilli(), IP: ip, Result: "fail",
		})
		writeError(w, http.StatusUnauthorized, "AUTH_FAILED", "认证失败")
		return
	case errors.Is(err, auth.ErrLocked):
		h.writeLocked(w, err)
		return
	case errors.Is(err, auth.ErrRateLimited):
		writeError(w, http.StatusTooManyRequests, "RATE_LIMITED", "登录尝试过于频繁")
		return
	case errors.Is(err, auth.ErrNotInited):
		writeError(w, http.StatusNotFound, "NOT_INITED", "尚未初始化")
		return
	default:
		writeError(w, http.StatusInternalServerError, "INTERNAL", "恢复校验失败")
		return
	}

	serverSalt, err := randomBytes(16)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "生成服务端盐失败")
		return
	}
	nv := &store.Vault{
		KdfSalt:      kdfSalt,
		KdfIter:      v.KdfIter,
		ServerSalt:   serverSalt,
		AuthHash:     auth.HashCredential(serverSalt, authKey),
		WrappedVK:    req.WrappedVK,
		RkSalt:       rkSalt,
		RkAuthHash:   auth.HashCredential(serverSalt, rkAuthNew),
		WrappedVKRk:  req.WrappedVKRk,
		VaultVersion: v.VaultVersion + 1,
		CreatedAt:    v.CreatedAt,
	}
	d := store.Device{
		ID:     deviceID,
		Name:   normalizeDeviceName(req.DeviceName),
		Kind:   deviceKind(r.UserAgent()),
		LastIP: ip,
	}
	token, expiresAt, err := h.deps.Auth.Recover(nv, d, ip)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "恢复失败")
		return
	}
	writeJSON(w, http.StatusOK, tokenResponse{Token: token, ExpiresAt: expiresAt})
}

// ---------- 令牌接口 ----------

func (h *handler) refresh(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	if _, ok := h.authenticate(w, r); !ok {
		return
	}
	token, expiresAt, err := h.deps.Auth.RefreshWithTTL(bearerToken(r), h.tokenTTLFor(r))
	if errors.Is(err, auth.ErrUnauthorized) {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未授权")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "续签失败")
		return
	}
	writeJSON(w, http.StatusOK, tokenResponse{Token: token, ExpiresAt: expiresAt})
}

func (h *handler) logout(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	if _, ok := h.authenticate(w, r); !ok {
		return
	}
	if err := h.deps.Auth.Revoke(bearerToken(r)); err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "吊销令牌失败")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *handler) revokeAll(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	if _, ok := h.authenticate(w, r); !ok {
		return
	}
	n, err := h.deps.Store.DeleteAllSessions()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "吊销令牌失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"revoked": n})
}

// ---------- 设备与解锁记录 ----------

func (h *handler) devices(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if _, ok := h.authenticate(w, r); !ok {
		return
	}
	list, err := h.deps.Store.ListDevices()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取设备列表失败")
		return
	}
	out := make([]deviceResponse, 0, len(list))
	for _, d := range list {
		item, err := h.deviceResponse(d)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL", "读取设备状态失败")
			return
		}
		out = append(out, item)
	}
	writeJSON(w, http.StatusOK, out)
}

func (h *handler) deviceItem(w http.ResponseWriter, r *http.Request, id string) {
	switch r.Method {
	case http.MethodPatch:
		if _, ok := h.authenticate(w, r); !ok {
			return
		}
		var req renameRequest
		if !h.decodeJSON(w, r, &req) {
			return
		}
		err := h.deps.Store.RenameDevice(id, req.Name)
		if errors.Is(err, store.ErrInvalid) {
			writeError(w, http.StatusBadRequest, "BAD_NAME", "设备名须为 1–30 个字符")
			return
		}
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "设备不存在")
			return
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL", "修改设备名失败")
			return
		}
		d, err := h.deps.Store.GetDevice(id)
		if err != nil {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "设备不存在")
			return
		}
		item, err := h.deviceResponse(*d)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL", "读取设备状态失败")
			return
		}
		writeJSON(w, http.StatusOK, item)
	case http.MethodDelete:
		if _, ok := h.authenticate(w, r); !ok {
			return
		}
		err := h.deps.Store.DeleteDevice(id)
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "NOT_FOUND", "设备不存在")
			return
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL", "删除设备失败")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 PATCH/DELETE")
	}
}

func (h *handler) deviceUnlocks(w http.ResponseWriter, r *http.Request, id string) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if _, ok := h.authenticate(w, r); !ok {
		return
	}
	if _, err := h.deps.Store.GetDevice(id); errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "设备不存在")
		return
	} else if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取设备失败")
		return
	}
	list, err := h.deps.Store.ListUnlocks(id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取解锁记录失败")
		return
	}
	out := make([]unlockResponse, 0, len(list))
	for _, u := range list {
		out = append(out, unlockResponse{ID: u.ID, At: u.At, IP: u.IP, Result: u.Result})
	}
	writeJSON(w, http.StatusOK, out)
}

func (h *handler) unlockItem(w http.ResponseWriter, r *http.Request, rawID string) {
	if r.Method != http.MethodDelete {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 DELETE")
		return
	}
	if _, ok := h.authenticate(w, r); !ok {
		return
	}
	id, err := strconv.ParseInt(rawID, 10, 64)
	if err != nil {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "解锁记录不存在")
		return
	}
	err = h.deps.Store.DeleteUnlock(id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "解锁记录不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "删除解锁记录失败")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *handler) unlocksOffline(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	deviceID, ok := h.authenticate(w, r)
	if !ok {
		return
	}
	var req offlineRequest
	if !h.decodeJSON(w, r, &req) {
		return
	}
	if req.Items == nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "items 不能为空")
		return
	}
	if len(req.Items) > 100 {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "单次最多补传 100 条")
		return
	}
	now := h.deps.Now().UnixMilli()
	limit := now + 5*60*1000
	for _, it := range req.Items {
		if it.At > limit {
			writeError(w, http.StatusBadRequest, "BAD_REQUEST", "解锁时间不得晚于当前时间 5 分钟")
			return
		}
	}
	added := 0
	for _, it := range req.Items {
		if _, err := h.deps.Store.AddUnlock(store.UnlockLog{
			DeviceID: deviceID, At: it.At, IP: "—", Result: "offline",
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL", "写入离线解锁记录失败")
			return
		}
		added++
	}
	writeJSON(w, http.StatusOK, map[string]any{"added": added})
}

// ---------- 通用辅助 ----------

func (h *handler) vault() (*store.Vault, error) {
	if h.deps.Store == nil {
		return nil, errors.New("store 未注入")
	}
	return h.deps.Store.GetVault()
}

// deviceResponse 组装设备对象（含 loggedIn 与 failCount）。
func (h *handler) deviceResponse(d store.Device) (deviceResponse, error) {
	loggedIn, err := h.deps.Store.DeviceHasActiveSession(d.ID, h.deps.Now().UnixMilli())
	if err != nil {
		return deviceResponse{}, err
	}
	fails, err := h.deps.Store.CountUnlocks(d.ID, "fail")
	if err != nil {
		return deviceResponse{}, err
	}
	return deviceResponse{
		ID: d.ID, Name: d.Name, Kind: d.Kind,
		FirstAt: d.FirstAt, LastAt: d.LastAt, LastIP: d.LastIP,
		LoggedIn: loggedIn, FailCount: fails,
	}, nil
}

// requireDevice 读取并校验 X-KD-Device，失败时写 400 BAD_DEVICE。
func (h *handler) requireDevice(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := strings.TrimSpace(r.Header.Get("X-KD-Device"))
	if !deviceIDPattern.MatchString(id) {
		writeError(w, http.StatusBadRequest, "BAD_DEVICE", "X-KD-Device 缺失或格式非法")
		return "", false
	}
	return id, true
}

// authenticate 校验 Bearer 令牌；设备头存在时校验格式并与令牌设备一致。
func (h *handler) authenticate(w http.ResponseWriter, r *http.Request) (string, bool) {
	token := bearerToken(r)
	if token == "" || h.deps.Auth == nil {
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未授权")
		return "", false
	}
	deviceID, err := h.deps.Auth.Verify(token, clientIP(r))
	if err != nil {
		// 令牌无效与设备/令牌不存在一律返回同样的 401。
		writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未授权")
		return "", false
	}
	if hdr := strings.TrimSpace(r.Header.Get("X-KD-Device")); hdr != "" {
		if !deviceIDPattern.MatchString(hdr) {
			writeError(w, http.StatusBadRequest, "BAD_DEVICE", "X-KD-Device 缺失或格式非法")
			return "", false
		}
		if hdr != deviceID {
			writeError(w, http.StatusUnauthorized, "UNAUTHORIZED", "未授权")
			return "", false
		}
	}
	return deviceID, true
}

func (h *handler) writeLocked(w http.ResponseWriter, err error) {
	var le *auth.LockedError
	retry := time.Minute
	if errors.As(err, &le) && le.RetryAfter > 0 {
		retry = le.RetryAfter
	}
	secs := int(math.Ceil(retry.Seconds()))
	if secs < 1 {
		secs = 1
	}
	w.Header().Set("Retry-After", strconv.Itoa(secs))
	writeJSON(w, http.StatusTooManyRequests, map[string]any{
		"error": map[string]any{
			"code":       "LOCKED",
			"message":    "登录尝试过多，请稍后再试",
			"retryAfter": secs,
		},
		"retryAfter": secs,
	})
}

// decodeJSON 限制请求体为 1 MB 并解析 JSON；失败时已写响应。
func (h *handler) decodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	return h.decodeJSONLimit(w, r, dst, maxBody)
}

// decodeJSONLimit 限制请求体为 limit 字节并解析 JSON；失败时已写响应。
func (h *handler) decodeJSONLimit(w http.ResponseWriter, r *http.Request, dst any, limit int64) bool {
	sizeText := fmt.Sprintf("%d MB", limit/(1<<20))
	if limit < 1<<20 {
		sizeText = fmt.Sprintf("%d KB", limit/(1<<10))
	}
	if r.ContentLength > limit {
		writeError(w, http.StatusRequestEntityTooLarge, "TOO_LARGE", "请求体超过 "+sizeText)
		return false
	}
	if ct := r.Header.Get("Content-Type"); ct != "" {
		mt, _, err := mime.ParseMediaType(ct)
		if err != nil || !strings.EqualFold(mt, "application/json") {
			writeError(w, http.StatusBadRequest, "BAD_REQUEST", "Content-Type 须为 application/json")
			return false
		}
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			writeError(w, http.StatusRequestEntityTooLarge, "TOO_LARGE", "请求体超过 "+sizeText)
			return false
		}
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "请求体不是合法 JSON 或缺少必填字段")
		return false
	}
	return true
}

// bearerToken 提取 Authorization: Bearer <token> 中的令牌。
func bearerToken(r *http.Request) string {
	const prefix = "Bearer "
	h := r.Header.Get("Authorization")
	if len(h) > len(prefix) && strings.EqualFold(h[:len(prefix)], prefix) {
		return strings.TrimSpace(h[len(prefix):])
	}
	return ""
}

// clientIP 取 RemoteAddr 的主机部分（不信任 X-Forwarded-For）。
func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// shortDevice 返回设备 ID 的前 4 位，供日志使用。
func shortDevice(id string) string {
	if len(id) <= 4 {
		return id
	}
	return id[:4] + "…"
}

// decodeB64 解码标准 Base64 并校验长度恰为 n 字节。
func decodeB64(s string, n int) ([]byte, error) {
	if s == "" {
		return nil, errors.New("空字符串")
	}
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, err
	}
	if len(b) != n {
		return nil, errors.New("长度不符")
	}
	return b, nil
}

// validCipher 校验密文 JSON：v=1、iv 为 12 字节 Base64、ct 为非空 Base64。
func validCipher(s string) bool {
	var c struct {
		V  int    `json:"v"`
		IV string `json:"iv"`
		CT string `json:"ct"`
	}
	if err := json.Unmarshal([]byte(s), &c); err != nil {
		return false
	}
	if c.V != 1 || c.IV == "" || c.CT == "" {
		return false
	}
	iv, err := base64.StdEncoding.DecodeString(c.IV)
	if err != nil || len(iv) != 12 {
		return false
	}
	ct, err := base64.StdEncoding.DecodeString(c.CT)
	if err != nil || len(ct) == 0 {
		return false
	}
	return true
}

// normalizeDeviceName 去首尾空白，为空时使用默认名称。
func normalizeDeviceName(name string) string {
	name = strings.TrimSpace(name)
	if name == "" {
		return "未命名设备"
	}
	return name
}

// deviceKind 按 User-Agent 粗判设备类型（仅新设备时写入）。
func deviceKind(ua string) string {
	switch {
	case strings.Contains(ua, "Edg/"):
		return "Edge"
	case strings.Contains(ua, "Firefox/"):
		return "Firefox"
	case strings.Contains(ua, "Chrome/"):
		return "Chrome"
	default:
		return "Other"
	}
}

// randomBytes 生成 n 个密码学随机字节。
func randomBytes(n int) ([]byte, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return nil, err
	}
	return b, nil
}
