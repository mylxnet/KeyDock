package api

import (
	"net/http"
	"strconv"
	"strings"

	"keydock/internal/lan"
)

// lanEpochKey 为内网会话吊销代次在 settings 表中的键名。
const lanEpochKey = "lan_epoch"

// lanEpoch 读取当前内网会话代次；未设置或读取失败时按 0 处理。
func (h *handler) lanEpoch() int64 {
	if h.deps.Store == nil {
		return 0
	}
	v, ok, err := h.deps.Store.GetSetting(lanEpochKey)
	if err != nil || !ok {
		return 0
	}
	n, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
	if err != nil || n < 0 {
		return 0
	}
	return n
}

// lanEpochInfo 提供内网会话代次：内网版脚本启动时用它核对是否已被吊销。
// 只返回一个整数，不含任何密文或令牌信息。
func (h *handler) lanEpochInfo(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if !h.deps.Lan.Enabled {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "内网通道未启用")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": true,
		"epoch":   h.lanEpoch(),
	})
}

// lanRevoke 吊销内网会话：epoch +1，所有内网版脚本下次启动时发现不一致即丢弃本地会话。
func (h *handler) lanRevoke(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	if !h.deps.Lan.Enabled {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "内网通道未启用")
		return
	}
	if _, ok := h.authenticate(w, r); !ok {
		return
	}
	if h.deps.Store == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务未就绪")
		return
	}
	next := h.lanEpoch() + 1
	if err := h.deps.Store.SetSetting(lanEpochKey, strconv.FormatInt(next, 10)); err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "写入吊销代次失败")
		return
	}
	if h.deps.Logger != nil {
		h.deps.Logger.Infof("内网会话已吊销：epoch=%d", next)
	}
	writeJSON(w, http.StatusOK, map[string]any{"epoch": next})
}

// lanInfo 返回设置页需要的完整内网通道信息（需登录令牌）。
func (h *handler) lanInfo(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if _, ok := h.authenticate(w, r); !ok {
		return
	}
	body := h.lanStatus(r)
	body["downloadOnlyPrivate"] = h.deps.Lan.DownloadOnlyPrivate
	writeJSON(w, http.StatusOK, body)
}

// lanUserJS 输出内网版脚本（或元数据）。
// 只有私网来源能下载时，公网来源访问返回 403（DESIGN 17.5）。
func (h *handler) lanUserJS(w http.ResponseWriter, r *http.Request, metaOnly bool) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if !h.deps.Lan.Enabled {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "内网通道未启用")
		return
	}
	priv := lan.SourceIsPrivate(r)
	if h.deps.Lan.DownloadOnlyPrivate && !priv {
		writeError(w, http.StatusForbidden, "LAN_ONLY", "内网版脚本只能在局域网内下载")
		return
	}
	if h.deps.LanUserJS == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "脚本不可用")
		return
	}

	// 内网来源用当前访问地址；公网来源用启动时探测到的内网地址。
	base := h.deps.Lan.BaseURL
	if priv && r.Host != "" {
		base = "http://" + r.Host
	}
	if base == "" {
		writeError(w, http.StatusForbidden, "NO_LAN_URL", "无法确定内网访问地址，请用内网 IP 打开本页后再下载")
		return
	}

	data, err := h.deps.LanUserJS(base)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "生成脚本失败")
		return
	}
	if metaOnly {
		data, err = extractMeta(data)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
			return
		}
	}
	w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

// pureCrypto 提供纯 JS 加密后端：内网 HTTP 页面的后台没有 crypto.subtle，
// 用它与原生后端逐字节等价地完成解锁与解密（DESIGN 4.9）。
func (h *handler) pureCrypto(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if len(h.deps.PureJS) == 0 {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "资源不存在")
		return
	}
	w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(h.deps.PureJS)
	}
}
