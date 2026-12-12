package backup

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"keydock/internal/store"
)

func newRestoreEnv(t *testing.T) (*Service, *store.Store, string, time.Time) {
	t.Helper()
	root := t.TempDir()
	now := time.Date(2026, 12, 12, 12, 0, 0, 0, time.UTC)
	st, err := store.OpenWith(filepath.Join(root, "data", "keydock.db"), store.Options{Now: func() time.Time { return now }})
	if err != nil {
		t.Fatalf("打开测试库失败: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	if err := st.PutVault(&store.Vault{
		KdfSalt: []byte("1234567890abcdef"), KdfIter: 100000,
		ServerSalt: []byte("abcdef1234567890"), AuthHash: []byte("auth"),
		WrappedVK: "{}", RkSalt: []byte("fedcba0987654321"), RkAuthHash: []byte("rk"),
		WrappedVKRk: "{}", VaultVersion: 1, CreatedAt: now.UnixMilli(),
	}); err != nil {
		t.Fatalf("写入 vault 失败: %v", err)
	}
	svc := New(st, root, func() time.Time { return now }, nil)
	return svc, st, root, now
}

func putItem(t *testing.T, st *store.Store, id string) {
	t.Helper()
	if _, err := st.PutItemWithHistory(store.Item{
		ID: id, Cipher: "cipher", Rev: 1, UpdatedAt: time.Now().UnixMilli(),
	}, nil, "delete"); err != nil {
		t.Fatalf("写入条目 %s 失败: %v", id, err)
	}
}

func countItems(t *testing.T, st *store.Store) int {
	t.Helper()
	list, err := st.ItemsSince(0)
	if err != nil {
		t.Fatal(err)
	}
	return len(list)
}

func TestRestoreSuccessAndSessionsCleared(t *testing.T) {
	svc, st, root, _ := newRestoreEnv(t)
	putItem(t, st, "item_0001")
	if err := st.PutSession(store.Session{TokenHash: []byte{1}, DeviceID: "dev", CreatedAt: 1, ExpiresAt: 2}); err != nil {
		t.Fatal(err)
	}
	name, err := svc.Run(KindManual)
	if err != nil {
		t.Fatalf("生成备份失败: %v", err)
	}
	src := filepath.Join(root, "backup", name)

	// 备份后新增数据与令牌。
	putItem(t, st, "item_0002")
	if err := st.PutSession(store.Session{TokenHash: []byte{2}, DeviceID: "dev", CreatedAt: 1, ExpiresAt: 2}); err != nil {
		t.Fatal(err)
	}
	if n := countItems(t, st); n != 2 {
		t.Fatalf("恢复前条目数 = %d, want 2", n)
	}

	if err := svc.Restore(src); err != nil {
		t.Fatalf("恢复失败: %v", err)
	}
	if n := countItems(t, st); n != 1 {
		t.Fatalf("恢复后条目数 = %d, want 1", n)
	}
	if n, err := st.DeleteAllSessions(); err != nil || n != 0 {
		t.Fatalf("恢复后 sessions 应为空，实际 n=%d err=%v", n, err)
	}
	if svc.LastPreRestore() == "" {
		t.Fatal("LastPreRestore 不应为空")
	}
	prePath := filepath.Join(root, "backup", svc.LastPreRestore())
	if _, err := os.Stat(prePath); err != nil {
		t.Fatalf("pre_restore 文件不存在: %v", err)
	}
	list, err := st.ListBackups()
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, b := range list {
		if b.Kind == string(KindPreRestore) && filepath.Base(b.File) == svc.LastPreRestore() {
			found = true
		}
	}
	if !found {
		t.Fatal("恢复后的备份列表中应包含 pre_restore 记录")
	}
}

func TestRestorePreChangeBackup(t *testing.T) {
	svc, st, root, _ := newRestoreEnv(t)
	putItem(t, st, "item_0001")
	name, err := svc.Run(KindPreChange)
	if err != nil {
		t.Fatal(err)
	}
	putItem(t, st, "item_0002")
	if err := svc.Restore(filepath.Join(root, "backup", name)); err != nil {
		t.Fatalf("从 pre_change 备份恢复失败: %v", err)
	}
	if n := countItems(t, st); n != 1 {
		t.Fatalf("从 pre_change 恢复后条目数 = %d, want 1", n)
	}
}

func TestRestoreBadBackupsDoNotAffectData(t *testing.T) {
	svc, st, root, _ := newRestoreEnv(t)
	putItem(t, st, "item_0001")
	if _, err := svc.Run(KindManual); err != nil {
		t.Fatal(err)
	}
	putItem(t, st, "item_0002")
	before := countItems(t, st)

	flags := map[string]string{
		"随机字节":       "random.bin",
		"SQLite 头损坏": "corrupt.db",
		"无 vault 表":  "novault.db",
		"schema 过高":  "toohigh.db",
	}
	validName, err := svc.Run(KindManual)
	if err != nil {
		t.Fatal(err)
	}
	validPath := filepath.Join(root, "backup", validName)

	for label, name := range flags {
		path := filepath.Join(root, name)
		switch label {
		case "随机字节":
			if err := os.WriteFile(path, []byte("not a sqlite file at all"), 0o644); err != nil {
				t.Fatal(err)
			}
		case "SQLite 头损坏":
			buf := append([]byte(sqliteHeader), make([]byte, 4096)...)
			if err := os.WriteFile(path, buf, 0o644); err != nil {
				t.Fatal(err)
			}
		case "无 vault 表":
			createRawSQLite(t, path, `CREATE TABLE only_one(id INTEGER)`)
		case "schema 过高":
			if err := copyTestFile(validPath, path); err != nil {
				t.Fatal(err)
			}
			db, err := sql.Open("sqlite", path)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(`PRAGMA journal_mode = DELETE`); err != nil {
				_ = db.Close()
				t.Fatal(err)
			}
			if _, err := db.Exec(`INSERT INTO schema_migrations(version, applied_at) VALUES(99, 0)`); err != nil {
				_ = db.Close()
				t.Fatal(err)
			}
			if err := db.Close(); err != nil {
				t.Fatal(err)
			}
		}
		err := svc.Restore(path)
		if !errors.Is(err, ErrBadBackup) {
			t.Errorf("%s: Restore 应返回 ErrBadBackup，实际 %v", label, err)
		}
		if n := countItems(t, st); n != before {
			t.Fatalf("%s: 恢复失败后数据被改变：%d → %d", label, before, n)
		}
	}
}

func TestRestoreRollbackOnSchemaMismatch(t *testing.T) {
	svc, st, root, _ := newRestoreEnv(t)
	putItem(t, st, "item_0001")
	name, err := svc.Run(KindManual)
	if err != nil {
		t.Fatal(err)
	}
	// 复制一份合法备份并破坏表结构：能通过恢复前校验，但重新打开时 VerifySchema 失败。
	badPath := filepath.Join(root, "toohigh-structure.db")
	if err := copyTestFile(filepath.Join(root, "backup", name), badPath); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", badPath)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`PRAGMA journal_mode = DELETE`); err != nil {
		_ = db.Close()
		t.Fatal(err)
	}
	if _, err := db.Exec(`DROP TABLE items`); err != nil {
		_ = db.Close()
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	putItem(t, st, "item_0002")
	if err := svc.Restore(badPath); !errors.Is(err, ErrRestoreFailed) {
		t.Fatalf("结构不兼容的备份应返回 ErrRestoreFailed，实际 %v", err)
	}
	if n := countItems(t, st); n != 2 {
		t.Fatalf("回滚后条目数 = %d, want 2（数据不丢）", n)
	}
	if svc.LastPreRestore() != "" {
		t.Fatal("失败的恢复不应设置 LastPreRestore")
	}
	// 回滚后仍应补写 pre_restore 记录。
	list, err := st.ListBackups()
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, b := range list {
		if b.Kind == string(KindPreRestore) {
			found = true
		}
	}
	if !found {
		t.Fatal("回滚后应补写 pre_restore 记录")
	}
}

func copyTestFile(src, dst string) error {
	data, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return os.WriteFile(dst, data, 0o644)
}

func createRawSQLite(t *testing.T, path, ddl string) {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	if _, err := db.Exec(ddl); err != nil {
		t.Fatalf("执行 %q 失败: %v", ddl, err)
	}
}
