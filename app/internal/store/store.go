// Package store 封装 SQLite 存储：打开/迁移/完整性检查。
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

// ErrCorrupt 表示数据库文件损坏。
var ErrCorrupt = errors.New("store: database corrupt")

// ErrNotWritable 表示数据目录不可写。
var ErrNotWritable = errors.New("store: directory not writable")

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

// schemaVersion 为当前阶段使用的 schema 版本。
const schemaVersion = 1

// Store 为数据库句柄封装。
type Store struct {
	db   *sql.DB
	path string
}

// migrationV1 返回阶段 0 的建表语句（PROJECT.md 第 4 节的 vault 与 settings）。
var migrationV1 = []string{
	`CREATE TABLE IF NOT EXISTS vault(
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
	`CREATE TABLE IF NOT EXISTS settings(
		key TEXT PRIMARY KEY,
		value TEXT
	)`,
}

// Open 打开（不存在则创建）SQLite 文件，目录不存在时创建；
// 启用 WAL 与 foreign_keys；执行迁移；执行 PRAGMA integrity_check，失败返回 ErrCorrupt。
func Open(path string) (*Store, error) {
	if strings.TrimSpace(path) == "" {
		return nil, errors.New("store: 数据库路径不能为空")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, fmt.Errorf("store: 创建数据库目录失败: %w", err)
	}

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

	if err := migrate(db); err != nil {
		_ = db.Close()
		return nil, err
	}

	return &Store{db: db, path: path}, nil
}

// migrate 在一个事务内执行到当前 schema 版本的迁移，可重复执行。
func migrate(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return fmt.Errorf("store: 开始迁移事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations(
		version INTEGER PRIMARY KEY,
		applied_at INT NOT NULL
	)`); err != nil {
		return fmt.Errorf("store: 创建 schema_migrations 失败: %w", err)
	}

	var current int
	if err := tx.QueryRow(`SELECT COALESCE(MAX(version), 0) FROM schema_migrations`).Scan(&current); err != nil {
		return fmt.Errorf("store: 读取 schema 版本失败: %w", err)
	}

	if current < 1 {
		for _, ddl := range migrationV1 {
			if _, err := tx.Exec(ddl); err != nil {
				return fmt.Errorf("store: 执行 v1 迁移失败: %w", err)
			}
		}
		if _, err := tx.Exec(`INSERT INTO schema_migrations(version, applied_at) VALUES(1, ?)`, time.Now().UnixMilli()); err != nil {
			return fmt.Errorf("store: 记录 v1 迁移失败: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: 提交迁移事务失败: %w", err)
	}
	return nil
}

// Close 关闭数据库。
func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

// SchemaVersion 返回当前 schema 版本，阶段 0 为 1。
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
