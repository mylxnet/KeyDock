package blackbox

// 阶段 2a 日志黑盒测试（S2a-T06）：Redact 五种形式与大小写、日志文件不含原始值、
// 跨天切换文件、New 与跨天时的 14 天清理。

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"keydock/internal/logx"
)

// S2a-T06 Redact：五种键名、大小写不敏感，值一律替换为 ***。
func TestS2aT06Redact(t *testing.T) {
	const secret = "S3cr3t-Value-42"
	cases := []struct {
		name string
		in   string
	}{
		{"authorization-bearer", "Authorization: Bearer " + secret},
		{"authkey-json", `{"authKey":"` + secret + `"}`},
		{"cipher-json", `{"cipher":"` + secret + `"}`},
		{"token-json", `{"token":"` + secret + `"}`},
		{"wrappedvk-json", `{"wrappedVK":"` + secret + `"}`},
		{"authorization-lower", "authorization: bearer " + secret},
		{"authkey-upper", `{"AUTHKEY":"` + secret + `"}`},
		{"cipher-upper", `{"CIPHER":"` + secret + `"}`},
		{"token-mixed", `{"Token":"` + secret + `"}`},
		{"wrappedvk-mixed", `{"WrappedVk":"` + secret + `"}`},
	}
	for _, tc := range cases {
		out := logx.Redact(tc.in)
		if strings.Contains(out, secret) {
			t.Errorf("%s: Redact 后仍含原始值: %q", tc.name, out)
		}
		if !strings.Contains(out, "***") {
			t.Errorf("%s: Redact 后未出现 ***: %q", tc.name, out)
		}
	}

	// 不含敏感键的普通文本不应被破坏。
	plain := "GET /api/v1/status 200 ip=10.0.0.1"
	if out := logx.Redact(plain); out != plain {
		t.Errorf("普通文本被改动: %q -> %q", plain, out)
	}
	if logx.KeepDays != 14 {
		t.Errorf("logx.KeepDays=%d，期望 14", logx.KeepDays)
	}
}

// S2a-T06 *f 方法输出前脱敏：stdout 与文件中都不出现原始值。
func TestS2aT06LogOutputRedacted(t *testing.T) {
	dir := testTempDir(t)
	var out bytes.Buffer
	now := func() time.Time { return time.Date(2026, 12, 12, 9, 0, 0, 0, time.Local) }

	l, err := logx.New(&out, dir, "INFO", now)
	if err != nil {
		t.Fatalf("logx.New 失败: %v", err)
	}
	l.Infof("Authorization: Bearer top-secret-token")
	l.Infof(`{"cipher":"cipher-secret-value"}`)
	l.Infof(`{"authKey":"auth-secret-value"}`)
	l.Warnf(`{"token":"token-secret-value"}`)
	l.Errorf(`{"wrappedVK":"vk-secret-value"}`)
	if err := l.Close(); err != nil {
		t.Fatalf("Close 失败: %v", err)
	}

	file := filepath.Join(dir, "keydock-2026-12-12.log")
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatalf("读取当日日志失败: %v", err)
	}
	content := string(data)
	for _, secret := range []string{
		"top-secret-token", "cipher-secret-value", "auth-secret-value",
		"token-secret-value", "vk-secret-value",
	} {
		if strings.Contains(content, secret) {
			t.Errorf("日志文件含原始敏感值 %q", secret)
		}
		if strings.Contains(out.String(), secret) {
			t.Errorf("stdout 含原始敏感值 %q", secret)
		}
	}
	if !strings.Contains(content, "***") {
		t.Errorf("日志文件未出现脱敏标记 ***")
	}
}

// S2a-T06 跨天切换文件，并在切换时再次执行 14 天清理。
func TestS2aT06DailySwitchAndCleanup(t *testing.T) {
	dir := testTempDir(t)
	// 预置过期与未过期日志文件，验证 New 时的清理。
	writeFile(t, filepath.Join(dir, "keydock-2026-11-01.log"), []byte("old\n"))
	writeFile(t, filepath.Join(dir, "keydock-2026-11-27.log"), []byte("15-days\n"))
	writeFile(t, filepath.Join(dir, "keydock-2026-11-29.log"), []byte("13-days\n"))
	writeFile(t, filepath.Join(dir, "keydock-2026-12-11.log"), []byte("recent\n"))
	writeFile(t, filepath.Join(dir, "keep.txt"), []byte("unrelated\n"))

	nowVal := time.Date(2026, 12, 12, 10, 0, 0, 0, time.Local)
	now := func() time.Time { return nowVal }
	var out bytes.Buffer

	l, err := logx.New(&out, dir, "INFO", now)
	if err != nil {
		t.Fatalf("logx.New 失败: %v", err)
	}

	for _, name := range []string{"keydock-2026-11-01.log", "keydock-2026-11-27.log"} {
		if _, err := os.Stat(filepath.Join(dir, name)); !os.IsNotExist(err) {
			t.Errorf("New 时未清理超过 14 天的日志 %s: err=%v", name, err)
		}
	}
	for _, name := range []string{"keydock-2026-11-29.log", "keydock-2026-12-11.log", "keep.txt"} {
		if _, err := os.Stat(filepath.Join(dir, name)); err != nil {
			t.Errorf("New 误删了 %s: %v", name, err)
		}
	}

	l.Infof("day-one")
	writeFile(t, filepath.Join(dir, "keydock-2026-10-01.log"), []byte("stale\n"))

	// 跨天：应切换到新文件，并在切换时清理过期文件。
	nowVal = time.Date(2026, 12, 13, 0, 1, 0, 0, time.Local)
	l.Infof("day-two")
	if err := l.Close(); err != nil {
		t.Fatalf("Close 失败: %v", err)
	}

	day1 := filepath.Join(dir, "keydock-2026-12-12.log")
	day2 := filepath.Join(dir, "keydock-2026-12-13.log")
	d1, err := os.ReadFile(day1)
	if err != nil {
		t.Fatalf("读取 day1 日志失败: %v", err)
	}
	d2, err := os.ReadFile(day2)
	if err != nil {
		t.Fatalf("读取 day2 日志失败: %v", err)
	}
	if !strings.Contains(string(d1), "day-one") {
		t.Errorf("day1 文件内容不符: %q", d1)
	}
	if !strings.Contains(string(d2), "day-two") {
		t.Errorf("day2 文件内容不符: %q", d2)
	}
	if strings.Contains(string(d2), "day-one") {
		t.Errorf("跨天后 day-one 写入了新文件")
	}
	if _, err := os.Stat(filepath.Join(dir, "keydock-2026-10-01.log")); !os.IsNotExist(err) {
		t.Errorf("跨天时未清理过期日志: err=%v", err)
	}
}
