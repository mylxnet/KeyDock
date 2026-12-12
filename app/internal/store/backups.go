package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// Backup 为 backups 表中的一条记录。
type Backup struct {
	File      string // 相对 KD_ROOT 的路径（旧记录可能只是文件名）
	Kind      string // auto / manual / pre_restore / pre_change
	Size      int64
	CreatedAt int64
}

// ListBackups 按 created_at 降序列出全部备份记录。
func (s *Store) ListBackups() ([]Backup, error) {
	rows, err := s.db.Query(
		`SELECT file, kind, size, created_at FROM backups ORDER BY created_at DESC, file DESC`,
	)
	if err != nil {
		return nil, fmt.Errorf("store: 查询备份列表失败: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []Backup
	for rows.Next() {
		var b Backup
		if err := rows.Scan(&b.File, &b.Kind, &b.Size, &b.CreatedAt); err != nil {
			return nil, fmt.Errorf("store: 扫描备份记录失败: %w", err)
		}
		out = append(out, b)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: 遍历备份记录失败: %w", err)
	}
	return out, nil
}

// GetBackup 读取一条备份记录；不存在返回 ErrNotFound。
func (s *Store) GetBackup(file string) (*Backup, error) {
	var b Backup
	err := s.db.QueryRow(
		`SELECT file, kind, size, created_at FROM backups WHERE file = ?`, file,
	).Scan(&b.File, &b.Kind, &b.Size, &b.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("store: 读取备份记录失败: %w", err)
	}
	return &b, nil
}

// DeleteBackup 删除一条备份记录；不存在返回 ErrNotFound。
func (s *Store) DeleteBackup(file string) error {
	if strings.TrimSpace(file) == "" {
		return fmt.Errorf("%w: 备份文件名为空", ErrInvalid)
	}
	res, err := s.db.Exec(`DELETE FROM backups WHERE file = ?`, file)
	if err != nil {
		return fmt.Errorf("store: 删除备份记录失败: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("store: 读取删除行数失败: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}
