package backuppkg

// S3-T01 停机补备份（stage3_interfaces.md 第 0 节 → stage2d_interfaces.md 第 7 节）：
// 启动后首次 Tick 时，若最近一个计划时刻 dueAt 早于启动时刻、且 backup.last_at < dueAt，
// 立即执行一次 Run(auto)+Prune；只补最近一次，不追补更早的。
// 只调用接口约定的导出符号（backup.New / Tick / Run / Prune），注入时钟控制「启动时刻」。

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"keydock/internal/backup"
	"keydock/internal/store"
)

// s3Settings 返回第 1 节默认设置，调用方按需覆盖。
func s3Settings(over map[string]string) map[string]string {
	kv := s2dBaseSettings()
	for k, v := range over {
		kv[k] = v
	}
	return kv
}

// s3LastAt 返回 day 当天 hhmm 之后 5 秒的毫秒时间戳，用于表示「已成功备份过」。
func s3LastAt(day time.Time, hhmm string) string {
	var h, m int
	if _, err := fmt.Sscanf(hhmm, "%d:%d", &h, &m); err != nil {
		panic("s3LastAt: 非法时间 " + hhmm)
	}
	at := time.Date(day.Year(), day.Month(), day.Day(), h, m, 5, 0, day.Location())
	return strconv.FormatInt(at.UnixMilli(), 10)
}

// s3Setup 准备临时 root + 真实库；lastAt 非空时直接写入 backup.last_at。
func s3Setup(t *testing.T, lastAt string) (root string, st *store.Store, dbPath string) {
	t.Helper()
	dir := tempDir(t)
	root = filepath.Join(dir, "root")
	if err := os.MkdirAll(filepath.Join(root, "backup"), 0o755); err != nil {
		t.Fatalf("建备份目录失败: %v", err)
	}
	st, dbPath = openStore(t, dir)
	if lastAt != "" {
		setBackupSettings(t, st, map[string]string{"backup.last_at": lastAt})
	}
	return root, st, dbPath
}

// s3Tick 创建新服务（模拟进程启动）并执行首次 Tick。
func s3Tick(t *testing.T, st *store.Store, root string, startup time.Time) {
	t.Helper()
	svc := newService(t, st, root, func() time.Time { return startup })
	if err := svc.Tick(startup); err != nil {
		t.Fatalf("启动后首次 Tick 失败: %v", err)
	}
}

// TestS3T01CatchUpOneMissed 停机跨过 1 个计划点后启动 → 补 1 次。
func TestS3T01CatchUpOneMissed(t *testing.T) {
	loc := shanghai(t)
	// 6-09 03:00 成功备份；此后停机，6-10 10:00 启动。
	lastAt := s3LastAt(time.Date(2026, 6, 9, 0, 0, 0, 0, loc), "03:00")
	root, st, dbPath := s3Setup(t, lastAt)
	setBackupSettings(t, st, s3Settings(nil))

	startup := time.Date(2026, 6, 10, 10, 0, 0, 0, loc)
	svc := newService(t, st, root, func() time.Time { return startup })

	if err := svc.Tick(startup); err != nil {
		t.Fatalf("启动后首次 Tick 失败: %v", err)
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 1 {
		t.Errorf("错过 1 个计划点后 auto 记录 = %d，期望 1（补做最近一次）", n)
	}
	if n := countFiles(t, filepath.Join(root, "backup"), ".db"); n != 1 {
		t.Errorf("备份文件数 = %d，期望 1", n)
	}
	lastAfter := queryString(t, dbPath, `SELECT value FROM settings WHERE key='backup.last_at'`)
	if lastAfter == "" || lastAfter == lastAt {
		t.Errorf("补做成功后 backup.last_at 未更新：前 %q 后 %q", lastAt, lastAfter)
	}

	// 同一进程内再次 Tick 不得重复补做。
	if err := svc.Tick(startup.Add(30 * time.Second)); err != nil {
		t.Fatalf("第二次 Tick 失败: %v", err)
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 1 {
		t.Errorf("重复 Tick 后 auto 记录 = %d，期望仍为 1", n)
	}
}

// TestS3T01CatchUpOnlyLatest 跨过 3 个计划点 → 只补 1 次，不追补更早。
func TestS3T01CatchUpOnlyLatest(t *testing.T) {
	loc := shanghai(t)
	// 6-07 03:00 后停机，6-08、6-09、6-10 三个计划点全部错过。
	lastAt := s3LastAt(time.Date(2026, 6, 7, 0, 0, 0, 0, loc), "03:00")
	root, st, dbPath := s3Setup(t, lastAt)
	setBackupSettings(t, st, s3Settings(nil))

	startup := time.Date(2026, 6, 10, 10, 0, 0, 0, loc)
	s3Tick(t, st, root, startup)

	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 1 {
		t.Errorf("错过 3 个计划点后 auto 记录 = %d，期望 1（只补最近一次）", n)
	}
	if n := countFiles(t, filepath.Join(root, "backup"), ".db"); n != 1 {
		t.Errorf("备份文件数 = %d，期望 1", n)
	}
}

// TestS3T01StartupBeforeTodaysDue 计划点 03:00，02:00 启动；前一天的 03:00 已错过 → 补 1 次。
func TestS3T01StartupBeforeTodaysDue(t *testing.T) {
	loc := shanghai(t)
	// 6-08 03:00 备份后停机，6-09 的 03:00 错过；6-10 02:00 启动（当天 03:00 尚未到）。
	lastAt := s3LastAt(time.Date(2026, 6, 8, 0, 0, 0, 0, loc), "03:00")
	root, st, dbPath := s3Setup(t, lastAt)
	setBackupSettings(t, st, s3Settings(nil))

	startup := time.Date(2026, 6, 10, 2, 0, 0, 0, loc)
	s3Tick(t, st, root, startup)

	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 1 {
		t.Errorf("02:00 启动（前一天的 03:00 已错过）auto 记录 = %d，期望 1", n)
	}
}

// TestS3T01NoCatchUpWhenBackedUp 今天计划点已成功备份 → 启动时不补。
func TestS3T01NoCatchUpWhenBackedUp(t *testing.T) {
	loc := shanghai(t)
	// 6-10 03:00 已备份成功（记录时间 03:00:05）。
	lastAt := s3LastAt(time.Date(2026, 6, 10, 0, 0, 0, 0, loc), "03:00")
	root, st, dbPath := s3Setup(t, lastAt)
	setBackupSettings(t, st, s3Settings(nil))

	startup := time.Date(2026, 6, 10, 10, 0, 0, 0, loc)
	s3Tick(t, st, root, startup)

	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 0 {
		t.Errorf("今天已备份过，启动后 auto 记录 = %d，期望 0", n)
	}
	if n := countFiles(t, filepath.Join(root, "backup"), ".db"); n != 0 {
		t.Errorf("今天已备份过，启动后备份文件数 = %d，期望 0", n)
	}
}

// TestS3T01CatchUpRespectsKeep 补做后按 keep 清理：keep=1 时只保留 1 份 auto。
func TestS3T01CatchUpRespectsKeep(t *testing.T) {
	loc := shanghai(t)
	lastAt := s3LastAt(time.Date(2026, 6, 7, 0, 0, 0, 0, loc), "03:00")
	root, st, dbPath := s3Setup(t, lastAt)
	setBackupSettings(t, st, s3Settings(map[string]string{"backup.keep": "1"}))

	// 停机前已有 2 份 auto。
	base := time.Date(2026, 6, 6, 3, 0, 0, 0, loc)
	pre := newService(t, st, root, func() time.Time { return base })
	for i := 0; i < 2; i++ {
		if _, err := pre.Run(backup.Kind("auto")); err != nil {
			t.Fatalf("预置 auto 备份失败: %v", err)
		}
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 2 {
		t.Fatalf("预置后 auto 记录 = %d，期望 2", n)
	}

	startup := time.Date(2026, 6, 10, 10, 0, 0, 0, loc)
	s3Tick(t, st, root, startup)

	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 1 {
		t.Errorf("keep=1 补做并清理后 auto 记录 = %d，期望 1", n)
	}
	if n := countFiles(t, filepath.Join(root, "backup"), ".db"); n != 1 {
		t.Errorf("keep=1 补做并清理后备份文件数 = %d，期望 1", n)
	}
}

// TestS3T01FreqOffNoCatchUp 自动备份关闭时不补做。
func TestS3T01FreqOffNoCatchUp(t *testing.T) {
	loc := shanghai(t)
	root, st, dbPath := s3Setup(t, "")
	setBackupSettings(t, st, s3Settings(map[string]string{"backup.freq": "off"}))

	startup := time.Date(2026, 6, 10, 10, 0, 0, 0, loc)
	s3Tick(t, st, root, startup)

	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups`); n != 0 {
		t.Errorf("freq=off 时补做产生了 %d 条备份记录，期望 0", n)
	}
}
