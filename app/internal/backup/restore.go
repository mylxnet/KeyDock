package backup

import (
	"database/sql"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"keydock/internal/store"
)

// 恢复相关错误，可用 errors.Is 判断。
var (
	// ErrBadBackup 表示备份文件不是合法 / 兼容的 KeyDock 数据库。
	ErrBadBackup = errors.New("backup: bad backup")
	// ErrRestoreFailed 表示备份校验通过但替换数据库失败（已尝试回滚）。
	ErrRestoreFailed = errors.New("backup: restore failed")
)

// sqliteHeader 为 SQLite 文件头。
const sqliteHeader = "SQLite format 3\x00"

// Restore 从 src（磁盘绝对路径）恢复数据库。
// 校验不通过返回 ErrBadBackup，当前数据库不受影响；
// 替换失败返回 ErrRestoreFailed，若已 rename 会用 pre_restore 备份回滚。
func (s *Service) Restore(src string) error {
	s.restoreMu.Lock()
	defer s.restoreMu.Unlock()
	s.lastPreRestore = ""

	absSrc, err := filepath.Abs(src)
	if err != nil {
		return fmt.Errorf("%w: 源文件路径非法: %v", ErrBadBackup, err)
	}
	if filepath.Clean(absSrc) == filepath.Clean(s.st.Path()) {
		return fmt.Errorf("%w: 不能从当前数据库文件恢复", ErrBadBackup)
	}
	if err := validateBackupFile(absSrc); err != nil {
		return fmt.Errorf("%w: %v", ErrBadBackup, err)
	}

	dir, _, err := s.backupDir()
	if err != nil {
		return fmt.Errorf("%w: 读取备份目录失败: %v", ErrRestoreFailed, err)
	}
	preName, err := s.Run(KindPreRestore)
	if err != nil {
		return fmt.Errorf("%w: 生成恢复前备份失败: %v", ErrRestoreFailed, err)
	}
	prePath := filepath.Join(dir, preName)

	renamed, replaceErr := s.st.ReplaceFrom(absSrc)
	if replaceErr != nil {
		if renamed {
			if _, rbErr := s.st.ReplaceFrom(prePath); rbErr != nil {
				s.errorf("恢复失败且回滚失败: %v", rbErr)
				return fmt.Errorf("%w: 替换数据库失败: %v；回滚失败: %v", ErrRestoreFailed, replaceErr, rbErr)
			}
			// 回滚后的库是 pre_restore 快照，同样不含该记录，补写以便列表可见。
			if rbRecordErr := s.recordPreRestore(prePath, preName); rbRecordErr != nil {
				s.errorf("回滚后写入 pre_restore 记录失败: %v", rbRecordErr)
			}
			s.errorf("恢复失败，已回滚: %v", replaceErr)
		}
		return fmt.Errorf("%w: 替换数据库失败: %v", ErrRestoreFailed, replaceErr)
	}

	// 所有设备的令牌失效，需用备份对应的主密码重新登录。
	if _, err := s.st.DeleteAllSessions(); err != nil {
		return fmt.Errorf("%w: 清除令牌失败: %v", ErrRestoreFailed, err)
	}

	// 恢复后的数据库来自恢复前快照，其中不含本次 pre_restore 记录，需补写。
	if err := s.recordPreRestore(prePath, preName); err != nil {
		return fmt.Errorf("%w: 写入 pre_restore 记录失败: %v", ErrRestoreFailed, err)
	}

	s.lastPreRestore = preName
	s.infof("已从备份恢复: %s（pre_restore=%s）", filepath.Base(absSrc), preName)
	return nil
}

// recordPreRestore 在当前数据库中补写 pre_restore 备份记录。
func (s *Service) recordPreRestore(prePath, preName string) error {
	size := int64(0)
	if fi, statErr := os.Stat(prePath); statErr == nil {
		size = fi.Size()
	}
	rel, relErr := filepath.Rel(s.absRoot(), prePath)
	if relErr != nil {
		rel = filepath.Join(DefaultDir, preName)
	}
	return s.st.AddBackup(filepath.ToSlash(rel), string(KindPreRestore), size, s.now().UnixMilli())
}

// validateBackupFile 校验 SQLite 文件头、完整性、vault 行数与 schema 版本。
func validateBackupFile(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("无法打开备份文件: %v", err)
	}
	header := make([]byte, len(sqliteHeader))
	_, readErr := io.ReadFull(f, header)
	_ = f.Close()
	if readErr != nil {
		return errors.New("文件过小，不是 SQLite 数据库")
	}
	if string(header) != sqliteHeader {
		return errors.New("不是 SQLite 数据库文件")
	}

	u := url.URL{Scheme: "file", Path: path}
	q := u.Query()
	q.Set("mode", "ro")
	q.Set("immutable", "1")
	u.RawQuery = q.Encode()

	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return fmt.Errorf("无法打开 SQLite 文件: %v", err)
	}
	defer func() { _ = db.Close() }()

	var integrity string
	if err := db.QueryRow("PRAGMA integrity_check").Scan(&integrity); err != nil {
		return fmt.Errorf("无法读取数据库: %v", err)
	}
	if !strings.EqualFold(strings.TrimSpace(integrity), "ok") {
		return fmt.Errorf("integrity_check 未通过: %s", integrity)
	}

	var vaultRows int
	if err := db.QueryRow("SELECT COUNT(*) FROM vault").Scan(&vaultRows); err != nil {
		return errors.New("缺少 vault 表")
	}
	if vaultRows != 1 {
		return fmt.Errorf("vault 表须有 1 行，实际 %d 行", vaultRows)
	}

	var maxVersion int
	if err := db.QueryRow("SELECT COALESCE(MAX(version), 0) FROM schema_migrations").Scan(&maxVersion); err != nil {
		return errors.New("缺少 schema_migrations 表")
	}
	if maxVersion > store.CurrentSchemaVersion {
		return fmt.Errorf("schema 版本 %d 高于当前支持版本 %d", maxVersion, store.CurrentSchemaVersion)
	}
	return nil
}
