package store

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

// Path 返回数据库文件路径。
func (s *Store) Path() string {
	if s == nil {
		return ""
	}
	return s.path
}

// Reopen 关闭当前连接并重新打开同一个数据库文件（执行迁移与结构校验）。
func (s *Store) Reopen() error {
	if s == nil {
		return errors.New("store: Store 为 nil")
	}
	if s.db != nil {
		if err := s.db.Close(); err != nil {
			s.db = nil
			return fmt.Errorf("store: 关闭数据库失败: %w", err)
		}
		s.db = nil
	}
	return s.reopenLocked()
}

// reopenLocked 在 s.db 已关闭的前提下打开 s.path 并完成迁移与结构校验。
func (s *Store) reopenLocked() error {
	db, err := openRaw(s.path)
	if err != nil {
		return err
	}
	if err := migrate(db, s.now); err != nil {
		_ = db.Close()
		return err
	}
	tmp := &Store{db: db, path: s.path, now: s.now}
	if err := tmp.VerifySchema(); err != nil {
		_ = db.Close()
		return err
	}
	s.db = db
	return nil
}

// ReplaceFrom 关闭数据库，把 src 复制到 <db>.restoring 并 fsync，
// 删除旧 -wal/-shm 后 rename 覆盖数据库文件，再重新打开。
// renamed 表示是否已完成 rename（调用方据此决定是否需要回滚）。
func (s *Store) ReplaceFrom(src string) (renamed bool, err error) {
	if s == nil || s.path == "" {
		return false, errors.New("store: 数据库路径为空")
	}
	absSrc, err := filepath.Abs(src)
	if err != nil {
		return false, fmt.Errorf("store: 源文件路径非法: %w", err)
	}
	absDB, err := filepath.Abs(s.path)
	if err != nil {
		return false, fmt.Errorf("store: 数据库路径非法: %w", err)
	}
	if absSrc == absDB {
		return false, fmt.Errorf("%w: 源文件与数据库是同一个文件", ErrInvalid)
	}

	if s.db != nil {
		if closeErr := s.db.Close(); closeErr != nil {
			s.db = nil
			return false, fmt.Errorf("store: 关闭数据库失败: %w", closeErr)
		}
		s.db = nil
	}

	restoring := s.path + ".restoring"
	if copyErr := copyFileSync(absSrc, restoring); copyErr != nil {
		return false, errors.Join(
			fmt.Errorf("store: 复制备份文件失败: %w", copyErr),
			s.reopenLocked(),
		)
	}
	// 旧 WAL/SHM 与新库不匹配，必须删除。
	_ = os.Remove(s.path + "-wal")
	_ = os.Remove(s.path + "-shm")
	if renameErr := os.Rename(restoring, s.path); renameErr != nil {
		_ = os.Remove(restoring)
		return false, errors.Join(
			fmt.Errorf("store: 替换数据库文件失败: %w", renameErr),
			s.reopenLocked(),
		)
	}
	if reopenErr := s.reopenLocked(); reopenErr != nil {
		return true, reopenErr
	}
	return true, nil
}

// copyFileSync 复制文件并执行 fsync，用于恢复前的临时文件落盘。
func copyFileSync(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer func() { _ = in.Close() }()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	closed := false
	defer func() {
		if !closed {
			_ = out.Close()
		}
	}()
	if _, err := io.Copy(out, in); err != nil {
		return err
	}
	if err := out.Sync(); err != nil {
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	closed = true
	return nil
}
