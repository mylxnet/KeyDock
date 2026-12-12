package backup

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"keydock/internal/store"
)

func mustLocation(t *testing.T, name string) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation(name)
	if err != nil {
		t.Fatalf("加载时区 %s 失败: %v", name, err)
	}
	return loc
}

func TestNextAt(t *testing.T) {
	loc := mustLocation(t, "Asia/Shanghai")
	at := func(y int, mo time.Month, d, h, mi int) time.Time {
		return time.Date(y, mo, d, h, mi, 0, 0, loc)
	}

	tests := []struct {
		name     string
		freq     string
		weekday  int
		monthday int
		clock    string
		now      time.Time
		want     time.Time
	}{
		{"day-当天未到", "day", 1, 1, "03:00", at(2026, 12, 12, 2, 30), at(2026, 12, 12, 3, 0)},
		{"day-正好到点", "day", 1, 1, "03:00", at(2026, 12, 12, 3, 0), at(2026, 12, 13, 3, 0)},
		{"day-当天已过", "day", 1, 1, "03:00", at(2026, 12, 12, 23, 0), at(2026, 12, 13, 3, 0)},
		{"day-跨年", "day", 1, 1, "03:00", at(2026, 12, 31, 4, 0), at(2027, 1, 1, 3, 0)},
		{"week-周六到周一", "week", 1, 1, "03:00", at(2026, 12, 12, 4, 0), at(2026, 12, 14, 3, 0)},
		{"week-周一未到", "week", 1, 1, "03:00", at(2026, 12, 14, 2, 0), at(2026, 12, 14, 3, 0)},
		{"week-周一正好到点", "week", 1, 1, "03:00", at(2026, 12, 14, 3, 0), at(2026, 12, 21, 3, 0)},
		{"week-周一同日已过", "week", 1, 1, "03:00", at(2026, 12, 14, 4, 0), at(2026, 12, 21, 3, 0)},
		{"month-当月未到", "month", 1, 28, "03:00", at(2026, 12, 12, 0, 0), at(2026, 12, 28, 3, 0)},
		{"month-正好到点", "month", 1, 28, "03:00", at(2026, 12, 28, 3, 0), at(2027, 1, 28, 3, 0)},
		{"month-跨年", "month", 1, 28, "03:00", at(2026, 12, 28, 4, 0), at(2027, 1, 28, 3, 0)},
		{"month-跨月", "month", 1, 28, "03:00", at(2027, 1, 28, 4, 0), at(2027, 2, 28, 3, 0)},
		{"off", "off", 1, 1, "03:00", at(2026, 12, 12, 0, 0), time.Time{}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := NextAt(tc.freq, tc.weekday, tc.monthday, tc.clock, tc.now, loc)
			if !got.Equal(tc.want) {
				t.Fatalf("NextAt = %v, want %v", got, tc.want)
			}
		})
	}

	// UTC 输入换算为 Asia/Shanghai：UTC 18:30 = 上海次日 02:30，下次为上海 03:00。
	utcNow := time.Date(2026, 12, 11, 18, 30, 0, 0, time.UTC)
	got := NextAt("day", 1, 1, "03:00", utcNow, loc)
	want := time.Date(2026, 12, 11, 19, 0, 0, 0, time.UTC)
	if !got.Equal(want) {
		t.Fatalf("UTC 换算结果 = %v, want %v", got, want)
	}

	// 非法时间/频率返回零值。
	if z := NextAt("day", 1, 1, "25:00", utcNow, loc); !z.IsZero() {
		t.Fatalf("非法时间应返回零值，实际 %v", z)
	}
	if z := NextAt("bad", 1, 1, "03:00", utcNow, loc); !z.IsZero() {
		t.Fatalf("非法频率应返回零值，实际 %v", z)
	}
}

func TestRunAndPrune(t *testing.T) {
	root := t.TempDir()
	clock := &fakeClock{t: time.Date(2026, 12, 12, 12, 0, 0, 0, time.UTC)}
	st, err := store.OpenWith(filepath.Join(root, "data", "keydock.db"), store.Options{Now: clock.now})
	if err != nil {
		t.Fatalf("打开测试库失败: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	svc := New(st, root, clock.now, nil)

	// 手动备份不受清理影响。
	manual, err := svc.Run(KindManual)
	if err != nil {
		t.Fatalf("手动备份失败: %v", err)
	}
	if manual == "" {
		t.Fatal("手动备份文件名不能为空")
	}
	if _, err := os.Stat(filepath.Join(root, "backup", manual)); err != nil {
		t.Fatalf("手动备份文件不存在: %v", err)
	}

	// 生成 5 份 auto（同一秒内重名应自动追加 -1、-2……）。
	var names []string
	for i := 0; i < 5; i++ {
		name, err := svc.Run(KindAuto)
		if err != nil {
			t.Fatalf("第 %d 次自动备份失败: %v", i+1, err)
		}
		names = append(names, name)
		clock.advance(time.Second)
	}
	seen := map[string]bool{}
	for _, n := range names {
		if seen[n] {
			t.Fatalf("自动备份文件名重复: %s", n)
		}
		seen[n] = true
	}

	list, err := st.ListBackups()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 6 {
		t.Fatalf("备份记录数 = %d, want 6", len(list))
	}
	if list[0].CreatedAt < list[len(list)-1].CreatedAt {
		t.Fatalf("备份列表未按 created_at 降序: %+v", list)
	}
	for _, b := range list {
		if b.Kind == string(KindAuto) && b.File != "backup/"+filepath.Base(b.File) {
			t.Fatalf("auto 记录 file 应为相对 root 路径，实际 %q", b.File)
		}
	}

	removed, err := svc.Prune(3)
	if err != nil {
		t.Fatalf("Prune 失败: %v", err)
	}
	if removed != 2 {
		t.Fatalf("Prune 删除 %d 份, want 2", removed)
	}
	list, err = st.ListBackups()
	if err != nil {
		t.Fatal(err)
	}
	autoCount, manualCount := 0, 0
	for _, b := range list {
		switch b.Kind {
		case string(KindAuto):
			autoCount++
			if _, err := os.Stat(svc.PathFor(b.File)); err != nil {
				t.Fatalf("保留的 auto 文件不存在: %v", err)
			}
		case string(KindManual):
			manualCount++
		}
	}
	if autoCount != 3 || manualCount != 1 {
		t.Fatalf("清理后 auto=%d manual=%d, want 3/1", autoCount, manualCount)
	}

	// 再次 Prune 不应再删除。
	if n, err := svc.Prune(3); err != nil || n != 0 {
		t.Fatalf("第二次 Prune = %d, %v，want 0, nil", n, err)
	}

	// 自定义目录：新备份写入 bk2，旧目录文件仍在列表。
	if err := os.MkdirAll(filepath.Join(root, "bk2"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting(SettingDir, "bk2"); err != nil {
		t.Fatal(err)
	}
	name, err := svc.Run(KindManual)
	if err != nil {
		t.Fatalf("自定义目录备份失败: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "bk2", name)); err != nil {
		t.Fatalf("bk2 中未找到新备份: %v", err)
	}
	list, err = st.ListBackups()
	if err != nil {
		t.Fatal(err)
	}
	foundOld := false
	for _, b := range list {
		if b.File == "backup/"+manual {
			foundOld = true
		}
	}
	if !foundOld {
		t.Fatal("改目录后旧备份记录丢失")
	}
}

func TestRunDirNotUsable(t *testing.T) {
	root := t.TempDir()
	st, err := store.Open(filepath.Join(root, "data", "keydock.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	if err := os.WriteFile(filepath.Join(root, "blocked"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting(SettingDir, "blocked"); err != nil {
		t.Fatal(err)
	}
	svc := New(st, root, time.Now, nil)
	if _, err := svc.Run(KindAuto); err == nil {
		t.Fatal("备份目录被普通文件占用时应失败")
	}
}

type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time { return c.t }

func (c *fakeClock) advance(d time.Duration) { c.t = c.t.Add(d) }
