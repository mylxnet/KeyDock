// Package store 封装 SQLite 存储：打开/迁移/完整性检查，以及各业务表的读写。
package store

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite" // 纯 Go SQLite 驱动
)

// 存储层通用错误，均可用 errors.Is 判断。
var (
	// ErrCorrupt 表示数据库文件损坏。
	ErrCorrupt = errors.New("store: database corrupt")
	// ErrNotWritable 表示数据目录不可写。
	ErrNotWritable = errors.New("store: directory not writable")
	// ErrNotFound 表示目标记录不存在（或会话已过期）。
	ErrNotFound = errors.New("store: not found")
	// ErrInvalid 表示参数非法。
	ErrInvalid = errors.New("store: invalid argument")
	// ErrMigrate 表示迁移失败（已回滚，数据库保持迁移前结构）。
	ErrMigrate = errors.New("store: migration failed")
	// ErrSchemaMismatch 表示实际表结构与期望不一致。
	ErrSchemaMismatch = errors.New("store: schema mismatch")
)

// writableProbeName 为可写性探测文件名。
const writableProbeName = ".kd_write_test"

// CheckWritable 在 dir 下创建并删除探测文件，确认目录可写。
// 失败返回包装了 ErrNotWritable 的错误，错误信息含目录路径。
func CheckWritable(dir string) error {
	path := filepath.Join(dir, writableProbeName)
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return fmt.Errorf("%w: %s: %v", ErrNotWritable, dir, err)
	}
	if _, err := f.Write([]byte("keydock-write-test")); err != nil {
		_ = f.Close()
		_ = os.Remove(path)
		return fmt.Errorf("%w: %s: %v", ErrNotWritable, dir, err)
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(path)
		return fmt.Errorf("%w: %s: %v", ErrNotWritable, dir, err)
	}
	if err := os.Remove(path); err != nil {
		return fmt.Errorf("%w: %s: 删除探测文件失败: %v", ErrNotWritable, dir, err)
	}
	return nil
}

// CurrentSchemaVersion 为当前程序支持的 schema 版本（恢复备份时用于版本校验）。
const CurrentSchemaVersion = 2

// schemaVersion 为当前阶段使用的 schema 版本。
const schemaVersion = CurrentSchemaVersion

// Options 为 OpenWith 的可注入项。
type Options struct {
	Now func() time.Time // 可注入时钟，默认 time.Now
}

// Store 为数据库句柄封装。
type Store struct {
	db   *sql.DB
	path string
	now  func() time.Time
}

// migrationV1 返回阶段 0 的建表语句（PROJECT.md 第 4 节的 vault 与 settings）。
// 不使用 IF NOT EXISTS：同名对象已存在时迁移失败并整事务回滚（D-2a-AQ1）。
var migrationV1 = []string{
	`CREATE TABLE vault(
		id INTEGER PRIMARY KEY CHECK(id=1),
		kdf_salt BLOB,
		kdf_iter INT,
		server_salt BLOB,
		auth_hash BLOB,
		wrapped_vk TEXT,
		rk_salt BLOB,
		rk_auth_hash BLOB,
		wrapped_vk_rk TEXT,
		vault_version INT,
		schema_version INT,
		created_at INT
	)`,
	`CREATE TABLE settings(
		key TEXT PRIMARY KEY,
		value TEXT
	)`,
}

// migrationV2 为阶段 2a 新增的 8 张表与 4 个索引（PROJECT.md 第 4 节）。
var migrationV2 = []string{
	`CREATE TABLE items(
		id TEXT PRIMARY KEY,
		cipher TEXT,
		rev INT,
		updated_at INT,
		server_at INT,
		deleted INT DEFAULT 0,
		deleted_at INT
	)`,
	`CREATE INDEX idx_items_server_at ON items(server_at)`,
	`CREATE TABLE item_history(
		id INTEGER PRIMARY KEY,
		item_id TEXT,
		cipher TEXT,
		rev INT,
		updated_at INT,
		replaced_at INT,
		reason TEXT
	)`,
	`CREATE INDEX idx_history_item ON item_history(item_id, replaced_at)`,
	`CREATE TABLE groups(
		id TEXT PRIMARY KEY,
		cipher TEXT,
		sort INT,
		updated_at INT,
		server_at INT,
		deleted INT DEFAULT 0
	)`,
	`CREATE TABLE never_save(
		id TEXT PRIMARY KEY,
		cipher TEXT,
		server_at INT,
		deleted INT DEFAULT 0
	)`,
	`CREATE TABLE devices(
		id TEXT PRIMARY KEY,
		name TEXT,
		kind TEXT,
		first_at INT,
		last_at INT,
		last_ip TEXT
	)`,
	`CREATE TABLE sessions(
		token_hash BLOB PRIMARY KEY,
		device_id TEXT,
		created_at INT,
		expires_at INT
	)`,
	`CREATE INDEX idx_sessions_device ON sessions(device_id)`,
	`CREATE TABLE unlock_log(
		id INTEGER PRIMARY KEY,
		device_id TEXT,
		at INT,
		ip TEXT,
		result TEXT
	)`,
	`CREATE INDEX idx_unlock_device ON unlock_log(device_id, at)`,
	`CREATE TABLE backups(
		file TEXT PRIMARY KEY,
		kind TEXT,
		size INT,
		created_at INT
	)`,
}

// Open 打开（不存在则创建）SQLite 文件，等价于 OpenWith(path, Options{})。
func Open(path string) (*Store, error) {
	return OpenWith(path, Options{})
}

// OpenWith 打开（不存在则创建）SQLite 文件，目录不存在时创建；
// 启用 WAL 与 foreign_keys；执行迁移；执行 PRAGMA integrity_check，失败返回 ErrCorrupt。
func OpenWith(path string, opt Options) (*Store, error) {
	if strings.TrimSpace(path) == "" {
		return nil, errors.New("store: 数据库路径不能为空")
	}
	now := opt.Now
	if now == nil {
		now = time.Now
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, fmt.Errorf("store: 创建数据库目录失败: %w", err)
	}

	db, err := openRaw(path)
	if err != nil {
		return nil, err
	}
	if err := migrate(db, now); err != nil {
		_ = db.Close()
		return nil, err
	}

	st := &Store{db: db, path: path, now: now}
	// 迁移后逐表核对列名；结构不符时拒绝启动，避免带着错误结构运行（D-2a-AQ1）。
	if err := st.VerifySchema(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return st, nil
}

// openRaw 打开 SQLite 文件并完成完整性检查与基础 PRAGMA 设置（不执行迁移）。
func openRaw(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, fmt.Errorf("store: 打开数据库失败: %w", err)
	}
	// 单连接可确保 PRAGMA 在整个生命周期内生效。
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	// 先做完整性检查：损坏文件在这里会报错。
	var integrity string
	if err := db.QueryRow("PRAGMA integrity_check").Scan(&integrity); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("%w: %v", ErrCorrupt, err)
	}
	if !strings.EqualFold(strings.TrimSpace(integrity), "ok") {
		_ = db.Close()
		return nil, fmt.Errorf("%w: %s", ErrCorrupt, integrity)
	}

	// 启用 WAL，并让外键检查保持开启。
	var journalMode string
	if err := db.QueryRow("PRAGMA journal_mode = WAL").Scan(&journalMode); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("store: 启用 WAL 失败: %w", err)
	}
	if _, err := db.Exec("PRAGMA foreign_keys = ON"); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("store: 启用 foreign_keys 失败: %w", err)
	}
	if _, err := db.Exec("PRAGMA busy_timeout = 5000"); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("store: 设置 busy_timeout 失败: %w", err)
	}
	return db, nil
}

// migrate 在一个事务内执行到当前 schema 版本的迁移，可重复执行。
// 任一语句失败都会回滚，数据库保持迁移前的版本，并返回包装 ErrMigrate 的错误。
func migrate(db *sql.DB, now func() time.Time) error {
	tx, err := db.Begin()
	if err != nil {
		return fmt.Errorf("%w: 开始迁移事务失败: %v", ErrMigrate, err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations(
		version INTEGER PRIMARY KEY,
		applied_at INT NOT NULL
	)`); err != nil {
		return fmt.Errorf("%w: 创建 schema_migrations 失败: %v", ErrMigrate, err)
	}

	var current int
	if err := tx.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&current); err != nil {
		return fmt.Errorf("%w: 读取 schema 版本失败: %v", ErrMigrate, err)
	}

	// 兼容早期只含 version 列的 schema_migrations 文件（本项目阶段 1 含 applied_at）。
	hasAppliedAt, err := migrationHasColumn(tx, "schema_migrations", "applied_at")
	if err != nil {
		return fmt.Errorf("%w: %v", ErrMigrate, err)
	}
	record := func(version int) error {
		if hasAppliedAt {
			_, err := tx.Exec(`INSERT INTO schema_migrations(version, applied_at) VALUES(?, ?)`, version, now().UnixMilli())
			return err
		}
		_, err := tx.Exec(`INSERT INTO schema_migrations(version) VALUES(?)`, version)
		return err
	}

	if current < 1 {
		for _, ddl := range migrationV1 {
			if _, err := tx.Exec(ddl); err != nil {
				return fmt.Errorf("%w: 执行 v1 迁移失败: %v", ErrMigrate, err)
			}
		}
		if err := record(1); err != nil {
			return fmt.Errorf("%w: 记录 v1 迁移失败: %v", ErrMigrate, err)
		}
	}

	if current < 2 {
		for _, ddl := range migrationV2 {
			if _, err := tx.Exec(ddl); err != nil {
				return fmt.Errorf("%w: 执行 v2 迁移失败: %v", ErrMigrate, err)
			}
		}
		if err := record(2); err != nil {
			return fmt.Errorf("%w: 记录 v2 迁移失败: %v", ErrMigrate, err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("%w: 提交迁移事务失败: %v", ErrMigrate, err)
	}
	return nil
}

// expectedTable 描述一张表期望的列集合。
type expectedTable struct {
	name string
	cols []string
}

// expectedTables 为 schema 2 的全部业务表与列（列名集合须完全一致）。
var expectedTables = []expectedTable{
	{"vault", []string{"id", "kdf_salt", "kdf_iter", "server_salt", "auth_hash", "wrapped_vk",
		"rk_salt", "rk_auth_hash", "wrapped_vk_rk", "vault_version", "schema_version", "created_at"}},
	{"settings", []string{"key", "value"}},
	{"items", []string{"id", "cipher", "rev", "updated_at", "server_at", "deleted", "deleted_at"}},
	{"item_history", []string{"id", "item_id", "cipher", "rev", "updated_at", "replaced_at", "reason"}},
	{"groups", []string{"id", "cipher", "sort", "updated_at", "server_at", "deleted"}},
	{"never_save", []string{"id", "cipher", "server_at", "deleted"}},
	{"devices", []string{"id", "name", "kind", "first_at", "last_at", "last_ip"}},
	{"sessions", []string{"token_hash", "device_id", "created_at", "expires_at"}},
	{"unlock_log", []string{"id", "device_id", "at", "ip", "result"}},
	{"backups", []string{"file", "kind", "size", "created_at"}},
}

// VerifySchema 按期望列名逐表核对（PRAGMA table_info，列名集合须完全一致）。
// 缺表、多列、少列或列名不符均返回包装 ErrSchemaMismatch 的错误，信息含表名与差异。
func (s *Store) VerifySchema() error {
	for _, t := range expectedTables {
		got, err := s.tableColumns(t.name)
		if err != nil {
			return fmt.Errorf("%w: 读取表 %s 结构失败: %v", ErrSchemaMismatch, t.name, err)
		}
		if diff := diffColumns(t.cols, got); diff != "" {
			return fmt.Errorf("%w: 表 %s %s", ErrSchemaMismatch, t.name, diff)
		}
	}

	// schema_migrations 兼容仅有 version 列的旧库；存在 applied_at 时也须是本项目的结构。
	got, err := s.tableColumns("schema_migrations")
	if err != nil {
		return fmt.Errorf("%w: 读取表 schema_migrations 结构失败: %v", ErrSchemaMismatch, err)
	}
	hasVersion, extra := false, []string(nil)
	for _, c := range got {
		switch c {
		case "version":
			hasVersion = true
		case "applied_at":
			// 旧库可能没有该列，存在时接受。
		default:
			extra = append(extra, c)
		}
	}
	if !hasVersion || len(extra) > 0 {
		return fmt.Errorf("%w: 表 schema_migrations 列不符: 期望含 version（可选 applied_at），实际 %v", ErrSchemaMismatch, got)
	}
	return nil
}

// tableColumns 返回表的列名列表（保持 PRAGMA 顺序）；表不存在时返回空列表。
func (s *Store) tableColumns(table string) ([]string, error) {
	rows, err := s.db.Query("PRAGMA table_info(" + table + ")")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()

	var cols []string
	for rows.Next() {
		var cid, notNull, pk int
		var name, typ string
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &typ, &notNull, &dflt, &pk); err != nil {
			return nil, err
		}
		cols = append(cols, name)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return cols, nil
}

// diffColumns 比较期望与实际列集合，一致时返回空串，否则返回中文差异描述。
func diffColumns(want, got []string) string {
	wantSet := make(map[string]bool, len(want))
	gotSet := make(map[string]bool, len(got))
	for _, c := range want {
		wantSet[c] = true
	}
	for _, c := range got {
		gotSet[c] = true
	}
	var missing, extra []string
	for _, c := range want {
		if !gotSet[c] {
			missing = append(missing, c)
		}
	}
	for _, c := range got {
		if !wantSet[c] {
			extra = append(extra, c)
		}
	}
	if len(missing) == 0 && len(extra) == 0 {
		return ""
	}
	return fmt.Sprintf("列不符：缺少 %v，多出 %v（期望 %v，实际 %v）", missing, extra, want, got)
}

// migrationHasColumn 判断指定表是否包含某列（在迁移事务内使用）。
func migrationHasColumn(tx *sql.Tx, table, column string) (bool, error) {
	rows, err := tx.Query("PRAGMA table_info(" + table + ")")
	if err != nil {
		return false, fmt.Errorf("store: 读取 %s 表结构失败: %w", table, err)
	}
	defer func() { _ = rows.Close() }()

	for rows.Next() {
		var cid, notNull, pk int
		var name, typ string
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &typ, &notNull, &dflt, &pk); err != nil {
			return false, fmt.Errorf("store: 扫描 %s 表结构失败: %w", table, err)
		}
		if strings.EqualFold(name, column) {
			return true, nil
		}
	}
	if err := rows.Err(); err != nil {
		return false, fmt.Errorf("store: 遍历 %s 表结构失败: %w", table, err)
	}
	return false, nil
}

// Close 关闭数据库。
func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

// SchemaVersion 返回当前 schema 版本，阶段 2a 为 2。
func (s *Store) SchemaVersion() (int, error) {
	var v int
	if err := s.db.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&v); err != nil {
		return 0, fmt.Errorf("store: 读取 schema 版本失败: %w", err)
	}
	return v, nil
}

// Ping 检查数据库可用。
func (s *Store) Ping() error {
	return s.db.Ping()
}

// Inited 返回 vault 表是否已有数据（即是否已完成初始化）。
func (s *Store) Inited() (bool, error) {
	var n int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM vault`).Scan(&n); err != nil {
		return false, fmt.Errorf("store: 查询 vault 失败: %w", err)
	}
	return n > 0, nil
}
