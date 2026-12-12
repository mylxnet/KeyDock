package blackbox

// 阶段 2b 迁移缺陷修复黑盒测试（S2b-T01 / 接口第 0 节）。
// 只依据 doc/tasks/stage2b_interfaces.md 与 doc/PROJECT.md 第 4 节，
// 不查看 app/ 下实现与编码 Agent 的单元测试。

import (
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	_ "modernc.org/sqlite"

	"keydock/internal/store"
)

// s2bWriteSchema1 构造阶段 1 的 schema 1 库；extra 中的语句在版本记录之后执行。
func s2bWriteSchema1(t *testing.T, path string, extra ...string) {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("创建 schema 1 库失败: %v", err)
	}
	stmts := []string{
		`CREATE TABLE vault(id INTEGER PRIMARY KEY CHECK(id=1), kdf_salt BLOB, kdf_iter INT,
			server_salt BLOB, auth_hash BLOB, wrapped_vk TEXT,
			rk_salt BLOB, rk_auth_hash BLOB, wrapped_vk_rk TEXT,
			vault_version INT, schema_version INT, created_at INT)`,
		`CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)`,
		`CREATE TABLE schema_migrations(version INTEGER NOT NULL)`,
		`INSERT INTO schema_migrations(version) VALUES (1)`,
	}
	stmts = append(stmts, extra...)
	for _, stmt := range stmts {
		if _, err := db.Exec(stmt); err != nil {
			_ = db.Close()
			t.Fatalf("构造 schema 1 库失败 (%s): %v", stmt, err)
		}
	}
	if err := db.Close(); err != nil {
		t.Fatalf("关闭 schema 1 库失败: %v", err)
	}
}

// s2bQueryInt 直接查库取单个整数，用于核对迁移失败后数据库保持原状。
func s2bQueryInt(t *testing.T, path, query string, args ...any) int {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库文件失败: %v", err)
	}
	defer func() { _ = db.Close() }()
	var n int
	if err := db.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatalf("查询 %q 失败: %v", query, err)
	}
	return n
}

// S2b-T01 预置同名错误结构表：Open 必须失败并包装 ErrMigrate，且数据库保持 schema 1。
func TestS2bT01DirtyTableMigrationFails(t *testing.T) {
	path := filepath.Join(testTempDir(t), "dirty.db")
	// items 已存在但列不对，迁移中的 CREATE TABLE / CREATE INDEX 都应失败。
	s2bWriteSchema1(t, path, `CREATE TABLE items(id TEXT PRIMARY KEY)`)

	_, err := store.Open(path)
	if err == nil {
		t.Fatalf("存在同名错误结构表时 Open 应失败，实际成功")
	}
	if !errors.Is(err, store.ErrMigrate) {
		t.Fatalf("Open 错误未包装 ErrMigrate: %v", err)
	}

	if ver := s2bQueryInt(t, path, `SELECT MAX(version) FROM schema_migrations`); ver != 1 {
		t.Errorf("迁移失败后 schema_migrations 版本 = %d，期望回滚到 1", ver)
	}
	tables := sqliteMasterNames(t, path, "table")
	for _, name := range []string{"devices", "sessions", "unlock_log", "backups", "item_history", "groups", "never_save"} {
		if tables[name] {
			t.Errorf("迁移失败后不应出现新表 %s（说明事务未回滚）", name)
		}
	}
	colsDB, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库文件失败: %v", err)
	}
	cols := tableColumns(t, colsDB, "items")
	_ = colsDB.Close()
	if len(cols) != 1 || !cols["id"] {
		t.Errorf("迁移失败后 items 表结构被改动，实际列集合: %v", cols)
	}
}

// S2b-T01 正常新库与 schema 1 升级均通过，VerifySchema 无差异。
func TestS2bT01NormalUpgradeAndVerify(t *testing.T) {
	t.Run("新库", func(t *testing.T) {
		path := filepath.Join(testTempDir(t), "fresh.db")
		s, err := store.Open(path)
		if err != nil {
			t.Fatalf("Open 新库失败: %v", err)
		}
		defer func() { _ = s.Close() }()
		if err := s.VerifySchema(); err != nil {
			t.Errorf("新库 VerifySchema 应通过，实际: %v", err)
		}
	})

	t.Run("schema1升级", func(t *testing.T) {
		path := filepath.Join(testTempDir(t), "schema1.db")
		s2bWriteSchema1(t, path, `INSERT INTO settings(key, value) VALUES ('probe', 'kept')`)
		s, err := store.Open(path)
		if err != nil {
			t.Fatalf("Open 升级 schema 1 失败: %v", err)
		}
		defer func() { _ = s.Close() }()
		ver, err := s.SchemaVersion()
		if err != nil {
			t.Fatalf("SchemaVersion 失败: %v", err)
		}
		if ver != 2 {
			t.Errorf("升级后 SchemaVersion = %d，期望 2", ver)
		}
		if err := s.VerifySchema(); err != nil {
			t.Errorf("升级后 VerifySchema 应通过，实际: %v", err)
		}
		tables := sqliteMasterNames(t, path, "table")
		for _, name := range []string{"items", "item_history", "groups", "never_save", "devices", "sessions", "unlock_log", "backups"} {
			if !tables[name] {
				t.Errorf("升级后缺少表 %s", name)
			}
		}
	})
}

// S2b-T01 列名不符：VerifySchema 返回包装 ErrSchemaMismatch 的错误，信息含表名与差异。
func TestS2bT01SchemaMismatch(t *testing.T) {
	path := filepath.Join(testTempDir(t), "mismatch.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatalf("Open 新库失败: %v", err)
	}
	if err := s.Close(); err != nil {
		t.Fatalf("Close 失败: %v", err)
	}

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库文件失败: %v", err)
	}
	if _, err := db.Exec(`ALTER TABLE vault RENAME COLUMN created_at TO created_at_changed`); err != nil {
		_ = db.Close()
		t.Fatalf("改列名失败: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("关闭库文件失败: %v", err)
	}

	// 版本仍是 2，不会再迁移；Open 应在此后的结构核对中失败。
	_, err = store.Open(path)
	if err == nil {
		t.Fatalf("列名不符时 Open 应失败，实际成功")
	}
	if !errors.Is(err, store.ErrSchemaMismatch) {
		t.Fatalf("Open 错误未包装 ErrSchemaMismatch: %v", err)
	}
	if !strings.Contains(err.Error(), "vault") {
		t.Errorf("错误信息应含表名 vault，实际: %v", err)
	}
	if !strings.Contains(err.Error(), "created_at") {
		t.Errorf("错误信息应含列名差异 created_at，实际: %v", err)
	}
}

// S2b-T01 全新库但已存在同名表：schema 1 建表同样不得用 IF NOT EXISTS，
// Open 必须失败并包装 ErrMigrate，且不留下任何迁移记录。
func TestS2bT01FreshDBPreoccupiedTableFails(t *testing.T) {
	path := filepath.Join(testTempDir(t), "preoccupied.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("创建空库失败: %v", err)
	}
	if _, err := db.Exec(`CREATE TABLE vault(x INT)`); err != nil {
		_ = db.Close()
		t.Fatalf("预置 vault 表失败: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("关闭空库失败: %v", err)
	}

	_, err = store.Open(path)
	if err == nil {
		t.Fatalf("存在同名 vault 表时 Open 应失败，实际成功")
	}
	if !errors.Is(err, store.ErrMigrate) {
		t.Fatalf("Open 错误未包装 ErrMigrate: %v", err)
	}

	tables := sqliteMasterNames(t, path, "table")
	for _, name := range []string{"items", "devices", "sessions", "unlock_log", "settings", "schema_migrations"} {
		if tables[name] {
			t.Errorf("失败后不应留下表 %s（说明未回滚或用了 IF NOT EXISTS）", name)
		}
	}
	if n, ok := s2bTryQueryInt(t, path, `SELECT COUNT(*) FROM schema_migrations`); ok && n != 0 {
		t.Errorf("失败后 schema_migrations 仍有 %d 条记录", n)
	}
}

// s2bTryQueryInt 查询失败（如表不存在）时返回 ok=false，用于容忍回滚后的缺表状态。
func s2bTryQueryInt(t *testing.T, path, query string, args ...any) (int, bool) {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库文件失败: %v", err)
	}
	defer func() { _ = db.Close() }()
	var n int
	if err := db.QueryRow(query, args...).Scan(&n); err != nil {
		return 0, false
	}
	return n, true
}

// S2b-T01 VerifySchema 可直接调用：结构正常返回 nil，列不符返回 ErrSchemaMismatch。
func TestS2bT01VerifySchemaDirect(t *testing.T) {
	path := filepath.Join(testTempDir(t), "verify.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatalf("Open 新库失败: %v", err)
	}
	defer func() { _ = s.Close() }()

	if err := s.VerifySchema(); err != nil {
		t.Fatalf("结构正常时 VerifySchema = %v，期望 nil", err)
	}

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库文件失败: %v", err)
	}
	if _, err := db.Exec(`ALTER TABLE devices RENAME COLUMN last_ip TO last_ip_bad`); err != nil {
		_ = db.Close()
		t.Fatalf("改列名失败: %v", err)
	}
	_ = db.Close()

	err = s.VerifySchema()
	if err == nil {
		t.Fatalf("列名不符时 VerifySchema 应失败，实际 nil")
	}
	if !errors.Is(err, store.ErrSchemaMismatch) {
		t.Errorf("VerifySchema 错误未包装 ErrSchemaMismatch: %v", err)
	}
	if !strings.Contains(err.Error(), "devices") {
		t.Errorf("错误信息应含表名 devices，实际: %v", err)
	}
}
