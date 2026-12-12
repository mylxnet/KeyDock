package blackbox

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// testTempDir 在 $HOME/build/keydock-test/tmp 下创建临时目录，避免任何测试产物落进项目目录。
// 目录在测试结束时删除。KD_TEST_TMP 可覆盖根位置。
func testTempDir(t *testing.T) string {
	t.Helper()
	base := os.Getenv("KD_TEST_TMP")
	if base == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			home = os.TempDir()
		}
		base = filepath.Join(home, "build", "keydock-test", "tmp")
	}
	if err := os.MkdirAll(base, 0o755); err != nil {
		t.Fatalf("创建测试临时根目录失败: %v", err)
	}
	dir, err := os.MkdirTemp(base, "t-"+sanitize(t.Name())+"-")
	if err != nil {
		t.Fatalf("创建临时目录失败: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	return dir
}

func sanitize(s string) string {
	s = strings.ReplaceAll(s, "/", "_")
	s = strings.ReplaceAll(s, " ", "_")
	if len(s) > 40 {
		s = s[:40]
	}
	return s
}

// writeFile 写入测试文件，失败即终止用例。
func writeFile(t *testing.T, path string, data []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("创建目录 %s 失败: %v", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatalf("写入 %s 失败: %v", path, err)
	}
}

// logBuffer 是并发安全的日志收集器，用于捕获 logf 输出。
type logBuffer struct {
	mu  sync.Mutex
	buf strings.Builder
}

func (b *logBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *logBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

// logf 返回符合 func(format string, a ...any) 签名的记录函数。
func (b *logBuffer) logf(format string, a ...any) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.buf.WriteString(format)
	if len(a) > 0 {
		b.buf.WriteByte('|')
		for _, v := range a {
			b.buf.WriteString(strings.TrimSpace(fmt.Sprint(v)))
			b.buf.WriteByte(' ')
		}
	}
	b.buf.WriteByte('\n')
}
