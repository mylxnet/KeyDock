package backup

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"keydock/internal/store"
)

func newSchedulerEnv(t *testing.T, start time.Time, loc *time.Location) (*Service, *store.Store, *fakeClock, string) {
	t.Helper()
	root := t.TempDir()
	clock := &fakeClock{t: start}
	st, err := store.OpenWith(filepath.Join(root, "data", "keydock.db"), store.Options{Now: clock.now})
	if err != nil {
		t.Fatalf("打开测试库失败: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	svc := New(st, root, clock.now, nil)
	svc.SetLocation(loc)
	return svc, st, clock, root
}

func TestTickBackupOnceAndFailure(t *testing.T) {
	loc := mustLocation(t, "Asia/Shanghai")
	start := time.Date(2026, 12, 12, 2, 59, 0, 0, loc)
	svc, st, clock, root := newSchedulerEnv(t, start, loc)

	if err := st.SetSettings(map[string]string{
		SettingFreq: "day", SettingTime: "03:00", SettingKeep: "3", SettingDir: "backup",
		SettingWeekday: "1", SettingMonthday: "1",
	}); err != nil {
		t.Fatal(err)
	}

	tickAt := func(at time.Time) error {
		clock.t = at
		return svc.Tick(at)
	}

	// 未到点不执行。
	if err := tickAt(time.Date(2026, 12, 12, 2, 59, 30, 0, loc)); err != nil {
		t.Fatalf("未到点 Tick 失败: %v", err)
	}
	if n := countKind(t, st, KindAuto); n != 0 {
		t.Fatalf("未到点不应备份，实际 %d 份", n)
	}

	// 到点执行一次；同一分钟再次 Tick 不重复。
	if err := tickAt(time.Date(2026, 12, 12, 3, 0, 5, 0, loc)); err != nil {
		t.Fatalf("到点 Tick 失败: %v", err)
	}
	if err := tickAt(time.Date(2026, 12, 12, 3, 0, 45, 0, loc)); err != nil {
		t.Fatalf("同一分钟再次 Tick 失败: %v", err)
	}
	if n := countKind(t, st, KindAuto); n != 1 {
		t.Fatalf("同一分钟应只备份一次，实际 %d 份", n)
	}
	if v, ok, _ := st.GetSetting(SettingLastAt); !ok || v == "" {
		t.Fatal("成功后备份应写入 last_at")
	}

	// 手动备份在清理时不受影响。
	if _, err := svc.Run(KindManual); err != nil {
		t.Fatal(err)
	}

	// 连续 5 天（已执行 1 次，再执行 4 次），keep=3 应只剩 3 份 auto。
	for day := 13; day <= 16; day++ {
		if err := tickAt(time.Date(2026, 12, day, 3, 0, 5, 0, loc)); err != nil {
			t.Fatalf("12-%d Tick 失败: %v", day, err)
		}
	}
	if n := countKind(t, st, KindAuto); n != 3 {
		t.Fatalf("keep=3 时 auto 应剩 3 份，实际 %d 份", n)
	}
	if n := countKind(t, st, KindManual); n != 1 {
		t.Fatalf("manual 备份不应被清理，实际 %d 份", n)
	}

	// 失败：让备份目录被普通文件占用，写入 last_error。
	if err := os.WriteFile(filepath.Join(root, "blocked"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting(SettingDir, "blocked"); err != nil {
		t.Fatal(err)
	}
	if err := tickAt(time.Date(2026, 12, 17, 3, 0, 5, 0, loc)); err == nil {
		t.Fatal("备份目录不可用时 Tick 应返回错误")
	}
	if v, ok, _ := st.GetSetting(SettingLastError); !ok || v == "" {
		t.Fatal("失败后应写入 last_error")
	}
	before := countKind(t, st, KindAuto)

	// 恢复目录后下一次到点成功，应清空 last_error（keep=3，新增后仍保留 3 份）。
	if err := os.Remove(filepath.Join(root, "blocked")); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting(SettingDir, "backup"); err != nil {
		t.Fatal(err)
	}
	recoveredAt := time.Date(2026, 12, 17, 3, 1, 5, 0, loc)
	if err := tickAt(recoveredAt); err != nil {
		t.Fatalf("恢复后 Tick 失败: %v", err)
	}
	if n := countKind(t, st, KindAuto); n != before {
		t.Fatalf("keep=3 时恢复后仍应保留 3 份 auto，实际 %d", n)
	}
	if v, ok, _ := st.GetSetting(SettingLastAt); !ok || v != strconv.FormatInt(recoveredAt.UnixMilli(), 10) {
		t.Fatalf("恢复后应更新 last_at，实际 ok=%v value=%q", ok, v)
	}
	if v, ok, _ := st.GetSetting(SettingLastError); !ok || v != "" {
		t.Fatalf("成功后应清空 last_error，实际 ok=%v value=%q", ok, v)
	}
}

func TestTickMaintenanceAt0330(t *testing.T) {
	loc := mustLocation(t, "Asia/Shanghai")
	start := time.Date(2026, 12, 13, 3, 31, 0, 0, loc)
	svc, st, clock, _ := newSchedulerEnv(t, start, loc)
	if err := st.SetSetting(SettingFreq, "off"); err != nil {
		t.Fatal(err)
	}

	old := time.Date(2026, 8, 1, 0, 0, 0, 0, time.UTC).UnixMilli()
	if _, err := st.PutItemWithHistory(store.Item{
		ID: "item_0001", Cipher: "x", Rev: 1, UpdatedAt: old, Deleted: true, DeletedAt: old,
	}, nil, "delete"); err != nil {
		t.Fatal(err)
	}
	if err := st.PutSession(store.Session{
		TokenHash: []byte{1, 2, 3}, DeviceID: "dev", CreatedAt: old, ExpiresAt: old,
	}); err != nil {
		t.Fatal(err)
	}

	clock.t = start
	if err := svc.Tick(start); err != nil {
		t.Fatalf("03:31 Tick 失败: %v", err)
	}
	if _, err := st.GetItem("item_0001"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("满 90 天条目应被清除，实际 %v", err)
	}
	if _, err := st.GetSession([]byte{1, 2, 3}); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("过期令牌应被清除，实际 %v", err)
	}

	// 同一天再次 Tick 不再执行清理。
	if _, err := st.PutItemWithHistory(store.Item{
		ID: "item_0002", Cipher: "x", Rev: 1, UpdatedAt: old, Deleted: true, DeletedAt: old,
	}, nil, "delete"); err != nil {
		t.Fatal(err)
	}
	clock.t = start.Add(time.Minute)
	if err := svc.Tick(clock.t); err != nil {
		t.Fatal(err)
	}
	if _, err := st.GetItem("item_0002"); err != nil {
		t.Fatalf("同一天不应重复清理，item_0002 应仍存在，实际 %v", err)
	}
}

// TestStartupCatchUpMissedBackup 覆盖 C3-0：停机跨过计划点后启动补做最近一次。
func TestStartupCatchUpMissedBackup(t *testing.T) {
	loc := mustLocation(t, "Asia/Shanghai")

	// 跨过 1 个计划点：Dec 11 03:00 错过，启动于 Dec 12 02:00。
	t.Run("跨过一个计划点补一次", func(t *testing.T) {
		start := time.Date(2026, 12, 12, 2, 0, 0, 0, loc)
		svc, st, clock, _ := newSchedulerEnv(t, start, loc)
		setDaySettings(t, st)
		if err := st.SetSetting(SettingLastAt, strconv.FormatInt(
			time.Date(2026, 12, 10, 3, 0, 0, 0, loc).UnixMilli(), 10)); err != nil {
			t.Fatal(err)
		}
		if err := svc.Tick(start); err != nil {
			t.Fatalf("启动首次 Tick 失败: %v", err)
		}
		if n := countKind(t, st, KindAuto); n != 1 {
			t.Fatalf("启动补做后 auto = %d, want 1", n)
		}
		// 下一分钟不应重复补做。
		clock.t = start.Add(time.Minute)
		if err := svc.Tick(clock.t); err != nil {
			t.Fatal(err)
		}
		if n := countKind(t, st, KindAuto); n != 1 {
			t.Fatalf("重复 Tick 后 auto = %d, want 1", n)
		}
	})

	// 跨过 3 个计划点：Dec 9/10/11，只补最近一次。
	t.Run("跨过三个计划点只补一次", func(t *testing.T) {
		start := time.Date(2026, 12, 12, 2, 0, 0, 0, loc)
		svc, st, clock, _ := newSchedulerEnv(t, start, loc)
		setDaySettings(t, st)
		if err := st.SetSetting(SettingLastAt, strconv.FormatInt(
			time.Date(2026, 12, 8, 3, 0, 0, 0, loc).UnixMilli(), 10)); err != nil {
			t.Fatal(err)
		}
		if err := svc.Tick(start); err != nil {
			t.Fatalf("启动首次 Tick 失败: %v", err)
		}
		if n := countKind(t, st, KindAuto); n != 1 {
			t.Fatalf("跨过三个计划点应只补 1 份，实际 %d", n)
		}
		clock.t = start.Add(time.Minute)
		if err := svc.Tick(clock.t); err != nil {
			t.Fatal(err)
		}
		if n := countKind(t, st, KindAuto); n != 1 {
			t.Fatalf("后续 Tick 不应再补，实际 %d", n)
		}
	})

	// 已备份过（last_at 不早于最近计划点）不补做。
	t.Run("已备份过不补", func(t *testing.T) {
		start := time.Date(2026, 12, 12, 2, 0, 0, 0, loc)
		svc, st, _, _ := newSchedulerEnv(t, start, loc)
		setDaySettings(t, st)
		if err := st.SetSetting(SettingLastAt, strconv.FormatInt(
			time.Date(2026, 12, 11, 3, 0, 0, 0, loc).UnixMilli(), 10)); err != nil {
			t.Fatal(err)
		}
		if err := svc.Tick(start); err != nil {
			t.Fatalf("Tick 失败: %v", err)
		}
		if n := countKind(t, st, KindAuto); n != 0 {
			t.Fatalf("已备份过不应补做，实际 auto = %d", n)
		}
	})
}

// setDaySettings 写入每天 03:00 的自动备份设置。
func setDaySettings(t *testing.T, st *store.Store) {
	t.Helper()
	if err := st.SetSettings(map[string]string{
		SettingFreq: "day", SettingTime: "03:00", SettingKeep: "3", SettingDir: "backup",
		SettingWeekday: "1", SettingMonthday: "1",
	}); err != nil {
		t.Fatal(err)
	}
}

func countKind(t *testing.T, st *store.Store, kind Kind) int {
	t.Helper()
	list, err := st.ListBackups()
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, b := range list {
		if b.Kind == string(kind) {
			n++
		}
	}
	return n
}
