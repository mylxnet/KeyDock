package blackbox

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"keydock/internal/logx"
)

// S0-T03 级别过滤：低于最低级别的日志不得输出。
func TestLogxLevelFilter(t *testing.T) {
	dir := testTempDir(t)
	var out bytes.Buffer
	now := func() time.Time { return time.Date(2026, 12, 12, 12, 0, 0, 0, time.Local) }

	l, err := logx.New(&out, dir, "WARN", now)
	if err != nil {
		t.Fatalf("logx.New 失败: %v", err)
	}
	defer func() { _ = l.Close() }()

	l.Debugf("debug-hidden")
	l.Infof("info-hidden")
	l.Warnf("warn-visible")
	l.Errorf("error-visible")

	got := out.String()
	if strings.Contains(got, "hidden") {
		t.Errorf("WARN 级别下不应输出 DEBUG/INFO，实际输出:\n%s", got)
	}
	if !strings.Contains(got, "warn-visible") {
		t.Errorf("WARN 级别下应输出 WARN，实际输出:\n%s", got)
	}
	if !strings.Contains(got, "error-visible") {
		t.Errorf("WARN 级别下应输出 ERROR，实际输出:\n%s", got)
	}
}

// S0-T03 行格式：RFC3339 时间 + 空格 + 级别左对齐占 5 位 + 空格 + 消息。
func TestLogxLineFormat(t *testing.T) {
	dir := testTempDir(t)
	var out bytes.Buffer
	ts := time.Date(2026, 12, 12, 17, 35, 0, 0, time.FixedZone("CST", 8*3600))
	now := func() time.Time { return ts }

	l, err := logx.New(&out, dir, "DEBUG", now)
	if err != nil {
		t.Fatalf("logx.New 失败: %v", err)
	}
	defer func() { _ = l.Close() }()

	l.Infof("会话 %s", "已建立")
	l.Errorf("读取失败")

	lines := splitLines(out.String())
	if len(lines) < 2 {
		t.Fatalf("期望至少 2 行日志，实际 %d 行:\n%s", len(lines), out.String())
	}

	// 时间戳接受注入时刻的三种常见渲染（保留时区 / 转 UTC / 转本机时区）
	prefixes := []string{
		ts.Format(time.RFC3339),
		ts.UTC().Format(time.RFC3339),
		ts.In(time.Local).Format(time.RFC3339),
	}
	if !hasAnyPrefix(lines[0], prefixes) {
		t.Errorf("首行时间戳不符合 RFC3339 且不等于注入时钟，实际: %q", lines[0])
	}
	if !strings.Contains(lines[0], " INFO  ") {
		t.Errorf("INFO 级别应左对齐占 5 位（INFO 后两个空格），实际: %q", lines[0])
	}
	if !strings.HasSuffix(lines[0], "INFO  会话 已建立") {
		t.Errorf("消息部分不符合预期，实际: %q", lines[0])
	}
	if !strings.Contains(lines[1], " ERROR ") || !strings.HasSuffix(lines[1], "ERROR 读取失败") {
		t.Errorf("ERROR 行格式不符合预期，实际: %q", lines[1])
	}
}

// S0-T03 按天文件名：注入时钟跨天时必须切换到新的日文件。
func TestLogxDailyFileSwitch(t *testing.T) {
	dir := testTempDir(t)
	var out bytes.Buffer

	cur := time.Date(2026, 12, 12, 12, 0, 0, 0, time.Local)
	now := func() time.Time { return cur }

	l, err := logx.New(&out, dir, "INFO", now)
	if err != nil {
		t.Fatalf("logx.New 失败: %v", err)
	}
	defer func() { _ = l.Close() }()

	l.Infof("第一天")
	cur = time.Date(2026, 12, 13, 12, 0, 0, 0, time.Local)
	l.Infof("第二天")

	day1 := filepath.Join(dir, "keydock-2026-12-12.log")
	day2 := filepath.Join(dir, "keydock-2026-12-13.log")
	for _, p := range []string{day1, day2} {
		if _, err := os.Stat(p); err != nil {
			entries, _ := os.ReadDir(dir)
			var names []string
			for _, e := range entries {
				names = append(names, e.Name())
			}
			t.Fatalf("期望存在日文件 %s，实际目录内容: %v", filepath.Base(p), names)
		}
	}
	if b, err := os.ReadFile(day1); err != nil || !strings.Contains(string(b), "第一天") {
		t.Errorf("第一天日志未写入 %s: err=%v 内容=%q", filepath.Base(day1), err, string(b))
	}
	if b, err := os.ReadFile(day2); err != nil || !strings.Contains(string(b), "第二天") {
		t.Errorf("第二天日志未写入 %s: err=%v 内容=%q", filepath.Base(day2), err, string(b))
	}
	if !strings.Contains(out.String(), "第二天") {
		t.Errorf("跨天后仍应同时写到 w，实际输出:\n%s", out.String())
	}
}

// S0-T03 Cleanup 保留天数：只删除超过保留期的 keydock-*.log。
func TestLogxCleanupKeepDays(t *testing.T) {
	dir := testTempDir(t)
	var out bytes.Buffer
	now := func() time.Time { return time.Date(2026, 12, 12, 12, 0, 0, 0, time.Local) }

	l, err := logx.New(&out, dir, "INFO", now)
	if err != nil {
		t.Fatalf("logx.New 失败: %v", err)
	}
	defer func() { _ = l.Close() }()

	old := filepath.Join(dir, "keydock-2026-12-01.log")   // 11 天前，应删除
	fresh := filepath.Join(dir, "keydock-2026-12-11.log") // 1 天前，应保留
	today := filepath.Join(dir, "keydock-2026-12-12.log") // 当天，应保留
	other := filepath.Join(dir, "other.log")              // 非本项目日志，应保留
	for _, p := range []string{old, fresh, today, other} {
		writeFile(t, p, []byte("x\n"))
	}

	if err := l.Cleanup(3); err != nil {
		t.Fatalf("Cleanup 失败: %v", err)
	}

	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Errorf("超过保留期的 %s 应被删除，实际 err=%v", filepath.Base(old), err)
	}
	for _, p := range []string{fresh, today, other} {
		if _, err := os.Stat(p); err != nil {
			t.Errorf("应保留 %s，实际 err=%v", filepath.Base(p), err)
		}
	}
}

func splitLines(s string) []string {
	var out []string
	for _, line := range strings.Split(s, "\n") {
		if strings.TrimSpace(line) != "" {
			out = append(out, line)
		}
	}
	return out
}

func hasAnyPrefix(s string, prefixes []string) bool {
	for _, p := range prefixes {
		if strings.HasPrefix(s, p) {
			return true
		}
	}
	return false
}
