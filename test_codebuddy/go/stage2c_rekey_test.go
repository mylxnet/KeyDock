package blackbox

// S2c-T05 修改主密码（rekey）begin/commit 全流程与 423 互斥。
// S2c-T06 事务回滚：黑盒无法注入数据库错误，按 stage2c.md 允许在报告中说明。
// 只依据 stage2c_interfaces.md 第 3 节与 PROJECT.md 6.4。

import (
	"bytes"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type s2cRekeyItem struct {
	ID        string `json:"id"`
	Cipher    string `json:"cipher"`
	Rev       int64  `json:"rev"`
	UpdatedAt int64  `json:"updatedAt"`
	Deleted   bool   `json:"deleted"`
	DeletedAt int64  `json:"deletedAt"`
}

type s2cRekeyHistory struct {
	ID         int64  `json:"id"`
	ItemID     string `json:"itemId"`
	Cipher     string `json:"cipher"`
	Rev        int64  `json:"rev"`
	UpdatedAt  int64  `json:"updatedAt"`
	ReplacedAt int64  `json:"replacedAt"`
	Reason     string `json:"reason"`
}

type s2cRekeyGroup struct {
	ID        string `json:"id"`
	Cipher    string `json:"cipher"`
	Sort      int64  `json:"sort"`
	UpdatedAt int64  `json:"updatedAt"`
	Deleted   bool   `json:"deleted"`
}

type s2cRekeyNever struct {
	ID      string `json:"id"`
	Cipher  string `json:"cipher"`
	Deleted bool   `json:"deleted"`
}

type s2cRekeyBegin struct {
	RekeyID      string            `json:"rekeyId"`
	ExpiresAt    int64             `json:"expiresAt"`
	Backup       string            `json:"backup"`
	VaultVersion int               `json:"vaultVersion"`
	Items        []s2cRekeyItem    `json:"items"`
	History      []s2cRekeyHistory `json:"history"`
	Groups       []s2cRekeyGroup   `json:"groups"`
	NeverSave    []s2cRekeyNever   `json:"neverSave"`
}

type s2cVaultNew struct {
	KdfSalt     []byte `json:"kdfSalt"`
	KdfIter     int    `json:"kdfIter"`
	AuthKey     []byte `json:"authKey"`
	WrappedVK   string `json:"wrappedVK"`
	RkSalt      []byte `json:"rkSalt"`
	RkAuth      []byte `json:"rkAuth"`
	WrappedVKRk string `json:"wrappedVKRk"`
}

type s2cCipherRef struct {
	ID     string `json:"id"`
	Cipher string `json:"cipher"`
}

type s2cHistRef struct {
	ID     int64  `json:"id"`
	Cipher string `json:"cipher"`
}

type s2cCommitBody struct {
	RekeyID      string         `json:"rekeyId"`
	VaultVersion int            `json:"vaultVersion"`
	Vault        s2cVaultNew    `json:"vault"`
	Items        []s2cCipherRef `json:"items"`
	History      []s2cHistRef   `json:"history"`
	Groups       []s2cCipherRef `json:"groups"`
	NeverSave    []s2cCipherRef `json:"neverSave"`
}

func (s *s2cServer) rekeyBegin(t *testing.T, sess s2cSession, authKey []byte) s2bResp {
	t.Helper()
	return s.api(t, sess, http.MethodPost, "/api/v1/rekey/begin", map[string][]byte{"authKey": authKey})
}

func (s *s2cServer) rekeyCommit(t *testing.T, sess s2cSession, body s2cCommitBody) s2bResp {
	t.Helper()
	return s.api(t, sess, http.MethodPost, "/api/v1/rekey/commit", body)
}

// s2cBuildCommit 依据 begin 下发的 id 集合构造完整 commit（四类 id 与 begin 完全一致）。
func s2cBuildCommit(b s2cRekeyBegin, vault s2cVaultNew, version int, cipherFor func(kind string, idx int) string) s2cCommitBody {
	body := s2cCommitBody{
		RekeyID:      b.RekeyID,
		VaultVersion: version,
		Vault:        vault,
		Items:        make([]s2cCipherRef, 0, len(b.Items)),
		History:      make([]s2cHistRef, 0, len(b.History)),
		Groups:       make([]s2cCipherRef, 0, len(b.Groups)),
		NeverSave:    make([]s2cCipherRef, 0, len(b.NeverSave)),
	}
	for i, it := range b.Items {
		body.Items = append(body.Items, s2cCipherRef{ID: it.ID, Cipher: cipherFor("item", i)})
	}
	for _, h := range b.History {
		body.History = append(body.History, s2cHistRef{ID: h.ID, Cipher: cipherFor("history", 0)})
	}
	for i, g := range b.Groups {
		body.Groups = append(body.Groups, s2cCipherRef{ID: g.ID, Cipher: cipherFor("group", i)})
	}
	for i, n := range b.NeverSave {
		body.NeverSave = append(body.NeverSave, s2cCipherRef{ID: n.ID, Cipher: cipherFor("never", i)})
	}
	return body
}

func TestS2cT05RekeyFlow(t *testing.T) {
	srv := s2cNewServer(t)
	devA, devB := s2bDeviceID(141), s2bDeviceID(142)
	initBody, sessA := s2cInit(t, srv, devA, 0x71)
	sessB := s2cLoginSession(t, srv, devB, initBody.AuthKey)
	now := time.Now().UnixMilli()

	// 准备数据：两条 items（其中一条已删除）、一条 group、一条 neverSave，至少一条历史。
	srv.pushOne(t, sessA, s2cItem{ID: "rk-item-01", Cipher: s2cCipherTag(1), Rev: 1, UpdatedAt: now - 50000})
	srv.pushOne(t, sessA, s2cItem{ID: "rk-item-02", Cipher: s2cCipherTag(2), Rev: 1, UpdatedAt: now - 50000})
	if res := srv.pushOne(t, sessA, s2cItem{ID: "rk-item-02", Cipher: "", Rev: 2, UpdatedAt: now - 1000, Deleted: true}); res.Status != "accepted" {
		t.Fatalf("准备删除条目 status = %q", res.Status)
	}
	srv.pushOK(t, sessA, s2cPushBody{
		Items:     []s2cItem{},
		Groups:    []s2cGroup{{ID: "rk-grp-01", Cipher: s2cCipherTag(3), Sort: 1, UpdatedAt: now - 50000}},
		NeverSave: []s2cNever{{ID: "rk-nsv-01", Cipher: s2cCipherTag(4)}},
	})

	pre, _ := srv.syncAt(t, sessA, "since=0")
	preCursor := pre.Cursor
	v0 := s2bQueryInt(t, srv.dbPath(), `SELECT vault_version FROM vault WHERE id=1`)
	salt0 := s2bQueryBlob(t, srv.dbPath(), `SELECT server_salt FROM vault WHERE id=1`)
	dbHistory := s2bQueryInt(t, srv.dbPath(), `SELECT COUNT(*) FROM item_history`)
	if n := s2bQueryInt(t, srv.dbPath(), `SELECT COUNT(*) FROM sessions`); n != 2 {
		t.Fatalf("rekey 前 sessions = %d，期望 2（A、B 各一）", n)
	}

	// 错误 authKey → 401 AUTH_FAILED。
	wrong := bytes.Repeat([]byte{0x5A}, 32)
	r := srv.rekeyBegin(t, sessA, wrong)
	if r.status != http.StatusUnauthorized || s2bErrorCode(t, r) != "AUTH_FAILED" {
		t.Fatalf("错误 authKey begin = %d/%s，期望 401/AUTH_FAILED", r.status, s2bErrorCode(t, r))
	}

	// 正确 authKey → 200，返回全部数据。
	r = srv.rekeyBegin(t, sessA, initBody.AuthKey)
	if r.status != http.StatusOK {
		t.Fatalf("begin = %d，期望 200，体: %s", r.status, r.body)
	}
	var begin1 s2cRekeyBegin
	s2bDecode(t, r, &begin1)
	if len(begin1.RekeyID) != 22 {
		t.Errorf("rekeyId 长度 = %d，期望 22", len(begin1.RekeyID))
	}
	if begin1.ExpiresAt < now+9*60*1000 || begin1.ExpiresAt > now+11*60*1000 {
		t.Errorf("expiresAt = %d，期望约 Now+10min", begin1.ExpiresAt)
	}
	if begin1.VaultVersion != v0 {
		t.Errorf("begin vaultVersion = %d，期望当前 %d", begin1.VaultVersion, v0)
	}
	if len(begin1.Items) != 2 || len(begin1.History) < 1 || len(begin1.Groups) != 1 || len(begin1.NeverSave) != 1 {
		t.Errorf("begin 数据不完整：items=%d history=%d groups=%d never=%d",
			len(begin1.Items), len(begin1.History), len(begin1.Groups), len(begin1.NeverSave))
	}
	if len(begin1.History) != dbHistory {
		t.Errorf("begin 下发历史 %d 条，期望与库中 %d 条一致（含全部历史）", len(begin1.History), dbHistory)
	}
	var deletedSeen bool
	for _, it := range begin1.Items {
		if it.ID == "rk-item-02" {
			deletedSeen = it.Deleted && it.DeletedAt > 0
		}
	}
	if !deletedSeen {
		t.Errorf("begin 未返回已删除条目或未带 deletedAt")
	}

	// pre_change 文件存在且是可用 SQLite；backups 表有 pre_change 记录。
	bkPath := filepath.Join(srv.root, "backup", begin1.Backup)
	if _, err := os.Stat(bkPath); err != nil {
		t.Fatalf("pre_change 备份文件不存在 %s: %v", bkPath, err)
	}
	if n := s2bQueryInt(t, bkPath, `SELECT COUNT(*) FROM vault`); n != 1 {
		t.Errorf("pre_change 备份中 vault 行数 = %d，期望 1", n)
	}
	if n := s2bQueryInt(t, srv.dbPath(), `SELECT COUNT(*) FROM backups WHERE kind='pre_change'`); n < 1 {
		t.Errorf("backups 表没有 kind=pre_change 记录")
	}

	// 重复 begin：旧 rekeyId 作废。
	r = srv.rekeyBegin(t, sessA, initBody.AuthKey)
	if r.status != http.StatusOK {
		t.Fatalf("第二次 begin = %d，期望 200，体: %s", r.status, r.body)
	}
	var begin2 s2cRekeyBegin
	s2bDecode(t, r, &begin2)
	if begin2.RekeyID == begin1.RekeyID {
		t.Errorf("第二次 begin 未返回新的 rekeyId")
	}

	newVault := s2cVaultNew{
		KdfSalt:     bytes.Repeat([]byte{0xA1}, 16),
		KdfIter:     100000,
		AuthKey:     bytes.Repeat([]byte{0xA2}, 32),
		WrappedVK:   s2cCipherTag(0xD1),
		RkSalt:      bytes.Repeat([]byte{0xA3}, 16),
		RkAuth:      bytes.Repeat([]byte{0xA4}, 32),
		WrappedVKRk: s2cCipherTag(0xD2),
	}
	cipherFor := func(kind string, idx int) string {
		tag := byte(0x90 + idx)
		return s2cCipherTag(tag)
	}

	// 旧 rekeyId commit → 409 REKEY_EXPIRED。
	oldCommit := s2cBuildCommit(begin2, newVault, begin2.VaultVersion, cipherFor)
	oldCommit.RekeyID = begin1.RekeyID
	r = srv.rekeyCommit(t, sessA, oldCommit)
	if r.status != http.StatusConflict || s2bErrorCode(t, r) != "REKEY_EXPIRED" {
		t.Errorf("旧 rekeyId commit = %d/%s，期望 409/REKEY_EXPIRED", r.status, s2bErrorCode(t, r))
	}

	// begin 进行中：push 423，GET /sync 正常。
	if r := srv.push(t, sessA, s2cItemsOf(s2cItem{ID: "rk-block-1", Cipher: s2cCipher(), Rev: 1, UpdatedAt: now - 50000})); r.status != http.StatusLocked {
		t.Errorf("begin 期间 push = %d，期望 423，体: %s", r.status, r.body)
	}
	if _, r := srv.syncAt(t, sessA, "since=0"); r.status != http.StatusOK {
		t.Errorf("begin 期间 GET /sync = %d，期望 200", r.status)
	}

	// vaultVersion 不符 → 409 CONFLICT。
	badVer := s2cBuildCommit(begin2, newVault, begin2.VaultVersion+1, cipherFor)
	r = srv.rekeyCommit(t, sessA, badVer)
	if r.status != http.StatusConflict || s2bErrorCode(t, r) != "CONFLICT" {
		t.Errorf("vaultVersion 不符 commit = %d/%s，期望 409/CONFLICT", r.status, s2bErrorCode(t, r))
	}

	// 缺 1 条 → 400 REKEY_INCOMPLETE。
	missing := s2cBuildCommit(begin2, newVault, begin2.VaultVersion, cipherFor)
	if len(missing.Items) < 2 {
		t.Fatalf("begin items 少于 2 条，无法构造缺项用例")
	}
	missing.Items = missing.Items[:len(missing.Items)-1]
	r = srv.rekeyCommit(t, sessA, missing)
	if r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "REKEY_INCOMPLETE" {
		t.Errorf("缺 1 条 commit = %d/%s，期望 400/REKEY_INCOMPLETE", r.status, s2bErrorCode(t, r))
	}

	// 四类都必须完整：缺 1 条历史同样 400。
	missingHist := s2cBuildCommit(begin2, newVault, begin2.VaultVersion, cipherFor)
	if len(missingHist.History) < 1 {
		t.Fatalf("begin history 为空，无法构造缺历史用例")
	}
	missingHist.History = missingHist.History[:len(missingHist.History)-1]
	r = srv.rekeyCommit(t, sessA, missingHist)
	if r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "REKEY_INCOMPLETE" {
		t.Errorf("缺 1 条历史 commit = %d/%s，期望 400/REKEY_INCOMPLETE", r.status, s2bErrorCode(t, r))
	}

	// 多 1 条 group 同样 400。
	extraGroup := s2cBuildCommit(begin2, newVault, begin2.VaultVersion, cipherFor)
	extraGroup.Groups = append(extraGroup.Groups, s2cCipherRef{ID: "rk-extra-g", Cipher: s2cCipherTag(0xE2)})
	r = srv.rekeyCommit(t, sessA, extraGroup)
	if r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "REKEY_INCOMPLETE" {
		t.Errorf("多 1 条 group commit = %d/%s，期望 400/REKEY_INCOMPLETE", r.status, s2bErrorCode(t, r))
	}

	// 多 1 条 → 400 REKEY_INCOMPLETE。
	extra := s2cBuildCommit(begin2, newVault, begin2.VaultVersion, cipherFor)
	extra.Items = append(extra.Items, s2cCipherRef{ID: "rk-extra-01", Cipher: s2cCipherTag(0xE1)})
	r = srv.rekeyCommit(t, sessA, extra)
	if r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "REKEY_INCOMPLETE" {
		t.Errorf("多 1 条 commit = %d/%s，期望 400/REKEY_INCOMPLETE", r.status, s2bErrorCode(t, r))
	}

	// id 数量相同但重复一条（集合不一致）→ 400 REKEY_INCOMPLETE。
	dup := s2cBuildCommit(begin2, newVault, begin2.VaultVersion, cipherFor)
	dup.Items[len(dup.Items)-1].ID = dup.Items[0].ID
	r = srv.rekeyCommit(t, sessA, dup)
	if r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "REKEY_INCOMPLETE" {
		t.Errorf("重复 id commit = %d/%s，期望 400/REKEY_INCOMPLETE", r.status, s2bErrorCode(t, r))
	}

	// 正常 commit。
	okBody := s2cBuildCommit(begin2, newVault, begin2.VaultVersion, cipherFor)
	r = srv.rekeyCommit(t, sessA, okBody)
	if r.status != http.StatusOK {
		t.Fatalf("commit = %d，期望 200，体: %s", r.status, r.body)
	}
	var cr struct {
		Token        string `json:"token"`
		ExpiresAt    int64  `json:"expiresAt"`
		VaultVersion int    `json:"vaultVersion"`
	}
	s2bDecode(t, r, &cr)
	if cr.Token == "" {
		t.Fatalf("commit 未返回新令牌")
	}
	if cr.VaultVersion != v0+1 {
		t.Errorf("commit 返回 vaultVersion = %d，期望 %d", cr.VaultVersion, v0+1)
	}
	if v := s2bQueryInt(t, srv.dbPath(), `SELECT vault_version FROM vault WHERE id=1`); v != v0+1 {
		t.Errorf("库中 vault_version = %d，期望 %d", v, v0+1)
	}

	// vault 全部字段被替换：kdf 参数、包装密文、恢复密钥字段来自 commit，server_salt 重新随机。
	if got := s2bQueryBlob(t, srv.dbPath(), `SELECT kdf_salt FROM vault WHERE id=1`); !bytes.Equal(got, newVault.KdfSalt) {
		t.Errorf("commit 后 kdf_salt 未被替换")
	}
	if got := s2bQueryInt(t, srv.dbPath(), `SELECT kdf_iter FROM vault WHERE id=1`); got != newVault.KdfIter {
		t.Errorf("commit 后 kdf_iter = %d，期望 %d", got, newVault.KdfIter)
	}
	if got := s2bQueryString(t, srv.dbPath(), `SELECT wrapped_vk FROM vault WHERE id=1`); got != newVault.WrappedVK {
		t.Errorf("commit 后 wrapped_vk 未被替换")
	}
	if got := s2bQueryBlob(t, srv.dbPath(), `SELECT rk_salt FROM vault WHERE id=1`); !bytes.Equal(got, newVault.RkSalt) {
		t.Errorf("commit 后 rk_salt 未被替换")
	}
	if got := s2bQueryString(t, srv.dbPath(), `SELECT wrapped_vk_rk FROM vault WHERE id=1`); got != newVault.WrappedVKRk {
		t.Errorf("commit 后 wrapped_vk_rk 未被替换")
	}
	salt1 := s2bQueryBlob(t, srv.dbPath(), `SELECT server_salt FROM vault WHERE id=1`)
	if len(salt1) != 16 || bytes.Equal(salt0, salt1) {
		t.Errorf("commit 后 server_salt 应重新随机为 16 字节：旧 %d 字节、新 %d 字节、相同=%v",
			len(salt0), len(salt1), bytes.Equal(salt0, salt1))
	}

	// 全部旧令牌失效，sessions 只剩当前设备的新令牌。
	for _, old := range []s2cSession{sessA, sessB} {
		r := srv.call(t, http.MethodGet, "/api/v1/sync?since=0", nil, s2bMerge(s2bBearer(old.Token), s2bDevice(old.Device)))
		if r.status != http.StatusUnauthorized {
			t.Errorf("设备 %s 的旧令牌 = %d，期望 401", old.Device, r.status)
		}
	}
	if n := s2bQueryInt(t, srv.dbPath(), `SELECT COUNT(*) FROM sessions`); n != 1 {
		t.Errorf("commit 后 sessions 行数 = %d，期望 1", n)
	}
	if dev := s2bQueryString(t, srv.dbPath(), `SELECT device_id FROM sessions LIMIT 1`); dev != devA {
		t.Errorf("commit 后会话设备 = %s，期望当前设备 %s", dev, devA)
	}

	newSess := s2cSession{Token: cr.Token, Device: devA}
	if r := srv.api(t, newSess, http.MethodGet, "/api/v1/devices", nil); r.status != http.StatusOK {
		t.Errorf("commit 新令牌 = %d，期望 200，体: %s", r.status, r.body)
	}

	// 旧主密码不能登录，新主密码可以。
	if r := s2bLogin(t, srv.s2bServer, s2bDeviceID(143), initBody.AuthKey, "旧密码", s2bUAChrome); r.status != http.StatusUnauthorized {
		t.Errorf("rekey 后旧主密码登录 = %d，期望 401", r.status)
	}
	if r := s2bLogin(t, srv.s2bServer, s2bDeviceID(144), newVault.AuthKey, "新密码", s2bUAChrome); r.status != http.StatusOK {
		t.Errorf("rekey 后新主密码登录 = %d，期望 200，体: %s", r.status, r.body)
	}

	// items 的 server_at 已刷新：用 commit 前的 cursor 也能拉到全部条目，且删除状态保留。
	after, _ := srv.syncAt(t, newSess, fmt.Sprintf("since=%d", preCursor))
	if len(after.Items) != 2 {
		t.Errorf("rekey 后增量 items = %d 条，期望 2（server_at 刷新）", len(after.Items))
	}
	var newCipher string
	for _, it := range after.Items {
		if it.ID == "rk-item-01" {
			newCipher = it.Cipher
		}
	}
	if newCipher == s2cCipherTag(1) || newCipher == "" {
		t.Errorf("rekey 后 item cipher 未替换")
	}
	if it := s2cFindSyncItem(t, after, "rk-item-02"); !it.Deleted {
		t.Errorf("rekey 后 deleted 标志丢失")
	}

	// 历史在新主密码令牌下仍可读，最近一条 reason=delete，且密文已被替换。
	h := srv.history(t, newSess, "rk-item-02")
	if len(h) < 1 || h[0].Reason != "delete" {
		t.Errorf("rekey 后历史异常：%s", s2cHistoryIDs(h))
	}
	if len(h) >= 1 && h[0].Cipher != s2cCipherTag(0x90) {
		t.Errorf("rekey 后历史密文未替换：%q", h[0].Cipher)
	}

	// rev / updatedAt 保持不变；groups / neverSave 的密文同样被替换。
	all, _ := srv.syncAt(t, newSess, "since=0")
	it1 := s2cFindSyncItem(t, all, "rk-item-01")
	if it1.Rev != 1 || it1.UpdatedAt != now-50000 {
		t.Errorf("rekey 后 item rev/updatedAt = %d/%d，期望保持 1/%d", it1.Rev, it1.UpdatedAt, now-50000)
	}
	if it1.Cipher != s2cCipherTag(0x90) {
		t.Errorf("rekey 后 item cipher 未按 commit 替换：%q", it1.Cipher)
	}
	if len(all.Groups) != 1 || all.Groups[0].Cipher != s2cCipherTag(0x90) {
		t.Errorf("rekey 后 groups 密文未替换：%+v", all.Groups)
	}
	if len(all.NeverSave) != 1 || all.NeverSave[0].Cipher != s2cCipherTag(0x90) {
		t.Errorf("rekey 后 neverSave 密文未替换：%+v", all.NeverSave)
	}

	// 已完成的 rekeyId 不能再次 commit。
	r = srv.rekeyCommit(t, newSess, okBody)
	if r.status != http.StatusConflict || s2bErrorCode(t, r) != "REKEY_EXPIRED" {
		t.Errorf("完成后复用 rekeyId = %d/%s，期望 409/REKEY_EXPIRED", r.status, s2bErrorCode(t, r))
	}
}

// S2c-T06 事务回滚。
func TestS2cT06TransactionRollback(t *testing.T) {
	t.Skip("黑盒无法注入数据库写入错误：接口未约定故障注入点，stage2c.md 允许构造不了时在报告中说明")
}
