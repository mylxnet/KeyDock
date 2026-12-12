package logx

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func fixedClock(t time.Time) func() time.Time { return func() time.Time { return t } }

func TestLevelFiltering(t *testing.T) {
	var buf bytes.Buffer
	dir := t.TempDir()
	now := time.Date(2026, 12, 12, 17, 35, 0, 0, time.FixedZone("CST", 8*3600))
	l, err := New(&buf, dir, "WARN", fixedClock(now))
	if err != nil {
		t.Fatalf("New 失败: %v", err)
	}
	defer l.Close()

	l.Debugf("debug-msg")
	l.Infof("info-msg")
	l.Warnf("warn-msg")
	l.Errorf("error-msg")

	out := buf.String()
	if strings.Contains(out, "debug-msg") || strings.Contains(out, "info-msg") {
		t.Fatalf("低级别日志不应输出: %q", out)
	}
	if !strings.Contains(out, "warn-msg") || !strings.Contains(out, "error-msg") {
		t.Fatalf("WARN/ERROR 日志缺失: %q", out)
	}
}

func TestLineFormat(t *testing.T) {
	var buf bytes.Buffer
	dir := t.TempDir()
	now := time.Date(2026, 12, 12, 17, 35, 0, 0, time.FixedZone("CST", 8*3600))
	l, err := New(&buf, dir, "DEBUG", fixedClock(now))
	if err != nil {
		t.Fatalf("New 失败: %v", err)
	}
	defer l.Close()

	l.Infof("hello %d", 1)
	line := buf.String()
	want := "2026-12-12T17:35:00+08:00 INFO  hello 1\n"
	if line != want {
		t.Fatalf("行格式不符:\n got=%q\nwant=%q", line, want)
	}

	// 同时写入当天文件。
	data, err := os.ReadFile(filepath.Join(dir, "keydock-2026-12-12.log"))
	if err != nil {
		t.Fatalf("读取日志文件失败: %v", err)
	}
	if string(data) != want {
		t.Fatalf("日志文件内容不符: %q", string(data))
	}
}

func TestDailyRotation(t *testing.T) {
	var buf bytes.Buffer
	dir := t.TempDir()
	cur := time.Date(2026, 12, 12, 23, 59, 0, 0, time.Local)
	l, err := New(&buf, dir, "INFO", func() time.Time { return cur })
	if err != nil {
		t.Fatalf("New 失败: %v", err)
	}
	defer l.Close()

	l.Infof("day1")
	cur = cur.Add(2 * time.Minute) // 跨天
	l.Infof("day2")

	if _, err := os.Stat(filepath.Join(dir, "keydock-2026-12-12.log")); err != nil {
		t.Fatalf("第一天日志文件不存在: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "keydock-2026-12-13.log")); err != nil {
		t.Fatalf("第二天日志文件不存在: %v", err)
	}
}

func TestCleanup(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.Local)
	l, err := New(&bytes.Buffer{}, dir, "INFO", fixedClock(now))
	if err != nil {
		t.Fatalf("New 失败: %v", err)
	}
	defer l.Close()

	mk := func(name string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mk("keydock-2026-12-01.log") // 11 天前
	mk("keydock-2026-11-20.log") // 22 天前
	mk("other.log")              // 不匹配，保留
	mk("keydock-2026-12-12.log") // 今天

	if err := l.Cleanup(14); err != nil {
		t.Fatalf("Cleanup 失败: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "keydock-2026-12-01.log")); err != nil {
		t.Fatalf("14 天内的日志不应删除: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "keydock-2026-11-20.log")); !os.IsNotExist(err) {
		t.Fatalf("超过保留天数的日志应删除，err=%v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "other.log")); err != nil {
		t.Fatalf("非 keydock 日志不应删除: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "keydock-2026-12-12.log")); err != nil {
		t.Fatalf("当天日志不应删除: %v", err)
	}
}

func TestInvalidLevel(t *testing.T) {
	if _, err := New(&bytes.Buffer{}, t.TempDir(), "TRACE", time.Now); err == nil {
		t.Fatal("非法级别应返回错误")
	}
}

func TestRedact(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"Authorization: Bearer abc123def", "Authorization: Bearer ***"},
		{"authorization: bearer TOKEN-xyz", "authorization: bearer ***"},
		{`{"authKey":"secret-auth"}`, `{"authKey":"***"}`},
		{`{"AUTHKEY":"secret-auth"}`, `{"AUTHKEY":"***"}`},
		{`{"AuthKey" : "secret-auth"}`, `{"AuthKey" : "***"}`},
		{`{"cipher":"secret-cipher"}`, `{"cipher":"***"}`},
		{`{"Cipher":"secret-cipher"}`, `{"Cipher":"***"}`},
		{`{"token":"secret-token"}`, `{"token":"***"}`},
		{`{"TOKEN":"secret-token"}`, `{"TOKEN":"***"}`},
		{`{"wrappedVK":"secret-vk"}`, `{"wrappedVK":"***"}`},
		{`{"wrappedvk":"secret-vk"}`, `{"wrappedvk":"***"}`},
		{`{"wrappedVK": "secret-vk"}`, `{"wrappedVK": "***"}`},
		// 非敏感键与普通文本保持不变。
		{`{"name":"device","id":"abc"}`, `{"name":"device","id":"abc"}`},
		{"hello world", "hello world"},
	}
	for _, c := range cases {
		if got := Redact(c.in); got != c.want {
			t.Fatalf("Redact(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestLogfRedacts(t *testing.T) {
	var buf bytes.Buffer
	dir := t.TempDir()
	now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.Local)
	l, err := New(&buf, dir, "DEBUG", fixedClock(now))
	if err != nil {
		t.Fatalf("New 失败: %v", err)
	}
	defer l.Close()

	l.Infof("login Authorization: Bearer raw-token-123")
	l.Infof(`push {"authKey":"raw-auth","cipher":"raw-cipher","token":"raw-token","wrappedVK":"raw-vk"}`)

	text := buf.String()
	for _, secret := range []string{"raw-token-123", "raw-auth", "raw-cipher", "raw-token", "raw-vk"} {
		if strings.Contains(text, secret) {
			t.Fatalf("stdout 中不应出现原始敏感值 %q: %s", secret, text)
		}
	}
	data, err := os.ReadFile(filepath.Join(dir, "keydock-2026-12-12.log"))
	if err != nil {
		t.Fatalf("读取日志文件失败: %v", err)
	}
	fileText := string(data)
	for _, secret := range []string{"raw-token-123", "raw-auth", "raw-cipher", "raw-token", "raw-vk"} {
		if strings.Contains(fileText, secret) {
			t.Fatalf("日志文件中不应出现原始敏感值 %q: %s", secret, fileText)
		}
	}
	if !strings.Contains(fileText, "***") {
		t.Fatalf("日志文件应包含 *** 占位: %s", fileText)
	}
}

func TestNewCleansOldLogs(t *testing.T) {
	if KeepDays != 14 {
		t.Fatalf("KeepDays = %d, want 14", KeepDays)
	}
	dir := t.TempDir()
	now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.Local)
	for _, name := range []string{"keydock-2026-11-20.log", "keydock-2026-12-10.log", "other.log"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	l, err := New(&bytes.Buffer{}, dir, "INFO", fixedClock(now))
	if err != nil {
		t.Fatalf("New 失败: %v", err)
	}
	defer l.Close()

	if _, err := os.Stat(filepath.Join(dir, "keydock-2026-11-20.log")); !os.IsNotExist(err) {
		t.Fatalf("New 应立即清理超过 14 天的日志，err=%v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "keydock-2026-12-10.log")); err != nil {
		t.Fatalf("14 天内的日志不应删除: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "other.log")); err != nil {
		t.Fatalf("非 keydock 日志不应删除: %v", err)
	}
}

func TestRotationCleansOldLogs(t *testing.T) {
	dir := t.TempDir()
	cur := time.Date(2026, 12, 12, 23, 59, 0, 0, time.Local)
	l, err := New(&bytes.Buffer{}, dir, "INFO", func() time.Time { return cur })
	if err != nil {
		t.Fatalf("New 失败: %v", err)
	}
	defer l.Close()

	// New 之后再放一个过期文件，验证跨天时也会清理。
	old := filepath.Join(dir, "keydock-2026-11-01.log")
	if err := os.WriteFile(old, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	cur = cur.Add(2 * time.Minute) // 跨天到 12-13
	l.Infof("day2")

	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatalf("跨天后应清理过期日志，err=%v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "keydock-2026-12-13.log")); err != nil {
		t.Fatalf("跨天后新日志文件不存在: %v", err)
	}
}
