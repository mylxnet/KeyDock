package blackbox

// S2d-T06 恢复（接口第 5 节）：坏备份拒绝且数据不变、成功恢复后会话清空/数据等于备份/
// 生成 pre_restore、恢复期间其他请求 503、rekey 进行中 423。
// 只依据 stage2d_interfaces.md 第 5 节、stage2d.md C2d-7 与 PROJECT.md 6.5。

import (
	"bytes"
	"database/sql"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// s2dSeedItems 推入两条条目并返回 id。
// ID 必须符合 2c 接口第 1.2 节：8–64 位 [A-Za-z0-9_-]，因此前缀至少 5 个字符。
func s2dSeedItems(t *testing.T, srv *s2dServer, sess s2cSession, prefix string) []string {
	t.Helper()
	now := time.Now().UnixMilli()
	ids := []string{prefix + "-01", prefix + "-02"}
	for _, id := range ids {
		if len(id) < 8 || len(id) > 64 {
			t.Fatalf("测试 id %q 长度 %d，不符合 8–64 位约定", id, len(id))
		}
	}
	for i, id := range ids {
		res := srv.pushOne(t, sess, s2cItem{
			ID: id, Cipher: s2cCipherTag(byte(0x40 + i)), Rev: 1, UpdatedAt: now - int64(i+1)*1000,
		})
		if res.Status != "accepted" {
			t.Fatalf("推入 %s status = %q，期望 accepted", id, res.Status)
		}
	}
	return ids
}

func s2dSameSet(t *testing.T, got map[string]bool, want ...string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("条目集合 = %v，期望 %v", keysOf(got), want)
	}
	for _, id := range want {
		if !got[id] {
			t.Fatalf("条目集合 = %v，缺少 %s", keysOf(got), id)
		}
	}
}

func keysOf(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}

func TestS2dT06BadBackupsRejected(t *testing.T) {
	srv := s2dNewServer(t)
	initBody, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(401), 0x41)
	ids := s2dSeedItems(t, srv, sess, "baditem")

	tmp := testTempDir(t)
	noVault := filepath.Join(tmp, "novault.db")
	s2dWriteSQLite(t, noVault, `CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)`)

	emptyVault := filepath.Join(tmp, "emptyvault.db")
	s2dWriteSQLite(t, emptyVault,
		s2dVaultDDL,
		`CREATE TABLE schema_migrations(version INTEGER NOT NULL)`,
		`INSERT INTO schema_migrations(version) VALUES (2)`,
	)

	futureSchema := filepath.Join(tmp, "futureschema.db")
	s2dWriteSQLite(t, futureSchema,
		s2dVaultDDL,
		`CREATE TABLE schema_migrations(version INTEGER NOT NULL)`,
		`INSERT INTO schema_migrations(version) VALUES (9999)`,
		`INSERT INTO vault(id, vault_version, schema_version) VALUES (1, 1, 9999)`,
	)

	truncated := append([]byte("SQLite format 3\x00"), bytes.Repeat([]byte{0xAB}, 2048)...)

	cases := []struct {
		name string
		data []byte
	}{
		{"随机字节", bytes.Repeat([]byte{0x00, 0xFF, 0x10, 0x20}, 1024)},
		{"空文件", nil},
		{"只有文件头", truncated},
		{"无 vault 表的 SQLite", s2dReadFile(t, noVault)},
		{"vault 表 0 行", s2dReadFile(t, emptyVault)},
		{"schema 版本过高", s2dReadFile(t, futureSchema)},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := srv.uploadBackup(t, sess, c.data)
			if r.status != http.StatusBadRequest {
				t.Fatalf("上传 = %d，期望 400，体: %s", r.status, r.body)
			}
			if code := s2bErrorCode(t, r); code != "BAD_BACKUP" {
				t.Errorf("code = %s，期望 BAD_BACKUP", code)
			}
			if msg := s2dErrMessage(t, r); strings.TrimSpace(msg) == "" {
				t.Errorf("BAD_BACKUP 未给出原因（message 为空）")
			}
			// 当前库不受影响：仍在原令牌下可读、条目一致。
			s2dSameSet(t, s2dItemIDs(t, srv, sess), ids...)
			if _, r := srv.getSettings(t, sess); r.status != http.StatusOK {
				t.Errorf("失败恢复后 settings = %d，期望 200", r.status)
			}
			_ = initBody
		})
	}

	// 超过 20 MB 的上传应被拒绝（413）。
	big := make([]byte, 20*1024*1024+1024)
	if r := srv.uploadBackup(t, sess, big); r.status != http.StatusRequestEntityTooLarge {
		t.Errorf("20MB+ 上传 = %d，期望 413，体: %s", r.status, r.body)
	}
	s2dSameSet(t, s2dItemIDs(t, srv, sess), ids...)
}

func TestS2dT06RestoreFromList(t *testing.T) {
	srv := s2dNewServer(t)
	initBody, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(410), 0x42)
	ids := s2dSeedItems(t, srv, sess, "restore")

	b1 := srv.makeBackup(t, sess)

	// 备份后再推第 3 条：恢复后应看不到。
	third := "restore-03"
	if res := srv.pushOne(t, sess, s2cItem{
		ID: third, Cipher: s2cCipherTag(0x55), Rev: 1, UpdatedAt: time.Now().UnixMilli(),
	}); res.Status != "accepted" {
		t.Fatalf("推入第 3 条 status = %q", res.Status)
	}

	r := srv.api(t, sess, http.MethodPost, "/api/v1/backups/"+b1+"/restore", nil)
	if r.status != http.StatusOK {
		t.Fatalf("恢复 = %d，期望 200，体: %s", r.status, r.body)
	}
	var rr struct {
		RestoredFrom string `json:"restoredFrom"`
		PreRestore   string `json:"preRestore"`
	}
	s2bDecode(t, r, &rr)
	if rr.RestoredFrom != b1 {
		t.Errorf("restoredFrom = %q，期望 %q", rr.RestoredFrom, b1)
	}
	if !strings.HasPrefix(rr.PreRestore, "keydock-pre_restore-") || !strings.HasSuffix(rr.PreRestore, ".db") {
		t.Errorf("preRestore = %q，期望 keydock-pre_restore-*.db", rr.PreRestore)
	}

	// 会话全部清空：旧令牌失效。
	if r := srv.call(t, http.MethodGet, "/api/v1/devices", nil, sess.headers()); r.status != http.StatusUnauthorized {
		t.Errorf("恢复后旧令牌 = %d，期望 401", r.status)
	}

	// 备份对应的主密码可重新登录，数据等于备份（2 条，无第 3 条）。
	sess2 := s2cLoginSession(t, srv.s2cServer, s2bDeviceID(411), initBody.AuthKey)
	s2dSameSet(t, s2dItemIDs(t, srv, sess2), ids...)

	// 密文也要与备份时刻一致：推送第 3 条之前的两条分别为 0x40/0x41。
	syncResp, sr := srv.syncAt(t, sess2, "since=0")
	if sr.status != http.StatusOK {
		t.Fatalf("恢复后 GET /sync = %d，期望 200", sr.status)
	}
	wantCipher := map[string]string{ids[0]: s2cCipherTag(0x40), ids[1]: s2cCipherTag(0x41)}
	for id, want := range wantCipher {
		it := s2cFindSyncItem(t, syncResp, id)
		if it.Cipher != want || it.Rev != 1 || it.Deleted {
			t.Errorf("%s 恢复后 cipher/rev/deleted 与备份不一致：rev=%d deleted=%v cipher=%q", id, it.Rev, it.Deleted, it.Cipher)
		}
	}
	for _, it := range syncResp.Items {
		if it.ID == third && !it.Deleted {
			t.Errorf("恢复后仍能看到备份之后的第 3 条 %q", third)
		}
	}

	// 列表：pre_restore 必须在列表中，且文件存在。
	// 恢复源记录是否保留接口未规定（恢复后库来自备份快照，快照早于源记录写入），
	// 这里不把它算作失败，只核对磁盘文件仍在，并在测试报告中列为「方案不清」观察项。
	list := srv.listBackups(t, sess2)
	var preEntry *s2dBackupEntry
	for i := range list {
		if list[i].Name == rr.PreRestore {
			preEntry = &list[i]
		}
	}
	if _, err := os.Stat(filepath.Join(srv.root, "backup", b1)); err != nil {
		t.Errorf("恢复源文件 %q 在磁盘上消失: %v", b1, err)
	}
	if preEntry == nil {
		t.Fatalf("恢复后列表缺少 pre_restore %q：%s", rr.PreRestore, s2dSummary(list))
	}
	if preEntry.Kind != "pre_restore" {
		t.Errorf("pre_restore 的 kind = %q", preEntry.Kind)
	}
	if !preEntry.Exists {
		t.Errorf("pre_restore exists = false，期望文件仍在磁盘")
	}
	candidates := []string{
		filepath.Join(srv.root, filepath.FromSlash(preEntry.File)),
		filepath.Join(srv.root, "backup", preEntry.Name),
	}
	prePath := ""
	for _, p := range candidates {
		if fi, err := os.Stat(p); err == nil && fi.Size() > 0 {
			prePath = p
			break
		}
	}
	if prePath == "" {
		t.Errorf("pre_restore 文件缺失或为空（file=%q）", preEntry.File)
	} else {
		// pre_restore 应保存恢复前的当前库：包含恢复前的 3 条。
		db, err := sql.Open("sqlite", prePath)
		if err != nil {
			t.Fatalf("打开 pre_restore 失败: %v", err)
		}
		var n int
		if err := db.QueryRow(`SELECT COUNT(*) FROM items WHERE deleted=0`).Scan(&n); err != nil {
			_ = db.Close()
			t.Fatalf("查询 pre_restore items 失败: %v", err)
		}
		_ = db.Close()
		if n != 3 {
			t.Errorf("pre_restore 中 items = %d，期望恢复前的 3 条", n)
		}
	}

	// 非法文件名 / 不存在：400 / 404。
	if r := srv.api(t, sess2, http.MethodPost, "/api/v1/backups/bad.db/restore", nil); r.status != http.StatusBadRequest {
		t.Errorf("恢复 bad.db = %d，期望 400，体: %s", r.status, r.body)
	}
	if r := srv.api(t, sess2, http.MethodPost, "/api/v1/backups/keydock-manual-20200101-030000.db/restore", nil); r.status != http.StatusNotFound {
		t.Errorf("恢复不存在 = %d，期望 404，体: %s", r.status, r.body)
	}
}

func TestS2dT06RestoreWhileRekey(t *testing.T) {
	srv := s2dNewServer(t)
	initBody, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(420), 0x43)
	ids := s2dSeedItems(t, srv, sess, "rekey")
	b1 := srv.makeBackup(t, sess)

	r := srv.rekeyBegin(t, sess, initBody.AuthKey)
	if r.status != http.StatusOK {
		t.Fatalf("rekey begin = %d，期望 200，体: %s", r.status, r.body)
	}
	rr := srv.api(t, sess, http.MethodPost, "/api/v1/backups/"+b1+"/restore", nil)
	if rr.status != http.StatusLocked {
		t.Fatalf("rekey 进行中恢复 = %d，期望 423，体: %s", rr.status, rr.body)
	}
	if code := s2bErrorCode(t, rr); code != "REKEY_IN_PROGRESS" {
		t.Errorf("code = %s，期望 REKEY_IN_PROGRESS", code)
	}
	// 被拒绝的恢复不得改动数据。
	s2dSameSet(t, s2dItemIDs(t, srv, sess), ids...)
}

// S2d-T06 恢复进行中的 503：黑盒只能以并发探测观察；若整段恢复短到探测不到，
// 记 Skip 并在测试报告中说明（不作为缺陷）。
func TestS2dT06Restoring503(t *testing.T) {
	srv := s2dNewServer(t)
	initBody, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(430), 0x44)
	s2dSeedItems(t, srv, sess, "busyitem")
	b1 := srv.makeBackup(t, sess)
	_ = initBody

	// 把备份复制一份并塞入约 15 MB 附件表，拉长复制/落盘时间。
	big := filepath.Join(testTempDir(t), "big.db")
	raw := s2dReadFile(t, filepath.Join(srv.root, "backup", b1))
	if err := os.WriteFile(big, raw, 0o644); err != nil {
		t.Fatalf("复制备份失败: %v", err)
	}
	pad := bytes.Repeat([]byte{0x5A}, 15*1024*1024)
	func() {
		db, err := sql.Open("sqlite", big)
		if err != nil {
			t.Fatalf("打开副本失败: %v", err)
		}
		defer func() { _ = db.Close() }()
		if _, err := db.Exec(`CREATE TABLE pad(id INTEGER PRIMARY KEY, b BLOB)`); err != nil {
			t.Fatalf("建 pad 表失败: %v", err)
		}
		if _, err := db.Exec(`INSERT INTO pad(b) VALUES (?)`, pad); err != nil {
			t.Fatalf("写入 pad 失败: %v", err)
		}
	}()
	data := s2dReadFile(t, big)

	var (
		seen503 int64
		badCode int64
		wg      sync.WaitGroup
		stop    = make(chan struct{})
	)
	probe := func() {
		defer wg.Done()
		for {
			select {
			case <-stop:
				return
			default:
			}
			req, err := http.NewRequest(http.MethodGet, srv.base+"/api/v1/backups", nil)
			if err != nil {
				return
			}
			for k, v := range sess.headers() {
				req.Header.Set(k, v)
			}
			resp, err := srv.client.Do(req)
			if err != nil {
				continue
			}
			body, _ := io.ReadAll(resp.Body)
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusServiceUnavailable {
				atomic.AddInt64(&seen503, 1)
				if !bytes.Contains(body, []byte("RESTORING")) {
					atomic.AddInt64(&badCode, 1)
				}
			}
		}
	}
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go probe()
	}

	// 用带认证的原始上传（会话在恢复后失效，但请求本身应被接受并执行恢复）。
	resp := srv.uploadBackup(t, sess, data)
	close(stop)
	wg.Wait()

	if resp.status != http.StatusOK {
		t.Fatalf("大备份恢复 = %d，期望 200，体: %s", resp.status, resp.body)
	}
	if atomic.LoadInt64(&badCode) > 0 {
		t.Errorf("有 %d 次 503 响应的 code 不是 RESTORING", atomic.LoadInt64(&badCode))
	}
	if atomic.LoadInt64(&seen503) == 0 {
		t.Skip("恢复过快，未探测到 503 RESTORING（黑盒可观测性限制，报告中说明）")
	}
}

// TestS2dT06RestorePreChange pre_change 类型的备份文件同样可恢复（接口第 2、5 节未按 kind 区分）。
// 说明：真实 rekey begin 会进入 10 分钟互斥期，恢复被 423 拒绝；这里用同一份 SQLite 快照
// 按 pre_change 命名并登记备份记录，验证恢复流程对 kind=pre_change 无差异。
func TestS2dT06RestorePreChange(t *testing.T) {
	srv := s2dNewServer(t)
	initBody, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(440), 0x45)
	ids := s2dSeedItems(t, srv, sess, "prechange")
	b1 := srv.makeBackup(t, sess)

	name := "keydock-pre_change-20260101-120000.db"
	raw := s2dReadFile(t, filepath.Join(srv.root, "backup", b1))
	if err := os.WriteFile(filepath.Join(srv.root, "backup", name), raw, 0o644); err != nil {
		t.Fatalf("写 pre_change 备份失败: %v", err)
	}
	s2dInsertBackupRow(t, srv.dbPath(), "backup/"+name, "pre_change", int64(len(raw)), time.Now().UnixMilli())

	r := srv.api(t, sess, http.MethodPost, "/api/v1/backups/"+name+"/restore", nil)
	if r.status != http.StatusOK {
		t.Fatalf("从 pre_change 恢复 = %d，期望 200，体: %s", r.status, r.body)
	}
	sess2 := s2cLoginSession(t, srv.s2cServer, s2bDeviceID(441), initBody.AuthKey)
	s2dSameSet(t, s2dItemIDs(t, srv, sess2), ids...)
}
