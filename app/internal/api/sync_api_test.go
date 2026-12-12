package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"keydock/internal/store"
)

type pullResp struct {
	Cursor     int64              `json:"cursor"`
	ServerTime int64              `json:"serverTime"`
	Items      []syncItemOut      `json:"items"`
	Groups     []syncGroupOut     `json:"groups"`
	NeverSave  []syncNeverSaveOut `json:"neverSave"`
	More       bool               `json:"more"`
}

type pushResp struct {
	Cursor  int64        `json:"cursor"`
	Results []pushResult `json:"results"`
}

type rekeyBeginResp struct {
	RekeyID      string             `json:"rekeyId"`
	ExpiresAt    int64              `json:"expiresAt"`
	Backup       string             `json:"backup"`
	VaultVersion int                `json:"vaultVersion"`
	Items        []syncItemOut      `json:"items"`
	History      []historyOut       `json:"history"`
	Groups       []syncGroupOut     `json:"groups"`
	NeverSave    []syncNeverSaveOut `json:"neverSave"`
}

func newSyncEnv(t *testing.T) *testEnv {
	t.Helper()
	clock := &testClock{t: time.Date(2026, 12, 12, 20, 0, 0, 0, time.UTC)}
	st, err := store.OpenWith(filepath.Join(t.TempDir(), "keydock.db"), store.Options{Now: clock.Now})
	if err != nil {
		t.Fatalf("打开测试库失败: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	h := New(Deps{Version: "1.0.0", Store: st, Now: clock.Now, Root: t.TempDir()})
	return &testEnv{store: st, h: h, clock: clock}
}

func (e *testEnv) authHeaders(token string) map[string]string {
	return e.authHeadersFor(token, tDeviceA)
}

func (e *testEnv) authHeadersFor(token, device string) map[string]string {
	return map[string]string{"Authorization": "Bearer " + token, "X-KD-Device": device}
}

func (e *testEnv) pushOK(t *testing.T, token string, body any) pushResp {
	t.Helper()
	rec := e.request(t, http.MethodPost, "/api/v1/sync/push", body, e.authHeaders(token))
	if rec.Code != http.StatusOK {
		t.Fatalf("push 状态码 = %d, 体=%s", rec.Code, rec.Body.String())
	}
	var out pushResp
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("解析 push 响应失败: %v", err)
	}
	return out
}

func (e *testEnv) pull(t *testing.T, token string, since int64) pullResp {
	t.Helper()
	rec := e.request(t, http.MethodGet, fmt.Sprintf("/api/v1/sync?since=%d", since), nil, e.authHeaders(token))
	if rec.Code != http.StatusOK {
		t.Fatalf("sync 状态码 = %d, 体=%s", rec.Code, rec.Body.String())
	}
	var out pullResp
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("解析 sync 响应失败: %v", err)
	}
	return out
}

func TestSyncPushPullConflictAndHistoryTrim(t *testing.T) {
	e := newSyncEnv(t)
	tokenA := e.initOK(t)
	now := e.clock.Now().UnixMilli()

	items := []pushItemInput{
		{ID: "item_0001", Cipher: cipherJSON(), Rev: 1, UpdatedAt: now},
		{ID: "item_0002", Cipher: cipherJSON(), Rev: 1, UpdatedAt: now},
		{ID: "item_0003", Cipher: cipherJSON(), Rev: 1, UpdatedAt: now},
	}
	out := e.pushOK(t, tokenA, pushRequest{Items: items})
	if len(out.Results) != 3 {
		t.Fatalf("push 结果数 = %d", len(out.Results))
	}
	for _, r := range out.Results {
		if r.Status != "accepted" || r.ServerAt == 0 {
			t.Fatalf("首推结果 = %+v", r)
		}
	}

	p := e.pull(t, tokenA, 0)
	if len(p.Items) != 3 || p.Cursor == 0 {
		t.Fatalf("拉取结果 = %+v", p)
	}

	// 设备 B 登录并拉到 3 条。
	rec := e.request(t, http.MethodPost, "/api/v1/login", map[string]any{"authKey": b64(tAuthKey)},
		map[string]string{"X-KD-Device": tDeviceB})
	if rec.Code != http.StatusOK {
		t.Fatalf("B 登录 = %d %s", rec.Code, rec.Body.String())
	}
	var login tokenResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &login); err != nil {
		t.Fatal(err)
	}
	rec = e.request(t, http.MethodGet, "/api/v1/sync?since=0", nil,
		map[string]string{"Authorization": "Bearer " + login.Token, "X-KD-Device": tDeviceB})
	if rec.Code != http.StatusOK {
		t.Fatalf("B sync = %d %s", rec.Code, rec.Body.String())
	}
	var bp pullResp
	if err := json.Unmarshal(rec.Body.Bytes(), &bp); err != nil || len(bp.Items) != 3 {
		t.Fatalf("B 拉取 = %d 条, %v", len(bp.Items), err)
	}

	// A、B 修改同一条；B 的 updatedAt 较旧。B 先 push，A 后 push。
	bCipher := `{"v":1,"iv":"AAAAAAAAAAAAAAAA","ct":"BBBBBBBBBBBBBBBBBBBBBB=="}`
	aCipher := `{"v":1,"iv":"AAAAAAAAAAAAAAAA","ct":"CCCCCCCCCCCCCCCCCCCCCC=="}`
	rec = e.request(t, http.MethodPost, "/api/v1/sync/push", pushRequest{Items: []pushItemInput{
		{ID: "item_0001", Cipher: bCipher, Rev: 2, UpdatedAt: now + 1000},
	}}, e.authHeadersFor(login.Token, tDeviceB))
	if rec.Code != http.StatusOK {
		t.Fatalf("B push = %d %s", rec.Code, rec.Body.String())
	}
	e.pushOK(t, tokenA, pushRequest{Items: []pushItemInput{
		{ID: "item_0001", Cipher: aCipher, Rev: 3, UpdatedAt: now + 2000},
	}})

	p = e.pull(t, tokenA, 0)
	var got string
	for _, it := range p.Items {
		if it.ID == "item_0001" {
			got = it.Cipher
		}
	}
	if got != aCipher {
		t.Fatalf("同步后应为 A 的版本，实际 %s", got)
	}

	// B 的版本在历史中。
	rec = e.request(t, http.MethodGet, "/api/v1/items/item_0001/history", nil, e.authHeaders(tokenA))
	if rec.Code != http.StatusOK {
		t.Fatalf("history = %d %s", rec.Code, rec.Body.String())
	}
	var hist []historyOut
	if err := json.Unmarshal(rec.Body.Bytes(), &hist); err != nil {
		t.Fatal(err)
	}
	if len(hist) < 2 || hist[0].Rev != 2 || hist[0].Cipher != bCipher {
		t.Fatalf("冲突历史不符: %+v", hist)
	}

	// 连续修改 12 次，历史只剩 10 条。
	for i := 0; i < 12; i++ {
		rev := int64(4 + i)
		e.pushOK(t, tokenA, pushRequest{Items: []pushItemInput{
			{ID: "item_0001", Cipher: cipherJSON(), Rev: rev, UpdatedAt: now + 3000 + int64(i)*1000},
		}})
	}
	rec = e.request(t, http.MethodGet, "/api/v1/items/item_0001/history", nil, e.authHeaders(tokenA))
	if rec.Code != http.StatusOK {
		t.Fatalf("history = %d", rec.Code)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &hist); err != nil {
		t.Fatal(err)
	}
	if len(hist) != store.HistoryKeep {
		t.Fatalf("历史条数 = %d, want %d", len(hist), store.HistoryKeep)
	}

	// since 非法 → 400。
	rec = e.request(t, http.MethodGet, "/api/v1/sync?since=abc", nil, e.authHeaders(tokenA))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("非法 since = %d, want 400", rec.Code)
	}
}

func TestSyncPushValidationAndRekey(t *testing.T) {
	e := newSyncEnv(t)
	tokenA := e.initOK(t)
	now := e.clock.Now().UnixMilli()

	// 非法 id、非法 cipher、时钟超前、删除允许空密文；单条 rejected 不影响其他。
	out := e.pushOK(t, tokenA, pushRequest{Items: []pushItemInput{
		{ID: "bad", Cipher: cipherJSON(), Rev: 1, UpdatedAt: now},                            // BAD_ID
		{ID: "item_0001", Cipher: "not-json", Rev: 1, UpdatedAt: now},                        // BAD_CIPHER
		{ID: "item_0002", Cipher: cipherJSON(), Rev: 1, UpdatedAt: now + clockSkewLimit + 1}, // CLOCK_SKEW
		{ID: "item_0003", Cipher: cipherJSON(), Rev: 1, UpdatedAt: now},                      // accepted
		{ID: "item_0004", Cipher: "", Rev: 1, UpdatedAt: now, Deleted: true},                 // accepted 删除
	}})
	want := []string{"rejected", "rejected", "rejected", "accepted", "accepted"}
	for i, r := range out.Results {
		if r.Status != want[i] {
			t.Fatalf("第 %d 条状态 = %q, want %q (%+v)", i, r.Status, want[i], r)
		}
	}
	if out.Results[0].Code != "BAD_ID" || out.Results[1].Code != "BAD_CIPHER" || out.Results[2].Code != "CLOCK_SKEW" {
		t.Fatalf("rejected code 不符: %+v", out.Results[:3])
	}

	// 再推一条用于 rekey 覆盖检查。
	e.pushOK(t, tokenA, pushRequest{Items: []pushItemInput{
		{ID: "item_0005", Cipher: cipherJSON(), Rev: 1, UpdatedAt: now},
	}})

	// rekey begin：错误 authKey 401。
	rec := e.request(t, http.MethodPost, "/api/v1/rekey/begin",
		map[string]any{"authKey": b64(bytes.Repeat([]byte{0x99}, 32))}, e.authHeaders(tokenA))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("错误 authKey = %d, want 401 (%s)", rec.Code, rec.Body.String())
	}
	// 正确 authKey。
	rec = e.request(t, http.MethodPost, "/api/v1/rekey/begin",
		map[string]any{"authKey": b64(tAuthKey)}, e.authHeaders(tokenA))
	if rec.Code != http.StatusOK {
		t.Fatalf("rekey begin = %d %s", rec.Code, rec.Body.String())
	}
	var begin rekeyBeginResp
	if err := json.Unmarshal(rec.Body.Bytes(), &begin); err != nil {
		t.Fatalf("解析 begin 失败: %v", err)
	}
	if begin.RekeyID == "" || begin.VaultVersion != 1 || len(begin.Items) != 3 {
		t.Fatalf("begin 响应不符（应含已删除条目）: %+v", begin)
	}
	backupPath := filepath.Join(e.h.(*handler).deps.Root, "backup", begin.Backup)
	if _, err := os.Stat(backupPath); err != nil {
		t.Fatalf("pre_change 备份不存在: %v", err)
	}
	backupDB, err := store.Open(backupPath)
	if err != nil {
		t.Fatalf("pre_change 备份无法打开: %v", err)
	}
	_ = backupDB.Close()

	// 进行中 push 423，GET /sync 正常。
	rec = e.request(t, http.MethodPost, "/api/v1/sync/push",
		pushRequest{Items: []pushItemInput{{ID: "item_0006", Cipher: cipherJSON(), Rev: 1, UpdatedAt: now}}},
		e.authHeaders(tokenA))
	if rec.Code != http.StatusLocked {
		t.Fatalf("rekey 进行中 push = %d, want 423", rec.Code)
	}
	p := e.pull(t, tokenA, 0)
	if len(p.Items) != 3 {
		t.Fatalf("rekey 进行中 GET /sync 应正常，items=%d", len(p.Items))
	}

	// 组装 commit 请求。
	newVault := rekeyVaultInput{
		KdfSalt: b64(bytes.Repeat([]byte{3}, 16)), KdfIter: 100000,
		AuthKey: b64(tNewKey), WrappedVK: cipherJSON(),
		RkSalt: b64(bytes.Repeat([]byte{4}, 16)), RkAuth: b64(tNewRK), WrappedVKRk: cipherJSON(),
	}
	commit := rekeyCommitRequest{
		RekeyID: begin.RekeyID, VaultVersion: begin.VaultVersion, Vault: newVault,
		Items:     []rekeyCipherInput{{ID: "item_0003", Cipher: cipherJSON()}},
		Groups:    []rekeyCipherInput{},
		NeverSave: []rekeyCipherInput{},
	}
	// 缺 1 条 → 400 REKEY_INCOMPLETE。
	rec = e.request(t, http.MethodPost, "/api/v1/rekey/commit", commit, e.authHeaders(tokenA))
	if rec.Code != http.StatusBadRequest || decodeErr(t, rec).Error.Code != "REKEY_INCOMPLETE" {
		t.Fatalf("缺条目 = %d %s", rec.Code, rec.Body.String())
	}
	// vaultVersion 不符 → 409 CONFLICT。
	commit.Items = []rekeyCipherInput{
		{ID: "item_0003", Cipher: cipherJSON()},
		{ID: "item_0004", Cipher: ""}, // 已删除条目密文可为空，commit 时按原值替换
		{ID: "item_0005", Cipher: cipherJSON()},
	}
	commit.VaultVersion = 99
	rec = e.request(t, http.MethodPost, "/api/v1/rekey/commit", commit, e.authHeaders(tokenA))
	if rec.Code != http.StatusConflict || decodeErr(t, rec).Error.Code != "CONFLICT" {
		t.Fatalf("vaultVersion 不符 = %d %s", rec.Code, rec.Body.String())
	}
	// 正常 commit。
	commit.VaultVersion = begin.VaultVersion
	rec = e.request(t, http.MethodPost, "/api/v1/rekey/commit", commit, e.authHeaders(tokenA))
	if rec.Code != http.StatusOK {
		t.Fatalf("rekey commit = %d %s", rec.Code, rec.Body.String())
	}
	var tr struct {
		Token        string `json:"token"`
		VaultVersion int    `json:"vaultVersion"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &tr); err != nil || tr.Token == "" || tr.VaultVersion != 2 {
		t.Fatalf("commit 响应 = %+v, %v", tr, err)
	}

	// 旧令牌失效，新令牌可用；旧主密码 401，新主密码 200。
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil, e.authHeaders(tokenA))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("旧令牌 = %d, want 401", rec.Code)
	}
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil,
		map[string]string{"Authorization": "Bearer " + tr.Token, "X-KD-Device": tDeviceA})
	if rec.Code != http.StatusOK {
		t.Fatalf("新令牌 = %d %s", rec.Code, rec.Body.String())
	}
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
	v, err := e.store.GetVault()
	if err != nil || v.VaultVersion != 2 {
		t.Fatalf("vault_version = %+v, %v", v, err)
	}
}

func TestRekeyExpired(t *testing.T) {
	e := newSyncEnv(t)
	tokenA := e.initOK(t)
	rec := e.request(t, http.MethodPost, "/api/v1/rekey/begin",
		map[string]any{"authKey": b64(tAuthKey)}, e.authHeaders(tokenA))
	if rec.Code != http.StatusOK {
		t.Fatalf("begin = %d %s", rec.Code, rec.Body.String())
	}
	var begin rekeyBeginResp
	if err := json.Unmarshal(rec.Body.Bytes(), &begin); err != nil {
		t.Fatal(err)
	}
	e.clock.Advance(11 * time.Minute)
	commit := rekeyCommitRequest{
		RekeyID: begin.RekeyID, VaultVersion: begin.VaultVersion,
		Vault: rekeyVaultInput{
			KdfSalt: b64(bytes.Repeat([]byte{3}, 16)), KdfIter: 100000,
			AuthKey: b64(tNewKey), WrappedVK: cipherJSON(),
			RkSalt: b64(bytes.Repeat([]byte{4}, 16)), RkAuth: b64(tNewRK), WrappedVKRk: cipherJSON(),
		},
	}
	rec = e.request(t, http.MethodPost, "/api/v1/rekey/commit", commit, e.authHeaders(tokenA))
	if rec.Code != http.StatusConflict || decodeErr(t, rec).Error.Code != "REKEY_EXPIRED" {
		t.Fatalf("过期 commit = %d %s", rec.Code, rec.Body.String())
	}
}
