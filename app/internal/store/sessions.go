package store

import (
	"database/sql"
	"errors"
	"fmt"
)

// Session 为一条登录令牌记录。
type Session struct {
	TokenHash []byte
	DeviceID  string
	CreatedAt int64
	ExpiresAt int64
}

// PutSession 写入（或替换）一条令牌记录。
func (s *Store) PutSession(x Session) error {
	if len(x.TokenHash) == 0 {
		return fmt.Errorf("%w: token hash 为空", ErrInvalid)
	}
	if err := validateID("device id", x.DeviceID); err != nil {
		return err
	}
	_, err := s.db.Exec(
		`INSERT INTO sessions(token_hash, device_id, created_at, expires_at)
		 VALUES(?, ?, ?, ?)
		 ON CONFLICT(token_hash) DO UPDATE SET
		   device_id = excluded.device_id,
		   created_at = excluded.created_at,
		   expires_at = excluded.expires_at`,
		x.TokenHash, x.DeviceID, x.CreatedAt, x.ExpiresAt,
	)
	if err != nil {
		return fmt.Errorf("store: 写入令牌失败: %w", err)
	}
	return nil
}

// GetSession 读取令牌；不存在或已过期（ExpiresAt <= Now）均返回 ErrNotFound。
func (s *Store) GetSession(tokenHash []byte) (*Session, error) {
	if len(tokenHash) == 0 {
		return nil, fmt.Errorf("%w: token hash 为空", ErrInvalid)
	}
	var x Session
	err := s.db.QueryRow(
		`SELECT token_hash, device_id, created_at, expires_at FROM sessions WHERE token_hash = ?`, tokenHash,
	).Scan(&x.TokenHash, &x.DeviceID, &x.CreatedAt, &x.ExpiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("store: 读取令牌失败: %w", err)
	}
	if x.ExpiresAt <= s.now().UnixMilli() {
		return nil, ErrNotFound
	}
	return &x, nil
}

// DeleteSession 删除令牌；不存在不报错。
func (s *Store) DeleteSession(tokenHash []byte) error {
	if len(tokenHash) == 0 {
		return fmt.Errorf("%w: token hash 为空", ErrInvalid)
	}
	if _, err := s.db.Exec(`DELETE FROM sessions WHERE token_hash = ?`, tokenHash); err != nil {
		return fmt.Errorf("store: 删除令牌失败: %w", err)
	}
	return nil
}

// DeleteSessionsOfDevice 删除某设备的全部令牌，返回删除数量。
func (s *Store) DeleteSessionsOfDevice(deviceID string) (int, error) {
	if err := validateID("device id", deviceID); err != nil {
		return 0, err
	}
	return s.execCount(`DELETE FROM sessions WHERE device_id = ?`, deviceID)
}

// DeleteAllSessions 删除全部令牌，返回删除数量。
func (s *Store) DeleteAllSessions() (int, error) {
	return s.execCount(`DELETE FROM sessions`)
}

// PurgeExpiredSessions 删除已过期令牌，返回删除数量。
func (s *Store) PurgeExpiredSessions() (int, error) {
	return s.execCount(`DELETE FROM sessions WHERE expires_at <= ?`, s.now().UnixMilli())
}

// execCount 执行删除语句并返回受影响行数。
func (s *Store) execCount(query string, args ...any) (int, error) {
	res, err := s.db.Exec(query, args...)
	if err != nil {
		return 0, fmt.Errorf("store: 执行删除失败: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("store: 读取删除数量失败: %w", err)
	}
	return int(n), nil
}
