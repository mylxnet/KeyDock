package backuppkg

// S2d-T03 调度与备份保留（接口第 2 节）：Run 命名、Prune 只清 auto、Tick 到点只执行一次、
// 失败写 last_error、恢复后清空。只依据 stage2d_interfaces.md 第 2 节与 stage2d.md C2d-2/C2d-3。

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"keydock/internal/backup"
	"keydock/internal/store"
)

var (
	s2dAutoRe   = regexp.MustCompile(`^keydock-auto-\d{8}-\d{6}(-\d+)?\.db$`)
	s2dManualRe = regexp.MustCompile(`^keydock-manual-\d{8}-\d{6}(-\d+)?\.db$`)
)

// newService 统一构造备份服务；注入时钟由调用方控制。
func newService(t *testing.T, st *store.Store, root string, now func() time.Time) *backup.Service {
	t.Helper()
	return backup.New(st, root, now, nil)
}

// s2dBaseSettings 返回接口第 1 节的默认设置，供用例按需覆盖。
func s2dBaseSettings() map[string]string {
	return map[string]string{
		"backup.freq":     "day",
		"backup.weekday":  "1",
		"backup.monthday": "1",
		"backup.time":     "03:00",
		"backup.keep":     "30",
		"backup.dir":      "backup",
	}
}

// TestS2dT03RunAndPrune 覆盖 Run 的文件名、backups 记录与 Prune 只清 auto。
func TestS2dT03RunAndPrune(t *testing.T) {
	dir := tempDir(t)
	root := filepath.Join(dir, "root")
	if err := os.MkdirAll(filepath.Join(root, "backup"), 0o755); err != nil {
		t.Fatalf("建备份目录失败: %v", err)
	}
	st, dbPath := openStore(t, dir)
	setBackupSettings(t, st, s2dBaseSettings())

	loc := shanghai(t)
	cur := time.Date(2026, 3, 1, 3, 0, 0, 0, loc)
	svc := newService(t, st, root, func() time.Time { return cur })

	f1, err := svc.Run(backup.Kind("auto"))
	if err != nil {
		t.Fatalf("Run(auto) 失败: %v", err)
	}
	if !s2dAutoRe.MatchString(f1) {
		t.Errorf("auto 文件名 = %q，不符合 %s", f1, s2dAutoRe)
	}
	if strings.Contains(f1, "/") || strings.Contains(f1, `\`) {
		t.Errorf("Run 返回的文件名含目录: %q", f1)
	}
	p1 := filepath.Join(root, "backup", f1)
	if fi, err := os.Stat(p1); err != nil || fi.Size() == 0 {
		t.Fatalf("备份文件 %s 不存在或为空: %v", p1, err)
	}
	if got := queryString(t, dbPath, `SELECT file FROM backups WHERE kind='auto' ORDER BY created_at DESC LIMIT 1`); got != filepath.Join("backup", f1) {
		t.Errorf("backups.file = %q，期望相对 root 的 %q", got, filepath.Join("backup", f1))
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups`); n != 1 {
		t.Errorf("backups 记录数 = %d，期望 1", n)
	}

	// 同一秒再次备份：重名加 -1。
	f2, err := svc.Run(backup.Kind("auto"))
	if err != nil {
		t.Fatalf("第二次 Run(auto) 失败: %v", err)
	}
	if f2 == f1 {
		t.Fatalf("同一秒两次备份文件名相同: %q", f1)
	}
	if !s2dAutoRe.MatchString(f2) || !strings.Contains(f2, "-1.db") {
		t.Errorf("重名备份文件名 = %q，期望带 -1 后缀", f2)
	}
	if _, err := os.Stat(filepath.Join(root, "backup", f2)); err != nil {
		t.Errorf("重名备份文件不存在: %v", err)
	}

	// manual 命名与记录。
	fm, err := svc.Run(backup.Kind("manual"))
	if err != nil {
		t.Fatalf("Run(manual) 失败: %v", err)
	}
	if !s2dManualRe.MatchString(fm) {
		t.Errorf("manual 文件名 = %q，不符合 %s", fm, s2dManualRe)
	}

	// 再造 3 份 auto（共 5 份 auto），Prune(3) 只留最新 3 份，manual 不受影响。
	for i := 0; i < 3; i++ {
		cur = cur.Add(24 * time.Hour)
		if _, err := svc.Run(backup.Kind("auto")); err != nil {
			t.Fatalf("第 %d 次补建 auto 失败: %v", i+1, err)
		}
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 5 {
		t.Fatalf("Prune 前 auto 记录 = %d，期望 5", n)
	}
	removed, err := svc.Prune(3)
	if err != nil {
		t.Fatalf("Prune(3) 失败: %v", err)
	}
	if removed != 2 {
		t.Errorf("Prune(3) 删除数 = %d，期望 2", removed)
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 3 {
		t.Errorf("Prune 后 auto 记录 = %d，期望 3", n)
	}
	if n := countFiles(t, filepath.Join(root, "backup"), ".db"); n != 4 {
		t.Errorf("目录中备份文件 = %d，期望 4（3 auto + 1 manual）", n)
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='manual'`); n != 1 {
		t.Errorf("Prune 后 manual 记录 = %d，期望 1", n)
	}
	if _, err := os.Stat(filepath.Join(root, "backup", fm)); err != nil {
		t.Errorf("Prune 误删 manual 文件: %v", err)
	}

	// 最新 3 份 auto 必须仍在。
	var files []string
	db := mustOpen(t, dbPath)
	defer func() { _ = db.Close() }()
	rows, err := db.Query(`SELECT file FROM backups WHERE kind='auto' ORDER BY created_at DESC`)
	if err != nil {
		t.Fatalf("查询 auto 列表失败: %v", err)
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var f string
		if err := rows.Scan(&f); err != nil {
			t.Fatalf("读取 file 失败: %v", err)
		}
		files = append(files, f)
	}
	for _, f := range files {
		if _, err := os.Stat(filepath.Join(root, f)); err != nil {
			t.Errorf("保留下来的记录对应文件缺失: %s", f)
		}
	}
}

// TestS2dT03TickOncePerMinute 到点只执行一次，同一分钟重复 Tick 不重复备份。
func TestS2dT03TickOncePerMinute(t *testing.T) {
	dir := tempDir(t)
	root := filepath.Join(dir, "root")
	if err := os.MkdirAll(filepath.Join(root, "backup"), 0o755); err != nil {
		t.Fatalf("建备份目录失败: %v", err)
	}
	st, dbPath := openStore(t, dir)
	setBackupSettings(t, st, s2dBaseSettings())

	loc := shanghai(t)
	base := time.Date(2026, 3, 1, 3, 0, 0, 0, loc)
	cur := base
	svc := newService(t, st, root, func() time.Time { return cur })

	if err := svc.Tick(base); err != nil {
		t.Fatalf("到点 Tick 失败: %v", err)
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 1 {
		t.Fatalf("到点后 auto 记录 = %d，期望 1", n)
	}
	lastAt := queryInt(t, dbPath, `SELECT CAST(value AS INTEGER) FROM settings WHERE key='backup.last_at'`)
	if lastAt <= 0 {
		t.Errorf("backup.last_at 未更新")
	}

	// 同一分钟、同一秒、同分钟稍后均不重复执行。
	for _, d := range []time.Duration{0, time.Second, 30 * time.Second, 59 * time.Second} {
		if err := svc.Tick(base.Add(d)); err != nil {
			t.Fatalf("重复 Tick(%v) 失败: %v", d, err)
		}
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 1 {
		t.Errorf("同一分钟内重复 Tick 后 auto = %d，期望仍为 1", n)
	}

	// 未到点（当天 02:00）不执行。
	if err := svc.Tick(base.Add(-time.Hour)); err != nil {
		t.Fatalf("未到点 Tick 失败: %v", err)
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 1 {
		t.Errorf("未到点 Tick 后 auto = %d，期望仍为 1", n)
	}

	// 次日同一时刻再执行一次。
	cur = base.Add(24 * time.Hour)
	if err := svc.Tick(cur); err != nil {
		t.Fatalf("次日 Tick 失败: %v", err)
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 2 {
		t.Errorf("次日 Tick 后 auto = %d，期望 2", n)
	}
}

// TestS2dT03KeepThree daily 连续 5 次后只保留 3 份 auto，manual 不受影响。
func TestS2dT03KeepThree(t *testing.T) {
	dir := tempDir(t)
	root := filepath.Join(dir, "root")
	if err := os.MkdirAll(filepath.Join(root, "backup"), 0o755); err != nil {
		t.Fatalf("建备份目录失败: %v", err)
	}
	st, dbPath := openStore(t, dir)
	kv := s2dBaseSettings()
	kv["backup.keep"] = "3"
	setBackupSettings(t, st, kv)

	loc := shanghai(t)
	base := time.Date(2026, 4, 1, 3, 0, 0, 0, loc)
	cur := base
	svc := newService(t, st, root, func() time.Time { return cur })

	if _, err := svc.Run(backup.Kind("manual")); err != nil {
		t.Fatalf("先建 manual 失败: %v", err)
	}
	for i := 0; i < 5; i++ {
		cur = base.Add(time.Duration(i) * 24 * time.Hour)
		if err := svc.Tick(cur); err != nil {
			t.Fatalf("第 %d 天 Tick 失败: %v", i+1, err)
		}
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='auto'`); n != 3 {
		t.Errorf("5 次自动备份后 auto 记录 = %d，期望 3", n)
	}
	if n := countFiles(t, filepath.Join(root, "backup"), ".db"); n != 4 {
		t.Errorf("目录中备份文件 = %d，期望 4（3 auto + 1 manual）", n)
	}
	if n := queryInt(t, dbPath, `SELECT COUNT(*) FROM backups WHERE kind='manual'`); n != 1 {
		t.Errorf("manual 记录 = %d，期望 1", n)
	}
}

// TestS2dT03TickFailureAndRecovery 失败写 last_error，下一次成功后清空并更新 last_at。
func TestS2dT03TickFailureAndRecovery(t *testing.T) {
	dir := tempDir(t)
	root := filepath.Join(dir, "root")
	if err := os.MkdirAll(filepath.Join(root, "backup"), 0o755); err != nil {
		t.Fatalf("建备份目录失败: %v", err)
	}
	st, dbPath := openStore(t, dir)
	setBackupSettings(t, st, s2dBaseSettings())

	loc := shanghai(t)
	base := time.Date(2026, 5, 1, 3, 0, 0, 0, loc)
	cur := base
	svc := newService(t, st, root, func() time.Time { return cur })

	if err := svc.Tick(cur); err != nil {
		t.Fatalf("首次 Tick 失败: %v", err)
	}
	lastBefore := queryString(t, dbPath, `SELECT value FROM settings WHERE key='backup.last_at'`)
	if lastBefore == "" {
		t.Fatalf("首次成功后未写 backup.last_at")
	}

	// 用普通文件冒充备份目录 → VACUUM INTO 必然失败。
	blocked := filepath.Join(root, "blocked")
	if err := os.WriteFile(blocked, []byte("not a dir"), 0o644); err != nil {
		t.Fatalf("创建占位文件失败: %v", err)
	}
	setBackupSettings(t, st, map[string]string{"backup.dir": "blocked"})
	cur = base.Add(24 * time.Hour)
	err := svc.Tick(cur)
	if err == nil {
		t.Fatalf("备份目录不可用时 Tick 返回 nil，期望报错")
	}
	errMsg := queryString(t, dbPath, `SELECT value FROM settings WHERE key='backup.last_error'`)
	if strings.TrimSpace(errMsg) == "" {
		t.Errorf("失败后 backup.last_error 为空，期望有错误信息")
	}
	if got := queryString(t, dbPath, `SELECT value FROM settings WHERE key='backup.last_at'`); got != lastBefore {
		t.Errorf("失败后 last_at 被改动：%q → %q", lastBefore, got)
	}

	// 恢复正常目录后，下次 Tick 成功并清空 last_error。
	if err := os.Remove(blocked); err != nil {
		t.Fatalf("删除占位文件失败: %v", err)
	}
	if err := os.MkdirAll(blocked, 0o755); err != nil {
		t.Fatalf("重建备份目录失败: %v", err)
	}
	if err := svc.Tick(cur); err != nil {
		t.Fatalf("恢复后 Tick 失败: %v", err)
	}
	if msg := queryString(t, dbPath, `SELECT value FROM settings WHERE key='backup.last_error'`); strings.TrimSpace(msg) != "" {
		t.Errorf("成功后 last_error 未清空: %q", msg)
	}
	if got := queryString(t, dbPath, `SELECT value FROM settings WHERE key='backup.last_at'`); got == lastBefore {
		t.Errorf("成功后 last_at 未更新")
	}
}
