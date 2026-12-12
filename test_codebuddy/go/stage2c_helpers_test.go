package blackbox

// 阶段 2c 黑盒测试公共辅助（S2c-T01 ～ S2c-T06）。
// 只依据 doc/tasks/stage2c_interfaces.md、stage2c.md 与 doc/PROJECT.md 第 4、5、6.1、6.4、14 节。
// 不导入 keydock/internal/sync，也不看 app/ 实现：全部经真实二进制 + 自签 HTTPS 调用。
// 复用阶段 2b 的 startKeydockInDir / s2bServer / s2bDefaultInit / s2bLogin 等辅助。

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"net/http"
	"testing"
)

// ---------- 服务与会话 ----------

type s2cServer struct{ *s2bServer }

func s2cNewServer(t *testing.T) *s2cServer {
	t.Helper()
	return &s2cServer{s2bStartServer(t)}
}

// s2cSession 表示一次登录得到的令牌与设备头；所有阶段 2c 接口都要同时携带两者。
type s2cSession struct {
	Token  string
	Device string
}

func (c s2cSession) headers() map[string]string {
	return map[string]string{
		"Authorization": "Bearer " + c.Token,
		"X-KD-Device":   c.Device,
	}
}

// api 以认证会话调用 /api/v1 下的接口。
func (s *s2cServer) api(t *testing.T, sess s2cSession, method, path string, payload any) s2bResp {
	t.Helper()
	return s.call(t, method, path, payload, sess.headers())
}

// s2cInit 初始化全新库并返回初始化请求体（含 authKey，供 rekey 用例使用）与令牌会话。
func s2cInit(t *testing.T, srv *s2cServer, device string, tag byte) (s2bInitBody, s2cSession) {
	t.Helper()
	body := s2bDefaultInit(tag)
	r := srv.call(t, http.MethodPost, "/api/v1/init", body, s2bDevice(device))
	if r.status != http.StatusCreated {
		t.Fatalf("init 状态码 = %d，期望 201，体: %s", r.status, r.body)
	}
	var tr s2bTokenResp
	s2bDecode(t, r, &tr)
	if tr.Token == "" {
		t.Fatalf("init 未返回令牌: %s", r.body)
	}
	return body, s2cSession{Token: tr.Token, Device: device}
}

// s2cLoginSession 用主密码登录并返回会话。
func s2cLoginSession(t *testing.T, srv *s2cServer, device string, authKey []byte) s2cSession {
	t.Helper()
	r := s2bLogin(t, srv.s2bServer, device, authKey, "阶段2c设备", s2bUAChrome)
	if r.status != http.StatusOK {
		t.Fatalf("login 状态码 = %d，期望 200，体: %s", r.status, r.body)
	}
	var tr s2bTokenResp
	s2bDecode(t, r, &tr)
	if tr.Token == "" {
		t.Fatalf("login 未返回令牌: %s", r.body)
	}
	return s2cSession{Token: tr.Token, Device: device}
}

// ---------- 密文构造 ----------

func s2cB64Zeros(n int) string {
	return base64.StdEncoding.EncodeToString(make([]byte, n))
}

// s2cCipherIV 构造合法密文 JSON：v=1、iv 为 ivLen 字节、ct 为 ctLen 字节（Base64）。
func s2cCipherIV(ivLen, ctLen int) string {
	return fmt.Sprintf(`{"v":1,"iv":%q,"ct":%q}`, s2cB64Zeros(ivLen), s2cB64Zeros(ctLen))
}

// s2cCipherTag 用不同的 ct 内容区分不同版本，便于断言历史里保存的是哪一版。
func s2cCipherTag(tag byte) string {
	iv := s2cB64Zeros(12)
	ct := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{tag}, 32))
	return fmt.Sprintf(`{"v":1,"iv":%q,"ct":%q}`, iv, ct)
}

func s2cCipher() string { return s2cCipherIV(12, 32) }

// ---------- 请求体与响应体 ----------

type s2cItem struct {
	ID        string `json:"id"`
	Cipher    string `json:"cipher"`
	Rev       int64  `json:"rev"`
	UpdatedAt int64  `json:"updatedAt"`
	Deleted   bool   `json:"deleted"`
}

type s2cGroup struct {
	ID        string `json:"id"`
	Cipher    string `json:"cipher"`
	Sort      int64  `json:"sort"`
	UpdatedAt int64  `json:"updatedAt"`
	Deleted   bool   `json:"deleted"`
}

type s2cNever struct {
	ID      string `json:"id"`
	Cipher  string `json:"cipher"`
	Deleted bool   `json:"deleted"`
}

type s2cPushBody struct {
	Items     []s2cItem  `json:"items"`
	Groups    []s2cGroup `json:"groups"`
	NeverSave []s2cNever `json:"neverSave"`
}

func s2cItemsOf(items ...s2cItem) s2cPushBody {
	return s2cPushBody{Items: items, Groups: []s2cGroup{}, NeverSave: []s2cNever{}}
}

type s2cPushResult struct {
	Kind     string   `json:"kind"`
	ID       string   `json:"id"`
	Status   string   `json:"status"`
	ServerAt int64    `json:"serverAt"`
	Current  *s2cItem `json:"current"`
	Code     string   `json:"code"`
}

type s2cPushResp struct {
	Cursor  int64           `json:"cursor"`
	Results []s2cPushResult `json:"results"`
}

type s2cSyncItem struct {
	ID        string `json:"id"`
	Cipher    string `json:"cipher"`
	Rev       int64  `json:"rev"`
	UpdatedAt int64  `json:"updatedAt"`
	ServerAt  int64  `json:"serverAt"`
	Deleted   bool   `json:"deleted"`
	DeletedAt int64  `json:"deletedAt"`
}

type s2cSyncGroup struct {
	ID        string `json:"id"`
	Cipher    string `json:"cipher"`
	Sort      int64  `json:"sort"`
	UpdatedAt int64  `json:"updatedAt"`
	ServerAt  int64  `json:"serverAt"`
	Deleted   bool   `json:"deleted"`
}

type s2cSyncNever struct {
	ID       string `json:"id"`
	Cipher   string `json:"cipher"`
	ServerAt int64  `json:"serverAt"`
	Deleted  bool   `json:"deleted"`
}

type s2cSyncResp struct {
	Cursor     int64          `json:"cursor"`
	ServerTime int64          `json:"serverTime"`
	Items      []s2cSyncItem  `json:"items"`
	Groups     []s2cSyncGroup `json:"groups"`
	NeverSave  []s2cSyncNever `json:"neverSave"`
	More       bool           `json:"more"`
}

type s2cHistoryEntry struct {
	ID         int64  `json:"id"`
	Cipher     string `json:"cipher"`
	Rev        int64  `json:"rev"`
	UpdatedAt  int64  `json:"updatedAt"`
	ReplacedAt int64  `json:"replacedAt"`
	Reason     string `json:"reason"`
}

// ---------- 调用辅助 ----------

func (s *s2cServer) push(t *testing.T, sess s2cSession, body s2cPushBody) s2bResp {
	t.Helper()
	return s.api(t, sess, http.MethodPost, "/api/v1/sync/push", body)
}

func (s *s2cServer) pushOK(t *testing.T, sess s2cSession, body s2cPushBody) s2cPushResp {
	t.Helper()
	r := s.push(t, sess, body)
	if r.status != http.StatusOK {
		t.Fatalf("push 状态码 = %d，期望 200，体: %s", r.status, r.body)
	}
	var out s2cPushResp
	s2bDecode(t, r, &out)
	return out
}

// s2cGetSync 调用 GET /sync，返回解析后的响应与原始响应。
func (s *s2cServer) syncAt(t *testing.T, sess s2cSession, query string) (s2cSyncResp, s2bResp) {
	t.Helper()
	path := "/api/v1/sync"
	if query != "" {
		path += "?" + query
	}
	r := s.api(t, sess, http.MethodGet, path, nil)
	var out s2cSyncResp
	if r.status == http.StatusOK {
		s2bDecode(t, r, &out)
	}
	return out, r
}

func (s *s2cServer) history(t *testing.T, sess s2cSession, itemID string) []s2cHistoryEntry {
	t.Helper()
	r := s.api(t, sess, http.MethodGet, "/api/v1/items/"+itemID+"/history", nil)
	if r.status != http.StatusOK {
		t.Fatalf("GET history(%s) 状态码 = %d，期望 200，体: %s", itemID, r.status, r.body)
	}
	var out []s2cHistoryEntry
	s2bDecode(t, r, &out)
	return out
}

// s2cPushOne 构造单条 item 推送并返回该条结果。
func (s *s2cServer) pushOne(t *testing.T, sess s2cSession, it s2cItem) s2cPushResult {
	t.Helper()
	pr := s.pushOK(t, sess, s2cItemsOf(it))
	if len(pr.Results) != 1 {
		t.Fatalf("单条 push 返回 %d 条结果，期望 1：%+v", len(pr.Results), pr.Results)
	}
	return pr.Results[0]
}

func s2cFindSyncItem(t *testing.T, resp s2cSyncResp, id string) *s2cSyncItem {
	t.Helper()
	for i := range resp.Items {
		if resp.Items[i].ID == id {
			return &resp.Items[i]
		}
	}
	t.Fatalf("sync 结果中没有条目 %s，实际 %d 条", id, len(resp.Items))
	return nil
}
