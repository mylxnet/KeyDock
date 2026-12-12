// Package logx 提供简单的按天滚动日志：同时写 stdout 与滚动文件。
package logx

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// 级别常量，数值越大越严重。
const (
	levelDebug = iota
	levelInfo
	levelWarn
	levelError
)

var levelNames = map[int]string{
	levelDebug: "DEBUG",
	levelInfo:  "INFO",
	levelWarn:  "WARN",
	levelError: "ERROR",
}

var levelValues = map[string]int{
	"DEBUG": levelDebug,
	"INFO":  levelInfo,
	"WARN":  levelWarn,
	"ERROR": levelError,
}

const (
	dateLayout = "2006-01-02"
	filePrefix = "keydock-"
	fileSuffix = ".log"
)

// KeepDays 为日志文件保留天数。
const KeepDays = 14

// redactPatterns 为敏感值替换规则；键名大小写不敏感。
var redactPatterns = []struct {
	re   *regexp.Regexp
	repl string
}{
	// Authorization: Bearer <token>
	{regexp.MustCompile(`(?i)(Authorization:\s*Bearer\s+)([^\s,;"']+)`), `${1}***`},
	// {"authKey":"..."} / {"cipher":"..."} / {"token":"..."} / {"wrappedVK":"..."}
	{regexp.MustCompile(`(?i)("(?:authKey|cipher|token|wrappedVK)"\s*:\s*")((?:[^"\\]|\\.)*)(")`), `${1}***${3}`},
}

// Redact 把日志中的令牌、密文等敏感值替换为 ***。
func Redact(s string) string {
	for _, p := range redactPatterns {
		s = p.re.ReplaceAllString(s, p.repl)
	}
	return s
}

// Logger 为并发安全的日志器。
type Logger struct {
	mu       sync.Mutex
	w        io.Writer
	dir      string
	level    int
	now      func() time.Time
	file     *os.File
	fileDate string
}

// New 创建日志器：输出到 w（通常为 stdout）以及 dir 下按天的 keydock-YYYY-MM-DD.log。
// level 为最低级别，允许 DEBUG/INFO/WARN/ERROR（不区分大小写）。now 可注入。
func New(w io.Writer, dir string, level string, now func() time.Time) (*Logger, error) {
	lv, ok := levelValues[strings.ToUpper(strings.TrimSpace(level))]
	if !ok {
		return nil, fmt.Errorf("logx: 非法日志级别 %q", level)
	}
	if now == nil {
		now = time.Now
	}
	if dir == "" {
		return nil, fmt.Errorf("logx: 日志目录不能为空")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("logx: 创建日志目录失败: %w", err)
	}
	l := &Logger{w: w, dir: dir, level: lv, now: now}
	if err := l.openForDate(now().Format(dateLayout)); err != nil {
		return nil, err
	}
	// 启动时立即按保留天数清理一次。
	if err := l.Cleanup(KeepDays); err != nil {
		_ = l.Close()
		return nil, err
	}
	return l, nil
}

// openForDate 切换到指定日期的日志文件（调用方需持有锁）。
func (l *Logger) openForDate(date string) error {
	f, err := os.OpenFile(l.filePath(date), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return fmt.Errorf("logx: 打开日志文件失败: %w", err)
	}
	if l.file != nil {
		_ = l.file.Close()
	}
	l.file = f
	l.fileDate = date
	return nil
}

func (l *Logger) filePath(date string) string {
	return filepath.Join(l.dir, filePrefix+date+fileSuffix)
}

// logf 为内部统一输出入口。
func (l *Logger) logf(level int, format string, a ...any) {
	if level < l.level {
		return
	}
	msg := Redact(fmt.Sprintf(format, a...))
	now := l.now()
	line := fmt.Sprintf("%s %-5s %s\n", now.Format("2006-01-02T15:04:05-07:00"), levelNames[level], msg)

	l.mu.Lock()
	defer l.mu.Unlock()

	// 跨天时滚动到新文件并再清理一次；打开失败则仅写 w，不影响调用方。
	date := now.Format(dateLayout)
	if date != l.fileDate {
		if err := l.openForDate(date); err == nil {
			_ = l.cleanupLocked(KeepDays)
		}
	}
	if l.w != nil {
		_, _ = io.WriteString(l.w, line)
	}
	if l.file != nil {
		_, _ = io.WriteString(l.file, line)
	}
}

// Debugf 输出 DEBUG 级别日志。
func (l *Logger) Debugf(format string, a ...any) { l.logf(levelDebug, format, a...) }

// Infof 输出 INFO 级别日志。
func (l *Logger) Infof(format string, a ...any) { l.logf(levelInfo, format, a...) }

// Warnf 输出 WARN 级别日志。
func (l *Logger) Warnf(format string, a ...any) { l.logf(levelWarn, format, a...) }

// Errorf 输出 ERROR 级别日志。
func (l *Logger) Errorf(format string, a ...any) { l.logf(levelError, format, a...) }

// Cleanup 删除 dir 中早于 keepDays 天的 keydock-*.log 文件。
func (l *Logger) Cleanup(keepDays int) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.cleanupLocked(keepDays)
}

// cleanupLocked 与 Cleanup 相同，但要求调用方已持有锁。
func (l *Logger) cleanupLocked(keepDays int) error {
	if keepDays < 0 {
		return fmt.Errorf("logx: keepDays 不能为负数: %d", keepDays)
	}
	now := l.now()
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	cutoff := today.AddDate(0, 0, -keepDays)

	entries, err := os.ReadDir(l.dir)
	if err != nil {
		return fmt.Errorf("logx: 读取日志目录失败: %w", err)
	}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if !strings.HasPrefix(name, filePrefix) || !strings.HasSuffix(name, fileSuffix) {
			continue
		}
		dateStr := strings.TrimSuffix(strings.TrimPrefix(name, filePrefix), fileSuffix)
		day, err := time.ParseInLocation(dateLayout, dateStr, now.Location())
		if err != nil {
			continue
		}
		if !day.Before(cutoff) {
			continue
		}
		if name == filePrefix+l.fileDate+fileSuffix {
			// 不删除当前正在写入的文件。
			continue
		}
		if err := os.Remove(filepath.Join(l.dir, name)); err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("logx: 删除日志文件 %s 失败: %w", name, err)
		}
	}
	return nil
}

// Close 关闭日志文件，可重复调用。
func (l *Logger) Close() error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.file == nil {
		return nil
	}
	err := l.file.Close()
	l.file = nil
	l.fileDate = ""
	return err
}
