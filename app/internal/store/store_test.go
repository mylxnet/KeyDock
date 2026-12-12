package store

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOpenCreatesFileAndSchema(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "nested", "deeper", "keydock.db")

	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open 失败: %v", err)
	}
	defer s.Close()

	if _, err := os.Stat(path); err != nil {
		t.Fatalf("数据库文件未创建: %v", err)
	}
	if v, err := s.SchemaVersion(); err != nil || v != 2 {
		t.Fatalf("SchemaVersion = %d, err=%v, want 2", v, err)
	}
	if err := s.Ping(); err != nil {
		t.Fatalf("Ping 失败: %v", err)
	}
	inited, err := s.Inited()
	if err != nil {
		t.Fatalf("Inited 失败: %v", err)
	}
	if inited {
		t.Fatal("新库不应为已初始化")
	}

	// 10 张业务/元数据表都应存在。
	for _, name := range []string{
		"schema_migrations", "vault", "settings", "items", "item_history", "groups",
		"never_save", "devices", "sessions", "unlock_log", "backups",
	} {
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?`, name).Scan(&n); err != nil {
			t.Fatalf("查询表 %s 失败: %v", name, err)
		}
		if n != 1 {
			t.Fatalf("表 %s 不存在", name)
		}
	}
	// 4 个索引都应存在。
	for _, name := range []string{"idx_items_server_at", "idx_history_item", "idx_unlock_device", "idx_sessions_device"} {
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name=?`, name).Scan(&n); err != nil {
			t.Fatalf("查询索引 %s 失败: %v", name, err)
		}
		if n != 1 {
			t.Fatalf("索引 %s 不存在", name)
		}
	}
}

// TestOpenMigratesFromV1 用阶段 1 的 schema 1 数据库文件验证自动升级且数据保留。
func TestOpenMigratesFromV1(t *testing.T) {
	path := filepath.Join(t.TempDir(), "schema1.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("构造 schema 1 数据库失败: %v", err)
	}
	stmts := []string{
		`CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at INT NOT NULL)`,
		`INSERT INTO schema_migrations(version, applied_at) VALUES(1, 1700000000000)`,
		`CREATE TABLE vault(id INTEGER PRIMARY KEY CHECK(id=1), kdf_salt BLOB, kdf_iter INT,
			server_salt BLOB, auth_hash BLOB, wrapped_vk TEXT, rk_salt BLOB, rk_auth_hash BLOB,
			wrapped_vk_rk TEXT, vault_version INT, schema_version INT, created_at INT)`,
		`INSERT INTO vault(id, kdf_iter, wrapped_vk, vault_version, schema_version, created_at)
			VALUES(1, 100000, 'old-vk', 1, 1, 1700000000123)`,
		`CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)`,
		`INSERT INTO settings(key, value) VALUES('keep_me', 'yes')`,
	}
	for _, stmt := range stmts {
		if _, err := db.Exec(stmt); err != nil {
			_ = db.Close()
			t.Fatalf("执行 %q 失败: %v", stmt, err)
		}
	}
	if err := db.Close(); err != nil {
		t.Fatalf("关闭 schema 1 数据库失败: %v", err)
	}

	s, err := Open(path)
	if err != nil {
		t.Fatalf("升级 schema 1 失败: %v", err)
	}
	defer s.Close()

	if v, err := s.SchemaVersion(); err != nil || v != 2 {
		t.Fatalf("升级后 SchemaVersion = %d, err=%v, want 2", v, err)
	}
	// 旧数据保留。
	var wrapped string
	if err := s.db.QueryRow(`SELECT wrapped_vk FROM vault WHERE id=1`).Scan(&wrapped); err != nil {
		t.Fatalf("读取旧 vault 失败: %v", err)
	}
	if wrapped != "old-vk" {
		t.Fatalf("旧 vault 数据被改变: %q", wrapped)
	}
	var keep string
	if err := s.db.QueryRow(`SELECT value FROM settings WHERE key='keep_me'`).Scan(&keep); err != nil {
		t.Fatalf("读取旧 settings 失败: %v", err)
	}
	if keep != "yes" {
		t.Fatalf("旧 settings 数据被改变: %q", keep)
	}
	// 迁移记录为 1、2 两条。
	var n int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM schema_migrations`).Scan(&n); err != nil {
		t.Fatalf("读取 schema_migrations 失败: %v", err)
	}
	if n != 2 {
		t.Fatalf("schema_migrations 记录数 = %d, want 2", n)
	}
	// 新表可写入。
	if _, err := s.db.Exec(`INSERT INTO items(id) VALUES('probe')`); err != nil {
		t.Fatalf("升级后的 items 表不可写: %v", err)
	}
}

// TestOpenMigratesFromMinimalMigrations 验证 schema_migrations 只有 version 列时也能升级。
func TestOpenMigratesFromMinimalMigrations(t *testing.T) {
	path := filepath.Join(t.TempDir(), "minimal.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("构造数据库失败: %v", err)
	}
	stmts := []string{
		`CREATE TABLE schema_migrations(version INTEGER NOT NULL)`,
		`INSERT INTO schema_migrations(version) VALUES(1)`,
		`CREATE TABLE vault(id INTEGER PRIMARY KEY CHECK(id=1), kdf_salt BLOB, kdf_iter INT,
			server_salt BLOB, auth_hash BLOB, wrapped_vk TEXT, rk_salt BLOB, rk_auth_hash BLOB,
			wrapped_vk_rk TEXT, vault_version INT, schema_version INT, created_at INT)`,
		`CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)`,
		`INSERT INTO settings(key, value) VALUES('probe', 'kept')`,
	}
	for _, stmt := range stmts {
		if _, err := db.Exec(stmt); err != nil {
			_ = db.Close()
			t.Fatalf("执行 %q 失败: %v", stmt, err)
		}
	}
	if err := db.Close(); err != nil {
		t.Fatalf("关闭数据库失败: %v", err)
	}

	s, err := Open(path)
	if err != nil {
		t.Fatalf("升级失败: %v", err)
	}
	defer s.Close()
	if v, err := s.SchemaVersion(); err != nil || v != 2 {
		t.Fatalf("升级后 SchemaVersion = %d, err=%v, want 2", v, err)
	}
	if v, ok, err := s.GetSetting("probe"); err != nil || !ok || v != "kept" {
		t.Fatalf("旧数据丢失: %q,%v,%v", v, ok, err)
	}
}

func TestOpenIdempotent(t *testing.T) {
	path := filepath.Join(t.TempDir(), "keydock.db")

	s1, err := Open(path)
	if err != nil {
		t.Fatalf("第一次 Open 失败: %v", err)
	}
	if err := s1.Close(); err != nil {
		t.Fatalf("Close 失败: %v", err)
	}

	s2, err := Open(path)
	if err != nil {
		t.Fatalf("第二次 Open 失败: %v", err)
	}
	defer s2.Close()
	if v, err := s2.SchemaVersion(); err != nil || v != 2 {
		t.Fatalf("重复打开后 SchemaVersion = %d, err=%v", v, err)
	}
}

func TestOpenCorrupt(t *testing.T) {
	path := filepath.Join(t.TempDir(), "corrupt.db")
	if err := os.WriteFile(path, []byte("this is definitely not a sqlite database file, just random bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := Open(path)
	if err == nil {
		t.Fatal("损坏文件应返回错误")
	}
	if !errors.Is(err, ErrCorrupt) {
		t.Fatalf("错误应为 ErrCorrupt，实际: %v", err)
	}
}

// TestOpenRejectsConflictingTable 复现 D-2a-AQ1：预置同名错误结构表时迁移失败并回滚。
func TestOpenRejectsConflictingTable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "conflict.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("构造数据库失败: %v", err)
	}
	if _, err := db.Exec(`CREATE TABLE devices(x INT)`); err != nil {
		_ = db.Close()
		t.Fatalf("预置冲突表失败: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("关闭数据库失败: %v", err)
	}

	_, err = Open(path)
	if err == nil {
		t.Fatal("同名错误结构表应导致 Open 失败")
	}
	if !errors.Is(err, ErrMigrate) {
		t.Fatalf("错误应为 ErrMigrate，实际: %v", err)
	}

	// 迁移已整体回滚：schema_migrations 与其他表都不应留下。
	db, err = sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("重新打开数据库失败: %v", err)
	}
	defer func() { _ = db.Close() }()
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('schema_migrations','vault','settings')`).Scan(&n); err != nil {
		t.Fatalf("查询表失败: %v", err)
	}
	if n != 0 {
		t.Fatalf("迁移回滚后不应残留迁移创建的表，实际 %d 张", n)
	}
	// 预置表保持原结构（schema 未变）。
	var cols int
	if err := db.QueryRow(`SELECT COUNT(*) FROM pragma_table_info('devices')`).Scan(&cols); err != nil {
		t.Fatalf("读取 devices 结构失败: %v", err)
	}
	if cols != 1 {
		t.Fatalf("devices 列数 = %d, want 1", cols)
	}
}

// TestOpenSchemaMismatch 验证 schema 版本已是最新但表结构不符时返回 ErrSchemaMismatch。
func TestOpenSchemaMismatch(t *testing.T) {
	path := filepath.Join(t.TempDir(), "mismatch.db")
	s, err := Open(path)
	if err != nil {
		t.Fatalf("首次 Open 失败: %v", err)
	}
	if err := s.Close(); err != nil {
		t.Fatalf("Close 失败: %v", err)
	}

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开数据库失败: %v", err)
	}
	if _, err := db.Exec(`ALTER TABLE devices ADD COLUMN extra TEXT`); err != nil {
		_ = db.Close()
		t.Fatalf("修改表结构失败: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("关闭数据库失败: %v", err)
	}

	_, err = Open(path)
	if err == nil {
		t.Fatal("列名不符应导致 Open 失败")
	}
	if !errors.Is(err, ErrSchemaMismatch) {
		t.Fatalf("错误应为 ErrSchemaMismatch，实际: %v", err)
	}
	if !strings.Contains(err.Error(), "devices") {
		t.Fatalf("错误信息应含表名 devices，实际: %v", err)
	}
}

// TestOpenSchemaMissingTable 验证缺表时返回 ErrSchemaMismatch。
func TestOpenSchemaMissingTable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "missing.db")
	s, err := Open(path)
	if err != nil {
		t.Fatalf("首次 Open 失败: %v", err)
	}
	if err := s.Close(); err != nil {
		t.Fatalf("Close 失败: %v", err)
	}

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开数据库失败: %v", err)
	}
	if _, err := db.Exec(`DROP TABLE unlock_log`); err != nil {
		_ = db.Close()
		t.Fatalf("删除表失败: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("关闭数据库失败: %v", err)
	}

	_, err = Open(path)
	if err == nil {
		t.Fatal("缺表应导致 Open 失败")
	}
	if !errors.Is(err, ErrSchemaMismatch) {
		t.Fatalf("错误应为 ErrSchemaMismatch，实际: %v", err)
	}
	if !strings.Contains(err.Error(), "unlock_log") {
		t.Fatalf("错误信息应含表名 unlock_log，实际: %v", err)
	}
}

func TestCheckWritableOK(t *testing.T) {
	dir := t.TempDir()
	if err := CheckWritable(dir); err != nil {
		t.Fatalf("可写目录应成功，实际: %v", err)
	}
	// 探测文件不应残留。
	if _, err := os.Stat(filepath.Join(dir, writableProbeName)); !os.IsNotExist(err) {
		t.Fatalf("探测文件应被删除，stat err=%v", err)
	}
}

func TestCheckWritableFail(t *testing.T) {
	var dir string
	if os.Geteuid() == 0 {
		// root 下 chmod 0555 不生效，改为让 dir 指向一个普通文件制造失败。
		f := filepath.Join(t.TempDir(), "not-a-dir")
		if err := os.WriteFile(f, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		dir = f
	} else {
		dir = t.TempDir()
		if err := os.Chmod(dir, 0o555); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	}

	err := CheckWritable(dir)
	if err == nil {
		t.Fatal("不可写目录应返回错误")
	}
	if !errors.Is(err, ErrNotWritable) {
		t.Fatalf("错误应为 ErrNotWritable，实际: %v", err)
	}
	if !strings.Contains(err.Error(), dir) {
		t.Fatalf("错误信息应含目录路径 %q，实际: %v", dir, err)
	}
}
