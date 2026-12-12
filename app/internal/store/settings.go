package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// serverAtLastKey 为服务端单调游标在 settings 表中的键名。
const serverAtLastKey = "server_at_last"

// GetSetting 读取一项配置；不存在时 ok 为 false。
func (s *Store) GetSetting(key string) (value string, ok bool, err error) {
	if strings.TrimSpace(key) == "" {
		return "", false, fmt.Errorf("%w: setting key 为空", ErrInvalid)
	}
	err = s.db.QueryRow(`SELECT value FROM settings WHERE key = ?`, key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("store: 读取配置 %q 失败: %w", key, err)
	}
	return value, true, nil
}

// SetSetting 写入一项配置（不存在则插入，存在则更新）。
func (s *Store) SetSetting(key, value string) error {
	if strings.TrimSpace(key) == "" {
		return fmt.Errorf("%w: setting key 为空", ErrInvalid)
	}
	if err := upsertSetting(s.db, key, value); err != nil {
		return fmt.Errorf("store: 写入配置 %q 失败: %w", key, err)
	}
	return nil
}

// SetSettings 在单个事务内写入多项配置。
func (s *Store) SetSettings(kv map[string]string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: 开始配置事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	for k, v := range kv {
		if strings.TrimSpace(k) == "" {
			return fmt.Errorf("%w: setting key 为空", ErrInvalid)
		}
		if err := upsertSetting(tx, k, v); err != nil {
			return fmt.Errorf("store: 写入配置 %q 失败: %w", k, err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: 提交配置事务失败: %w", err)
	}
	return nil
}

// execer 兼容 *sql.DB 与 *sql.Tx。
type execer interface {
	Exec(query string, args ...any) (sql.Result, error)
}

func upsertSetting(db execer, key, value string) error {
	_, err := db.Exec(
		`INSERT INTO settings(key, value) VALUES(?, ?)
		 ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
		key, value,
	)
	return err
}

// Vault 为单行加密库元数据。
type Vault struct {
	KdfSalt      []byte
	KdfIter      int
	ServerSalt   []byte
	AuthHash     []byte
	WrappedVK    string
	RkSalt       []byte
	RkAuthHash   []byte
	WrappedVKRk  string
	VaultVersion int
	CreatedAt    int64
}

// GetVault 读取 vault 单行；不存在返回 (nil, ErrNotFound)。
func (s *Store) GetVault() (*Vault, error) {
	var v Vault
	err := s.db.QueryRow(
		`SELECT kdf_salt, kdf_iter, server_salt, auth_hash, wrapped_vk,
		        rk_salt, rk_auth_hash, wrapped_vk_rk, vault_version, created_at
		   FROM vault WHERE id = 1`,
	).Scan(
		&v.KdfSalt, &v.KdfIter, &v.ServerSalt, &v.AuthHash, &v.WrappedVK,
		&v.RkSalt, &v.RkAuthHash, &v.WrappedVKRk, &v.VaultVersion, &v.CreatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("store: 读取 vault 失败: %w", err)
	}
	return &v, nil
}

// PutVault 写入 vault 单行：不存在则插入，存在则整行替换。
func (s *Store) PutVault(v *Vault) error {
	if v == nil {
		return fmt.Errorf("%w: vault 为 nil", ErrInvalid)
	}
	_, err := s.db.Exec(
		`INSERT INTO vault(id, kdf_salt, kdf_iter, server_salt, auth_hash, wrapped_vk,
		                   rk_salt, rk_auth_hash, wrapped_vk_rk, vault_version,
		                   schema_version, created_at)
		 VALUES(1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
		   kdf_salt = excluded.kdf_salt,
		   kdf_iter = excluded.kdf_iter,
		   server_salt = excluded.server_salt,
		   auth_hash = excluded.auth_hash,
		   wrapped_vk = excluded.wrapped_vk,
		   rk_salt = excluded.rk_salt,
		   rk_auth_hash = excluded.rk_auth_hash,
		   wrapped_vk_rk = excluded.wrapped_vk_rk,
		   vault_version = excluded.vault_version,
		   schema_version = excluded.schema_version,
		   created_at = excluded.created_at`,
		v.KdfSalt, v.KdfIter, v.ServerSalt, v.AuthHash, v.WrappedVK,
		v.RkSalt, v.RkAuthHash, v.WrappedVKRk, v.VaultVersion,
		schemaVersion, v.CreatedAt,
	)
	if err != nil {
		return fmt.Errorf("store: 写入 vault 失败: %w", err)
	}
	return nil
}

// NextServerAt 返回严格递增的 server_at：max(Now().UnixMilli(), 上次值+1)。
// 游标持久化在 settings 键 "server_at_last"，跨重启保持递增。
func (s *Store) NextServerAt() (int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, fmt.Errorf("store: 开始游标事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	next, err := s.nextServerAt(tx)
	if err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("store: 提交游标事务失败: %w", err)
	}
	return next, nil
}

// nextServerAt 在给定事务内分配并持久化下一个 server_at。
// 调用方已持有事务，避免在单连接数据库上嵌套获取连接。
func (s *Store) nextServerAt(tx *sql.Tx) (int64, error) {
	var last int64
	var raw string
	err := tx.QueryRow(`SELECT value FROM settings WHERE key = ?`, serverAtLastKey).Scan(&raw)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		last = 0
	case err != nil:
		return 0, fmt.Errorf("store: 读取 server_at 游标失败: %w", err)
	default:
		last, err = strconv.ParseInt(strings.TrimSpace(raw), 10, 64)
		if err != nil {
			return 0, fmt.Errorf("store: server_at 游标值非法 %q: %w", raw, err)
		}
	}

	next := s.now().UnixMilli()
	if last+1 > next {
		next = last + 1
	}
	if err := upsertSetting(tx, serverAtLastKey, strconv.FormatInt(next, 10)); err != nil {
		return 0, fmt.Errorf("store: 写入 server_at 游标失败: %w", err)
	}
	return next, nil
}
