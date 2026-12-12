package store

import (
	"database/sql"
	"errors"
	"fmt"
)

// ErrAlreadyInitialized 表示 vault 表已有数据，不能再次初始化。
var ErrAlreadyInitialized = errors.New("store: already initialized")

// InitVault 在单事务内完成首次初始化：写入 vault、设备、令牌与解锁记录。
// vault 已存在时返回 ErrAlreadyInitialized（不修改任何数据）。
func (s *Store) InitVault(v *Vault, d Device, at int64, sess Session, ul UnlockLog) error {
	if v == nil {
		return fmt.Errorf("%w: vault 为 nil", ErrInvalid)
	}
	if err := validateDeviceAndSession(d, sess, ul); err != nil {
		return err
	}

	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: 开始初始化事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var n int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM vault`).Scan(&n); err != nil {
		return fmt.Errorf("store: 查询 vault 失败: %w", err)
	}
	if n > 0 {
		return ErrAlreadyInitialized
	}
	if _, err := tx.Exec(
		`INSERT INTO vault(id, kdf_salt, kdf_iter, server_salt, auth_hash, wrapped_vk,
		                   rk_salt, rk_auth_hash, wrapped_vk_rk, vault_version,
		                   schema_version, created_at)
		 VALUES(1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		v.KdfSalt, v.KdfIter, v.ServerSalt, v.AuthHash, v.WrappedVK,
		v.RkSalt, v.RkAuthHash, v.WrappedVKRk, v.VaultVersion,
		schemaVersion, v.CreatedAt,
	); err != nil {
		return fmt.Errorf("store: 初始化 vault 失败: %w", err)
	}
	if err := touchDeviceTx(tx, d, at); err != nil {
		return err
	}
	if err := addUnlockTx(tx, ul); err != nil {
		return err
	}
	if _, err := tx.Exec(
		`INSERT INTO sessions(token_hash, device_id, created_at, expires_at) VALUES(?, ?, ?, ?)`,
		sess.TokenHash, sess.DeviceID, sess.CreatedAt, sess.ExpiresAt,
	); err != nil {
		return fmt.Errorf("store: 写入初始化令牌失败: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: 提交初始化事务失败: %w", err)
	}
	return nil
}

// RecoverVault 在单事务内替换 vault、更新设备、吊销全部令牌、写入新令牌与解锁记录。
func (s *Store) RecoverVault(v *Vault, d Device, at int64, sess Session, ul UnlockLog) error {
	if v == nil {
		return fmt.Errorf("%w: vault 为 nil", ErrInvalid)
	}
	if err := validateDeviceAndSession(d, sess, ul); err != nil {
		return err
	}

	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: 开始恢复事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(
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
	); err != nil {
		return fmt.Errorf("store: 替换 vault 失败: %w", err)
	}
	if err := touchDeviceTx(tx, d, at); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM sessions`); err != nil {
		return fmt.Errorf("store: 吊销全部令牌失败: %w", err)
	}
	if _, err := tx.Exec(
		`INSERT INTO sessions(token_hash, device_id, created_at, expires_at) VALUES(?, ?, ?, ?)`,
		sess.TokenHash, sess.DeviceID, sess.CreatedAt, sess.ExpiresAt,
	); err != nil {
		return fmt.Errorf("store: 写入恢复令牌失败: %w", err)
	}
	if err := addUnlockTx(tx, ul); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: 提交恢复事务失败: %w", err)
	}
	return nil
}

// DeviceHasActiveSession 返回设备在给定时刻（Unix 毫秒）是否有未过期令牌。
func (s *Store) DeviceHasActiveSession(deviceID string, nowMS int64) (bool, error) {
	if err := validateID("device id", deviceID); err != nil {
		return false, err
	}
	var n int
	if err := s.db.QueryRow(
		`SELECT COUNT(*) FROM sessions WHERE device_id = ? AND expires_at > ?`,
		deviceID, nowMS,
	).Scan(&n); err != nil {
		return false, fmt.Errorf("store: 查询设备令牌失败: %w", err)
	}
	return n > 0, nil
}

// CountUnlocks 返回设备的指定结果解锁记录条数（result 为空表示全部）。
func (s *Store) CountUnlocks(deviceID, result string) (int, error) {
	if err := validateID("device id", deviceID); err != nil {
		return 0, err
	}
	var n int
	var err error
	if result == "" {
		err = s.db.QueryRow(`SELECT COUNT(*) FROM unlock_log WHERE device_id = ?`, deviceID).Scan(&n)
	} else {
		err = s.db.QueryRow(`SELECT COUNT(*) FROM unlock_log WHERE device_id = ? AND result = ?`, deviceID, result).Scan(&n)
	}
	if err != nil {
		return 0, fmt.Errorf("store: 统计解锁记录失败: %w", err)
	}
	return n, nil
}

// validateDeviceAndSession 校验事务参数。
func validateDeviceAndSession(d Device, sess Session, ul UnlockLog) error {
	if err := validateID("device id", d.ID); err != nil {
		return err
	}
	if len(sess.TokenHash) == 0 {
		return fmt.Errorf("%w: token hash 为空", ErrInvalid)
	}
	if sess.DeviceID != d.ID {
		return fmt.Errorf("%w: 令牌设备与设备不一致", ErrInvalid)
	}
	if ul.DeviceID != d.ID {
		return fmt.Errorf("%w: 解锁记录设备与设备不一致", ErrInvalid)
	}
	if !validUnlockResults[ul.Result] {
		return fmt.Errorf("%w: 解锁结果非法 %q", ErrInvalid, ul.Result)
	}
	return nil
}

// touchDeviceTx 在事务内更新/插入设备。
func touchDeviceTx(tx *sql.Tx, d Device, at int64) error {
	if _, err := tx.Exec(
		`INSERT INTO devices(id, name, kind, first_at, last_at, last_ip)
		 VALUES(?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
		   last_at = excluded.last_at,
		   last_ip = excluded.last_ip,
		   name = CASE WHEN TRIM(devices.name) = '' THEN excluded.name ELSE devices.name END`,
		d.ID, d.Name, d.Kind, at, at, d.LastIP,
	); err != nil {
		return fmt.Errorf("store: 更新设备 %q 失败: %w", d.ID, err)
	}
	return nil
}

// addUnlockTx 在事务内写入解锁记录并裁剪到最近 UnlockKeep 条。
func addUnlockTx(tx *sql.Tx, l UnlockLog) error {
	if _, err := tx.Exec(
		`INSERT INTO unlock_log(device_id, at, ip, result) VALUES(?, ?, ?, ?)`,
		l.DeviceID, l.At, l.IP, l.Result,
	); err != nil {
		return fmt.Errorf("store: 写入解锁记录失败: %w", err)
	}
	if _, err := tx.Exec(
		`DELETE FROM unlock_log WHERE device_id = ? AND id NOT IN (
		   SELECT id FROM unlock_log WHERE device_id = ?
		    ORDER BY at DESC, id DESC LIMIT ?
		 )`, l.DeviceID, l.DeviceID, UnlockKeep,
	); err != nil {
		return fmt.Errorf("store: 裁剪解锁记录失败: %w", err)
	}
	return nil
}
