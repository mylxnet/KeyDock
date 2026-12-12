package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

// UnlockKeep 为每台设备保留的解锁记录数。
const UnlockKeep = 100

// 解锁结果允许的取值。
var validUnlockResults = map[string]bool{
	"ok":      true,
	"fail":    true,
	"offline": true,
}

// Device 为一台设备。
type Device struct {
	ID      string
	Name    string
	Kind    string
	FirstAt int64
	LastAt  int64
	LastIP  string
}

// UnlockLog 为一条解锁记录。
type UnlockLog struct {
	ID       int64
	DeviceID string
	At       int64
	IP       string
	Result   string // ok / fail / offline
}

// TouchDevice 更新设备活跃时间：不存在则插入（FirstAt=LastAt=at），
// 存在则只更新 LastAt、LastIP；Name 仅在原名为空时更新。
func (s *Store) TouchDevice(d Device, at int64) error {
	if err := validateID("device id", d.ID); err != nil {
		return err
	}
	_, err := s.db.Exec(
		`INSERT INTO devices(id, name, kind, first_at, last_at, last_ip)
		 VALUES(?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
		   last_at = excluded.last_at,
		   last_ip = excluded.last_ip,
		   name = CASE WHEN TRIM(devices.name) = '' THEN excluded.name ELSE devices.name END`,
		d.ID, d.Name, d.Kind, at, at, d.LastIP,
	)
	if err != nil {
		return fmt.Errorf("store: 更新设备 %q 失败: %w", d.ID, err)
	}
	return nil
}

// GetDevice 读取设备；不存在返回 ErrNotFound。
func (s *Store) GetDevice(id string) (*Device, error) {
	if err := validateID("device id", id); err != nil {
		return nil, err
	}
	var d Device
	err := s.db.QueryRow(
		`SELECT id, name, kind, first_at, last_at, last_ip FROM devices WHERE id = ?`, id,
	).Scan(&d.ID, &d.Name, &d.Kind, &d.FirstAt, &d.LastAt, &d.LastIP)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("store: 读取设备 %q 失败: %w", id, err)
	}
	return &d, nil
}

// ListDevices 按 LastAt 降序返回设备列表。
func (s *Store) ListDevices() ([]Device, error) {
	rows, err := s.db.Query(
		`SELECT id, name, kind, first_at, last_at, last_ip FROM devices
		  ORDER BY last_at DESC, id ASC`,
	)
	if err != nil {
		return nil, fmt.Errorf("store: 查询设备列表失败: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []Device
	for rows.Next() {
		var d Device
		if err := rows.Scan(&d.ID, &d.Name, &d.Kind, &d.FirstAt, &d.LastAt, &d.LastIP); err != nil {
			return nil, fmt.Errorf("store: 扫描设备失败: %w", err)
		}
		out = append(out, d)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: 遍历设备失败: %w", err)
	}
	return out, nil
}

// RenameDevice 修改设备名：去首尾空白后须为 1–30 个字符；不存在返回 ErrNotFound。
func (s *Store) RenameDevice(id, name string) error {
	if err := validateID("device id", id); err != nil {
		return err
	}
	name = strings.TrimSpace(name)
	n := utf8.RuneCountInString(name)
	if n < 1 || n > 30 {
		return fmt.Errorf("%w: 设备名长度须为 1–30 个字符，实际 %d", ErrInvalid, n)
	}

	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: 开始改名事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var exists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM devices WHERE id = ?`, id).Scan(&exists); err != nil {
		return fmt.Errorf("store: 查询设备 %q 失败: %w", id, err)
	}
	if exists == 0 {
		return ErrNotFound
	}
	if _, err := tx.Exec(`UPDATE devices SET name = ? WHERE id = ?`, name, id); err != nil {
		return fmt.Errorf("store: 修改设备名失败: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: 提交改名事务失败: %w", err)
	}
	return nil
}

// DeleteDevice 单事务删除设备、其全部解锁记录与令牌；不存在返回 ErrNotFound。
func (s *Store) DeleteDevice(id string) error {
	if err := validateID("device id", id); err != nil {
		return err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: 开始删除设备事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var exists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM devices WHERE id = ?`, id).Scan(&exists); err != nil {
		return fmt.Errorf("store: 查询设备 %q 失败: %w", id, err)
	}
	if exists == 0 {
		return ErrNotFound
	}
	if _, err := tx.Exec(`DELETE FROM unlock_log WHERE device_id = ?`, id); err != nil {
		return fmt.Errorf("store: 删除设备解锁记录失败: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM sessions WHERE device_id = ?`, id); err != nil {
		return fmt.Errorf("store: 删除设备令牌失败: %w", err)
	}
	if _, err := tx.Exec(`DELETE FROM devices WHERE id = ?`, id); err != nil {
		return fmt.Errorf("store: 删除设备失败: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: 提交删除设备事务失败: %w", err)
	}
	return nil
}

// AddUnlock 写入解锁记录，并把该设备记录裁剪到最近 UnlockKeep 条。
func (s *Store) AddUnlock(l UnlockLog) (int64, error) {
	if err := validateID("device id", l.DeviceID); err != nil {
		return 0, err
	}
	if !validUnlockResults[l.Result] {
		return 0, fmt.Errorf("%w: 解锁结果非法 %q", ErrInvalid, l.Result)
	}

	tx, err := s.db.Begin()
	if err != nil {
		return 0, fmt.Errorf("store: 开始解锁记录事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	res, err := tx.Exec(
		`INSERT INTO unlock_log(device_id, at, ip, result) VALUES(?, ?, ?, ?)`,
		l.DeviceID, l.At, l.IP, l.Result,
	)
	if err != nil {
		return 0, fmt.Errorf("store: 写入解锁记录失败: %w", err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, fmt.Errorf("store: 读取解锁记录 ID 失败: %w", err)
	}
	if _, err := tx.Exec(
		`DELETE FROM unlock_log WHERE device_id = ? AND id NOT IN (
		   SELECT id FROM unlock_log WHERE device_id = ?
		    ORDER BY at DESC, id DESC LIMIT ?
		 )`, l.DeviceID, l.DeviceID, UnlockKeep,
	); err != nil {
		return 0, fmt.Errorf("store: 裁剪解锁记录失败: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("store: 提交解锁记录事务失败: %w", err)
	}
	return id, nil
}

// ListUnlocks 按 at 降序返回某设备的解锁记录。
func (s *Store) ListUnlocks(deviceID string) ([]UnlockLog, error) {
	if err := validateID("device id", deviceID); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(
		`SELECT id, device_id, at, ip, result FROM unlock_log
		  WHERE device_id = ? ORDER BY at DESC, id DESC`, deviceID,
	)
	if err != nil {
		return nil, fmt.Errorf("store: 查询解锁记录失败: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []UnlockLog
	for rows.Next() {
		var l UnlockLog
		if err := rows.Scan(&l.ID, &l.DeviceID, &l.At, &l.IP, &l.Result); err != nil {
			return nil, fmt.Errorf("store: 扫描解锁记录失败: %w", err)
		}
		out = append(out, l)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: 遍历解锁记录失败: %w", err)
	}
	return out, nil
}

// DeleteUnlock 删除一条解锁记录；不存在返回 ErrNotFound。
func (s *Store) DeleteUnlock(id int64) error {
	res, err := s.db.Exec(`DELETE FROM unlock_log WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("store: 删除解锁记录失败: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("store: 读取删除结果失败: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}
