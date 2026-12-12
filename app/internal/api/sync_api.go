package api

import (
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"keydock/internal/auth"
	"keydock/internal/store"
	kdsync "keydock/internal/sync"
)

const (
	// maxPushBody 为 POST /sync/push 单独的请求体上限（20 MB）。
	maxPushBody = 20 << 20
	// maxPushPerKind 为单类推送条数上限。
	maxPushPerKind = 1000
	// maxCipherBytes 为单条密文 JSON 的字节上限（64 KB）。
	maxCipherBytes = 64 * 1024
	// syncPageLimit 为 GET /sync 单次返回的三类记录合计上限。
	syncPageLimit = 5000
	// clockSkewLimit 为客户端 updatedAt 允许领先服务端的时间。
	clockSkewLimit = 5 * 60 * 1000
	// rekeyTTL 为 rekeyId 的有效期。
	rekeyTTL = 10 * 60 * 1000
)

// pushIDPattern 为推送数据 id 的格式约束（8–64 位）。
var pushIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)

// ---------- 同步数据结构 ----------

type syncItemOut struct {
	ID        string `json:"id"`
	Cipher    string `json:"cipher"`
	Rev       int64  `json:"rev"`
	UpdatedAt int64  `json:"updatedAt"`
	ServerAt  int64  `json:"serverAt"`
	Deleted   bool   `json:"deleted"`
	DeletedAt int64  `json:"deletedAt"`
}

type syncGroupOut struct {
	ID        string `json:"id"`
	Cipher    string `json:"cipher"`
	Sort      int64  `json:"sort"`
	UpdatedAt int64  `json:"updatedAt"`
	ServerAt  int64  `json:"serverAt"`
	Deleted   bool   `json:"deleted"`
}

type syncNeverSaveOut struct {
	ID       string `json:"id"`
	Cipher   string `json:"cipher"`
	ServerAt int64  `json:"serverAt"`
	Deleted  bool   `json:"deleted"`
}

func itemOut(it store.Item) syncItemOut {
	return syncItemOut{
		ID: it.ID, Cipher: it.Cipher, Rev: it.Rev, UpdatedAt: it.UpdatedAt,
		ServerAt: it.ServerAt, Deleted: it.Deleted, DeletedAt: it.DeletedAt,
	}
}

func groupOut(g store.Group) syncGroupOut {
	return syncGroupOut{
		ID: g.ID, Cipher: g.Cipher, Sort: g.Sort, UpdatedAt: g.UpdatedAt,
		ServerAt: g.ServerAt, Deleted: g.Deleted,
	}
}

func neverSaveOut(n store.NeverSave) syncNeverSaveOut {
	return syncNeverSaveOut{ID: n.ID, Cipher: n.Cipher, ServerAt: n.ServerAt, Deleted: n.Deleted}
}

// ---------- GET /sync ----------

type syncChange struct {
	at    int64
	kind  int
	id    string
	item  *store.Item
	group *store.Group
	never *store.NeverSave
}

func (h *handler) syncPull(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	if h.deps.Store == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务未就绪")
		return
	}

	since := int64(0)
	if vals, ok := r.URL.Query()["since"]; ok {
		raw := ""
		if len(vals) > 0 {
			raw = vals[0]
		}
		n, err := strconv.ParseInt(strings.TrimSpace(raw), 10, 64)
		if err != nil || n < 0 {
			writeError(w, http.StatusBadRequest, "BAD_REQUEST", "since 必须为非负整数")
			return
		}
		since = n
	}

	items, err := h.deps.Store.ItemsSince(since)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取条目变化失败")
		return
	}
	groups, err := h.deps.Store.GroupsSince(since)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取分组变化失败")
		return
	}
	never, err := h.deps.Store.NeverSaveSince(since)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取永不保存变化失败")
		return
	}

	changes := make([]syncChange, 0, len(items)+len(groups)+len(never))
	for i := range items {
		changes = append(changes, syncChange{at: items[i].ServerAt, kind: 0, id: items[i].ID, item: &items[i]})
	}
	for i := range groups {
		changes = append(changes, syncChange{at: groups[i].ServerAt, kind: 1, id: groups[i].ID, group: &groups[i]})
	}
	for i := range never {
		changes = append(changes, syncChange{at: never[i].ServerAt, kind: 2, id: never[i].ID, never: &never[i]})
	}
	sort.Slice(changes, func(i, j int) bool {
		if changes[i].at != changes[j].at {
			return changes[i].at < changes[j].at
		}
		if changes[i].kind != changes[j].kind {
			return changes[i].kind < changes[j].kind
		}
		return changes[i].id < changes[j].id
	})

	more := len(changes) > syncPageLimit
	if more {
		changes = changes[:syncPageLimit]
	}

	itemOuts := make([]syncItemOut, 0, len(items))
	groupOuts := make([]syncGroupOut, 0, len(groups))
	neverOuts := make([]syncNeverSaveOut, 0, len(never))
	for _, c := range changes {
		switch c.kind {
		case 0:
			itemOuts = append(itemOuts, itemOut(*c.item))
		case 1:
			groupOuts = append(groupOuts, groupOut(*c.group))
		case 2:
			neverOuts = append(neverOuts, neverSaveOut(*c.never))
		}
	}

	cursor := since
	if len(changes) > 0 {
		cursor = changes[len(changes)-1].at
	}

	body := map[string]any{
		"cursor":     cursor,
		"serverTime": h.deps.Now().UnixMilli(),
		"items":      itemOuts,
		"groups":     groupOuts,
		"neverSave":  neverOuts,
	}
	if more {
		body["more"] = true
	}
	writeJSON(w, http.StatusOK, body)
}

// ---------- POST /sync/push ----------

type pushItemInput struct {
	ID        string `json:"id"`
	Cipher    string `json:"cipher"`
	Rev       int64  `json:"rev"`
	UpdatedAt int64  `json:"updatedAt"`
	Deleted   bool   `json:"deleted"`
}

type pushGroupInput struct {
	ID        string `json:"id"`
	Cipher    string `json:"cipher"`
	Sort      int64  `json:"sort"`
	UpdatedAt int64  `json:"updatedAt"`
	Deleted   bool   `json:"deleted"`
}

type pushNeverSaveInput struct {
	ID      string `json:"id"`
	Cipher  string `json:"cipher"`
	Deleted bool   `json:"deleted"`
}

type pushRequest struct {
	Items     []pushItemInput      `json:"items"`
	Groups    []pushGroupInput     `json:"groups"`
	NeverSave []pushNeverSaveInput `json:"neverSave"`
}

type pushResult struct {
	Kind     string `json:"kind"`
	ID       string `json:"id"`
	Status   string `json:"status"`
	ServerAt int64  `json:"serverAt"`
	Current  any    `json:"current,omitempty"`
	Code     string `json:"code,omitempty"`
}

func (h *handler) syncPush(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	if h.rekeyActive() {
		writeError(w, http.StatusLocked, "REKEY_IN_PROGRESS", "修改主密码进行中，暂不能推送")
		return
	}
	if h.deps.Store == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务未就绪")
		return
	}

	var req pushRequest
	if !h.decodeJSONLimit(w, r, &req, maxPushBody) {
		return
	}
	if len(req.Items) > maxPushPerKind || len(req.Groups) > maxPushPerKind || len(req.NeverSave) > maxPushPerKind {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "每类最多 1000 条")
		return
	}

	now := h.deps.Now().UnixMilli()
	results := make([]pushResult, 0, len(req.Items)+len(req.Groups)+len(req.NeverSave))

	err := h.deps.Store.Update(func(tx *store.Tx) error {
		for _, in := range req.Items {
			res := pushResult{Kind: "item", ID: in.ID}
			if code := validatePushItem(in, now); code != "" {
				res.Status = string(kdsync.StatusRejected)
				res.Code = code
				results = append(results, res)
				continue
			}

			current, err := tx.GetItem(in.ID)
			if errors.Is(err, store.ErrNotFound) {
				current = nil
			} else if err != nil {
				return err
			}

			status, reason := kdsync.Decide(current, kdsync.Incoming{
				ID: in.ID, Cipher: in.Cipher, Rev: in.Rev, UpdatedAt: in.UpdatedAt, Deleted: in.Deleted,
			})
			switch status {
			case kdsync.StatusAccepted:
				if current == nil && reason == "" {
					// 新插入不写历史；reason 仅用于通过存储层参数校验。
					reason = "edit"
				}
				item := store.Item{
					ID: in.ID, Cipher: in.Cipher, Rev: in.Rev, UpdatedAt: in.UpdatedAt, Deleted: in.Deleted,
				}
				if in.Deleted {
					item.DeletedAt = now
				}
				serverAt, err := tx.PutItemWithHistory(item, current, reason)
				if err != nil {
					return err
				}
				res.Status = string(status)
				res.ServerAt = serverAt
			case kdsync.StatusSuperseded:
				if reason != "" {
					// 用单调递增的 server_at 作为 replaced_at，保证「较旧来稿」写入的历史
					// 仍排在已有历史之前，避免同一毫秒内多次推送导致顺序错乱。
					replacedAt, err := tx.NextServerAt()
					if err != nil {
						return err
					}
					if err := tx.AddHistory(store.HistoryEntry{
						ItemID: in.ID, Cipher: in.Cipher, Rev: in.Rev, UpdatedAt: in.UpdatedAt,
						ReplacedAt: replacedAt, Reason: reason,
					}); err != nil {
						return err
					}
				}
				res.Status = string(status)
				res.ServerAt = current.ServerAt
				res.Current = itemOut(*current)
			default:
				res.Status = string(status)
				res.ServerAt = current.ServerAt
			}
			results = append(results, res)
		}

		for _, in := range req.Groups {
			res := pushResult{Kind: "group", ID: in.ID}
			if code := validatePushGroup(in, now); code != "" {
				res.Status = string(kdsync.StatusRejected)
				res.Code = code
				results = append(results, res)
				continue
			}
			current, err := tx.GetGroup(in.ID)
			if errors.Is(err, store.ErrNotFound) {
				current = nil
			} else if err != nil {
				return err
			}

			switch {
			case current == nil || in.UpdatedAt > current.UpdatedAt:
				serverAt, err := tx.PutGroup(store.Group{
					ID: in.ID, Cipher: in.Cipher, Sort: in.Sort, UpdatedAt: in.UpdatedAt, Deleted: in.Deleted,
				})
				if err != nil {
					return err
				}
				res.Status = string(kdsync.StatusAccepted)
				res.ServerAt = serverAt
			case in.Cipher == current.Cipher && in.Sort == current.Sort &&
				in.Deleted == current.Deleted && in.UpdatedAt == current.UpdatedAt:
				res.Status = string(kdsync.StatusUnchanged)
				res.ServerAt = current.ServerAt
			default:
				res.Status = string(kdsync.StatusSuperseded)
				res.ServerAt = current.ServerAt
				res.Current = groupOut(*current)
			}
			results = append(results, res)
		}

		for _, in := range req.NeverSave {
			res := pushResult{Kind: "neverSave", ID: in.ID}
			if code := validatePushNeverSave(in); code != "" {
				res.Status = string(kdsync.StatusRejected)
				res.Code = code
				results = append(results, res)
				continue
			}
			current, err := tx.GetNeverSave(in.ID)
			if errors.Is(err, store.ErrNotFound) {
				current = nil
			} else if err != nil {
				return err
			}
			if current != nil && in.Cipher == current.Cipher && in.Deleted == current.Deleted {
				res.Status = string(kdsync.StatusUnchanged)
				res.ServerAt = current.ServerAt
			} else {
				serverAt, err := tx.PutNeverSave(store.NeverSave{
					ID: in.ID, Cipher: in.Cipher, Deleted: in.Deleted,
				})
				if err != nil {
					return err
				}
				res.Status = string(kdsync.StatusAccepted)
				res.ServerAt = serverAt
			}
			results = append(results, res)
		}
		return nil
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "同步写入失败")
		return
	}

	cursor := int64(0)
	for _, res := range results {
		if res.ServerAt > cursor {
			cursor = res.ServerAt
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"cursor": cursor, "results": results})
}

func validatePushItem(in pushItemInput, now int64) string {
	if !pushIDPattern.MatchString(in.ID) {
		return "BAD_ID"
	}
	if in.UpdatedAt > now+clockSkewLimit {
		return "CLOCK_SKEW"
	}
	if !validPushCipher(in.Cipher, in.Deleted) {
		return "BAD_CIPHER"
	}
	return ""
}

func validatePushGroup(in pushGroupInput, now int64) string {
	if !pushIDPattern.MatchString(in.ID) {
		return "BAD_ID"
	}
	if in.UpdatedAt > now+clockSkewLimit {
		return "CLOCK_SKEW"
	}
	if !validPushCipher(in.Cipher, in.Deleted) {
		return "BAD_CIPHER"
	}
	return ""
}

func validatePushNeverSave(in pushNeverSaveInput) string {
	if !pushIDPattern.MatchString(in.ID) {
		return "BAD_ID"
	}
	if !validPushCipher(in.Cipher, in.Deleted) {
		return "BAD_CIPHER"
	}
	return ""
}

// validPushCipher 校验推送密文：删除时允许空串，其余须为合法密文且不超过 64 KB。
func validPushCipher(s string, deleted bool) bool {
	if s == "" {
		return deleted
	}
	if len([]byte(s)) > maxCipherBytes {
		return false
	}
	return validCipher(s)
}

// ---------- 历史版本 ----------

type historyOut struct {
	ID         int64  `json:"id"`
	ItemID     string `json:"itemId"`
	Cipher     string `json:"cipher"`
	Rev        int64  `json:"rev"`
	UpdatedAt  int64  `json:"updatedAt"`
	ReplacedAt int64  `json:"replacedAt"`
	Reason     string `json:"reason"`
}

func (h *handler) itemHistory(w http.ResponseWriter, r *http.Request, id string) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	if h.deps.Store == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务未就绪")
		return
	}
	if _, err := h.deps.Store.GetItem(id); errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrInvalid) {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "条目不存在")
		return
	} else if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取条目失败")
		return
	}
	list, err := h.deps.Store.ListHistory(id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取历史失败")
		return
	}
	out := make([]historyOut, 0, len(list))
	for _, he := range list {
		out = append(out, historyOut{
			ID: he.ID, ItemID: he.ItemID, Cipher: he.Cipher, Rev: he.Rev,
			UpdatedAt: he.UpdatedAt, ReplacedAt: he.ReplacedAt, Reason: he.Reason,
		})
	}
	writeJSON(w, http.StatusOK, out)
}

type restoreRequest struct {
	HistoryID int64  `json:"historyId"`
	Cipher    string `json:"cipher"`
	Rev       int64  `json:"rev"`
	UpdatedAt int64  `json:"updatedAt"`
}

func (h *handler) itemRestore(w http.ResponseWriter, r *http.Request, id string) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	if h.rekeyActive() {
		writeError(w, http.StatusLocked, "REKEY_IN_PROGRESS", "修改主密码进行中，暂不能恢复历史版本")
		return
	}
	if h.deps.Store == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务未就绪")
		return
	}

	var req restoreRequest
	if !h.decodeJSON(w, r, &req) {
		return
	}
	if len([]byte(req.Cipher)) > maxCipherBytes || !validCipher(req.Cipher) {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "cipher 不是合法密文")
		return
	}

	current, err := h.deps.Store.GetItem(id)
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrInvalid) {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "条目不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取条目失败")
		return
	}

	list, err := h.deps.Store.ListHistory(id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取历史失败")
		return
	}
	found := false
	for _, he := range list {
		if he.ID == req.HistoryID {
			found = true
			break
		}
	}
	if !found {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "历史版本不存在")
		return
	}
	if req.Rev != current.Rev+1 {
		writeError(w, http.StatusConflict, "CONFLICT", "rev 必须等于当前版本 rev+1")
		return
	}

	serverAt, err := h.deps.Store.PutItemWithHistory(store.Item{
		ID: id, Cipher: req.Cipher, Rev: req.Rev, UpdatedAt: req.UpdatedAt,
		Deleted: false, DeletedAt: 0,
	}, current, "restore")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "恢复历史版本失败")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"serverAt": serverAt})
}

// ---------- 修改主密码 ----------

type rekeyState struct {
	id           string
	expiresAt    int64
	vaultVersion int
	backupFile   string
	items        map[string]bool
	history      map[int64]bool
	groups       map[string]bool
	neverSave    map[string]bool
}

type rekeyBeginRequest struct {
	AuthKey string `json:"authKey"`
}

type rekeyVaultInput struct {
	KdfSalt     string `json:"kdfSalt"`
	KdfIter     int    `json:"kdfIter"`
	AuthKey     string `json:"authKey"`
	WrappedVK   string `json:"wrappedVK"`
	RkSalt      string `json:"rkSalt"`
	RkAuth      string `json:"rkAuth"`
	WrappedVKRk string `json:"wrappedVKRk"`
}

type rekeyCipherInput struct {
	ID     string `json:"id"`
	Cipher string `json:"cipher"`
}

type rekeyHistoryInput struct {
	ID     int64  `json:"id"`
	Cipher string `json:"cipher"`
}

type rekeyCommitRequest struct {
	RekeyID      string              `json:"rekeyId"`
	VaultVersion int                 `json:"vaultVersion"`
	Vault        rekeyVaultInput     `json:"vault"`
	Items        []rekeyCipherInput  `json:"items"`
	History      []rekeyHistoryInput `json:"history"`
	Groups       []rekeyCipherInput  `json:"groups"`
	NeverSave    []rekeyCipherInput  `json:"neverSave"`
}

// currentRekey 返回未过期的 rekey 状态；过期时清理。
func (h *handler) currentRekey() *rekeyState {
	h.rekeyMu.Lock()
	defer h.rekeyMu.Unlock()
	if h.rekey == nil {
		return nil
	}
	if h.deps.Now().UnixMilli() >= h.rekey.expiresAt {
		h.rekey = nil
		return nil
	}
	return h.rekey
}

// rekeyActive 报告是否处于未过期的 rekey 流程中。
func (h *handler) rekeyActive() bool {
	return h.currentRekey() != nil
}

func (h *handler) rekeyBegin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	if h.deps.Store == nil || h.deps.Auth == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务未就绪")
		return
	}

	var req rekeyBeginRequest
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
		writeError(w, http.StatusInternalServerError, "INTERNAL", "校验失败")
		return
	}

	v, err := h.deps.Store.GetVault()
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "NOT_INITED", "尚未初始化")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取 vault 失败")
		return
	}

	// 先做数据库快照：pre_change 备份。
	now := h.deps.Now()
	dir := h.backupDir()
	backupPath, backupName, err := uniqueBackupPath(dir, now)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "生成备份文件名失败")
		return
	}
	if err := h.deps.Store.BackupTo(backupPath); err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "生成 pre_change 备份失败")
		return
	}
	fi, err := os.Stat(backupPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取备份文件失败")
		return
	}
	if err := h.deps.Store.AddBackup(backupName, "pre_change", fi.Size(), now.UnixMilli()); err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "写入备份记录失败")
		return
	}

	items, err := h.deps.Store.ListItems()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取条目失败")
		return
	}
	history, err := h.deps.Store.ListAllHistory()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取历史失败")
		return
	}
	groups, err := h.deps.Store.ListGroups()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取分组失败")
		return
	}
	never, err := h.deps.Store.ListNeverSave()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取永不保存记录失败")
		return
	}

	rekeyID, err := randomRekeyID()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "生成 rekeyId 失败")
		return
	}
	st := &rekeyState{
		id:           rekeyID,
		expiresAt:    now.UnixMilli() + rekeyTTL,
		vaultVersion: v.VaultVersion,
		backupFile:   backupName,
		items:        make(map[string]bool, len(items)),
		history:      make(map[int64]bool, len(history)),
		groups:       make(map[string]bool, len(groups)),
		neverSave:    make(map[string]bool, len(never)),
	}
	itemOuts := make([]syncItemOut, 0, len(items))
	for _, it := range items {
		st.items[it.ID] = true
		itemOuts = append(itemOuts, itemOut(it))
	}
	historyOuts := make([]historyOut, 0, len(history))
	for _, he := range history {
		st.history[he.ID] = true
		historyOuts = append(historyOuts, historyOut{
			ID: he.ID, ItemID: he.ItemID, Cipher: he.Cipher, Rev: he.Rev,
			UpdatedAt: he.UpdatedAt, ReplacedAt: he.ReplacedAt, Reason: he.Reason,
		})
	}
	groupOuts := make([]syncGroupOut, 0, len(groups))
	for _, g := range groups {
		st.groups[g.ID] = true
		groupOuts = append(groupOuts, groupOut(g))
	}
	neverOuts := make([]syncNeverSaveOut, 0, len(never))
	for _, n := range never {
		st.neverSave[n.ID] = true
		neverOuts = append(neverOuts, neverSaveOut(n))
	}

	// 同一时刻只允许一个未过期的 rekeyId；新 begin 使旧的立即失效。
	h.rekeyMu.Lock()
	h.rekey = st
	h.rekeyMu.Unlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"rekeyId":      rekeyID,
		"expiresAt":    st.expiresAt,
		"backup":       backupName,
		"vaultVersion": v.VaultVersion,
		"items":        itemOuts,
		"history":      historyOuts,
		"groups":       groupOuts,
		"neverSave":    neverOuts,
	})
}

func (h *handler) rekeyCommit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	deviceID, ok := h.authenticateWithDevice(w, r)
	if !ok {
		return
	}
	if h.deps.Store == nil || h.deps.Auth == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务未就绪")
		return
	}

	var req rekeyCommitRequest
	if !h.decodeJSON(w, r, &req) {
		return
	}

	st := h.currentRekey()
	if st == nil || req.RekeyID != st.id {
		writeError(w, http.StatusConflict, "REKEY_EXPIRED", "rekeyId 不存在或已过期")
		return
	}

	v, err := h.deps.Store.GetVault()
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "NOT_INITED", "尚未初始化")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取 vault 失败")
		return
	}
	if req.VaultVersion != v.VaultVersion {
		writeError(w, http.StatusConflict, "CONFLICT", "vaultVersion 与当前不符")
		return
	}

	kdfSalt, err := decodeB64(req.Vault.KdfSalt, 16)
	if err != nil || req.Vault.KdfIter < 100000 {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "kdfSalt 须为 16 字节且 kdfIter 不小于 100000")
		return
	}
	authKey, err := decodeB64(req.Vault.AuthKey, 32)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "authKey 须为 32 字节")
		return
	}
	rkSalt, err := decodeB64(req.Vault.RkSalt, 16)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "rkSalt 须为 16 字节")
		return
	}
	rkAuth, err := decodeB64(req.Vault.RkAuth, 32)
	if err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "rkAuth 须为 32 字节")
		return
	}
	if !validCipher(req.Vault.WrappedVK) || !validCipher(req.Vault.WrappedVKRk) {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "wrappedVK/wrappedVKRk 不是合法密文")
		return
	}
	if code := validateRekeyCiphers(req.Items, req.Groups, req.NeverSave); code != "" {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", code)
		return
	}
	for _, he := range req.History {
		if len([]byte(he.Cipher)) > maxCipherBytes || !validCipher(he.Cipher) {
			writeError(w, http.StatusBadRequest, "BAD_REQUEST", "历史密文不是合法密文")
			return
		}
	}

	// 四类 id 集合必须与 begin 时完全一致（不多不少，含重复）。
	if missing, extra := compareSets(st.items, req.Items); missing > 0 || extra > 0 {
		writeError(w, http.StatusBadRequest, "REKEY_INCOMPLETE",
			fmt.Sprintf("条目不完整：缺失 %d 条，多余 %d 条", missing, extra))
		return
	}
	if missing, extra := compareGroupSets(st.groups, req.Groups); missing > 0 || extra > 0 {
		writeError(w, http.StatusBadRequest, "REKEY_INCOMPLETE",
			fmt.Sprintf("分组不完整：缺失 %d 条，多余 %d 条", missing, extra))
		return
	}
	if missing, extra := compareGroupSets(st.neverSave, req.NeverSave); missing > 0 || extra > 0 {
		writeError(w, http.StatusBadRequest, "REKEY_INCOMPLETE",
			fmt.Sprintf("永不保存记录不完整：缺失 %d 条，多余 %d 条", missing, extra))
		return
	}
	if missing, extra := compareHistorySets(st.history, req.History); missing > 0 || extra > 0 {
		writeError(w, http.StatusBadRequest, "REKEY_INCOMPLETE",
			fmt.Sprintf("历史版本不完整：缺失 %d 条，多余 %d 条", missing, extra))
		return
	}

	serverSalt, err := randomBytes(16)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "生成服务端盐失败")
		return
	}
	newVault := &store.Vault{
		KdfSalt:      kdfSalt,
		KdfIter:      req.Vault.KdfIter,
		ServerSalt:   serverSalt,
		AuthHash:     auth.HashCredential(serverSalt, authKey),
		WrappedVK:    req.Vault.WrappedVK,
		RkSalt:       rkSalt,
		RkAuthHash:   auth.HashCredential(serverSalt, rkAuth),
		WrappedVKRk:  req.Vault.WrappedVKRk,
		VaultVersion: v.VaultVersion + 1,
		CreatedAt:    v.CreatedAt,
	}

	changes := store.RekeyChanges{
		BackupFile: st.backupFile,
		BackupAt:   h.deps.Now().UnixMilli(),
	}
	for _, it := range req.Items {
		changes.Items = append(changes.Items, store.RekeyItemChange{ID: it.ID, Cipher: it.Cipher})
	}
	for _, he := range req.History {
		changes.History = append(changes.History, store.RekeyHistoryChange{ID: he.ID, Cipher: he.Cipher})
	}
	for _, g := range req.Groups {
		changes.Groups = append(changes.Groups, store.RekeyGroupChange{ID: g.ID, Cipher: g.Cipher})
	}
	for _, n := range req.NeverSave {
		changes.NeverSave = append(changes.NeverSave, store.RekeyNeverSaveChange{ID: n.ID, Cipher: n.Cipher})
	}
	if backupPath := filepath.Join(h.backupDir(), st.backupFile); backupPath != "" {
		if fi, err := os.Stat(backupPath); err == nil {
			changes.BackupSize = fi.Size()
		}
	}

	token, expiresAt, err := h.deps.Auth.Rekey(newVault, changes, deviceID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "修改主密码失败")
		return
	}

	h.rekeyMu.Lock()
	if h.rekey != nil && h.rekey.id == st.id {
		h.rekey = nil
	}
	h.rekeyMu.Unlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"token":        token,
		"expiresAt":    expiresAt,
		"vaultVersion": newVault.VaultVersion,
	})
}

// validateRekeyCiphers 校验 commit 中 items/groups/neverSave 的密文格式与长度。
func validateRekeyCiphers(items, groups, never []rekeyCipherInput) string {
	// 已删除条目 / 分组 / 永不保存记录的密文允许为空串（客户端无需解密）。
	valid := func(s string) bool {
		return s == "" || (len([]byte(s)) <= maxCipherBytes && validCipher(s))
	}
	for _, x := range items {
		if !valid(x.Cipher) {
			return "条目密文不是合法密文"
		}
	}
	for _, x := range groups {
		if !valid(x.Cipher) {
			return "分组密文不是合法密文"
		}
	}
	for _, x := range never {
		if !valid(x.Cipher) {
			return "永不保存密文不是合法密文"
		}
	}
	return ""
}

// compareSets 比较字符串 id 集合；返回缺失与多余条数（重复计入多余）。
func compareSets(expected map[string]bool, got []rekeyCipherInput) (missing, extra int) {
	seen := make(map[string]bool, len(got))
	for _, x := range got {
		if !expected[x.ID] || seen[x.ID] {
			extra++
			continue
		}
		seen[x.ID] = true
	}
	for id := range expected {
		if !seen[id] {
			missing++
		}
	}
	return missing, extra
}

// compareGroupSets 比较字符串 id 集合（用于分组与永不保存）。
func compareGroupSets(expected map[string]bool, got []rekeyCipherInput) (missing, extra int) {
	return compareSets(expected, got)
}

// compareHistorySets 比较历史 id 集合；返回缺失与多余条数。
func compareHistorySets(expected map[int64]bool, got []rekeyHistoryInput) (missing, extra int) {
	seen := make(map[int64]bool, len(got))
	for _, x := range got {
		if !expected[x.ID] || seen[x.ID] {
			extra++
			continue
		}
		seen[x.ID] = true
	}
	for id := range expected {
		if !seen[id] {
			missing++
		}
	}
	return missing, extra
}

// backupDir 返回 pre_change 备份目录：<KD_ROOT>/backup；未注入 Root 时使用系统临时目录。
func (h *handler) backupDir() string {
	if strings.TrimSpace(h.deps.Root) != "" {
		return filepath.Join(h.deps.Root, "backup")
	}
	return filepath.Join(os.TempDir(), "keydock-backup")
}

// uniqueBackupPath 生成 keydock-pre_change-YYYYMMDD-HHMMSS.db，重名时追加 -1、-2……
func uniqueBackupPath(dir string, now time.Time) (path, name string, err error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", "", err
	}
	base := "keydock-pre_change-" + now.Format("20060102-150405")
	for i := 0; i < 1000; i++ {
		candidate := base + ".db"
		if i > 0 {
			candidate = fmt.Sprintf("%s-%d.db", base, i)
		}
		full := filepath.Join(dir, candidate)
		if _, statErr := os.Stat(full); os.IsNotExist(statErr) {
			return full, candidate, nil
		}
	}
	return "", "", errors.New("同名备份文件过多")
}

// randomRekeyID 生成 22 位 Base64URL 随机 rekeyId（16 字节）。
func randomRekeyID() (string, error) {
	b, err := randomBytes(16)
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// authenticateWithDevice 要求同时带合法的 X-KD-Device 与有效 Bearer 令牌。
func (h *handler) authenticateWithDevice(w http.ResponseWriter, r *http.Request) (string, bool) {
	if _, ok := h.requireDevice(w, r); !ok {
		return "", false
	}
	return h.authenticate(w, r)
}
