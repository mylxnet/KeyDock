// Package backup 负责备份文件生成、清理、调度与恢复。
package backup

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"keydock/internal/store"
)

// Kind 为备份类型。
type Kind string

const (
	KindAuto       Kind = "auto"
	KindManual     Kind = "manual"
	KindPreRestore Kind = "pre_restore"
	KindPreChange  Kind = "pre_change"
)

// Logger 为备份服务使用的最小日志接口（*logx.Logger 满足该接口）。
type Logger interface {
	Infof(format string, args ...any)
	Errorf(format string, args ...any)
}

// settings 表键名（stage2d_interfaces.md 第 1 节）。
const (
	SettingFreq      = "backup.freq"
	SettingWeekday   = "backup.weekday"
	SettingMonthday  = "backup.monthday"
	SettingTime      = "backup.time"
	SettingKeep      = "backup.keep"
	SettingDir       = "backup.dir"
	SettingLastAt    = "backup.last_at"
	SettingLastError = "backup.last_error"
)

// 默认设置。
const (
	DefaultFreq     = "day"
	DefaultWeekday  = 1
	DefaultMonthday = 1
	DefaultTime     = "03:00"
	DefaultKeep     = 30
	DefaultDir      = "backup"
)

// DefaultTZ 为调度时区默认值。
const DefaultTZ = "Asia/Shanghai"

// ErrInvalid 表示参数非法。
var ErrInvalid = errors.New("backup: invalid argument")

// Settings 为备份设置。
type Settings struct {
	Freq      string
	Weekday   int
	Monthday  int
	Time      string
	Keep      int
	Dir       string
	LastAt    int64
	LastError string
}

// DefaultSettings 返回默认备份设置。
func DefaultSettings() Settings {
	return Settings{
		Freq: DefaultFreq, Weekday: DefaultWeekday, Monthday: DefaultMonthday,
		Time: DefaultTime, Keep: DefaultKeep, Dir: DefaultDir,
	}
}

// FieldError 表示某个设置字段非法，Field 为设置键名（如 backup.keep）。
type FieldError struct {
	Field  string
	Reason string
}

func (e *FieldError) Error() string {
	return fmt.Sprintf("字段 %s 非法: %s", e.Field, e.Reason)
}

// Validate 校验备份设置字段（不含 dir，dir 由 SafeRel 单独校验）。
func (s Settings) Validate() error {
	switch s.Freq {
	case "off", "day", "week", "month":
	default:
		return &FieldError{Field: SettingFreq, Reason: fmt.Sprintf("只能是 off/day/week/month，实际 %q", s.Freq)}
	}
	if s.Weekday < 1 || s.Weekday > 7 {
		return &FieldError{Field: SettingWeekday, Reason: "须为 1–7（周一=1）"}
	}
	if s.Monthday < 1 || s.Monthday > 28 {
		return &FieldError{Field: SettingMonthday, Reason: "须为 1–28"}
	}
	if _, _, ok := parseClock(s.Time); !ok {
		return &FieldError{Field: SettingTime, Reason: "须为 HH:MM（24 小时制）"}
	}
	if s.Keep < 1 || s.Keep > 365 {
		return &FieldError{Field: SettingKeep, Reason: "须为 1–365"}
	}
	return nil
}

// Map 返回用于写入 settings 表的键值。
func (s Settings) Map() map[string]string {
	return map[string]string{
		SettingFreq:     s.Freq,
		SettingWeekday:  strconv.Itoa(s.Weekday),
		SettingMonthday: strconv.Itoa(s.Monthday),
		SettingTime:     s.Time,
		SettingKeep:     strconv.Itoa(s.Keep),
		SettingDir:      s.Dir,
	}
}

// LoadSettings 从 settings 表读取备份设置，缺失或值非法时使用默认值。
func LoadSettings(st *store.Store) (Settings, error) {
	s := DefaultSettings()
	get := func(key string) (string, bool) {
		v, ok, err := st.GetSetting(key)
		if err != nil || !ok {
			return "", false
		}
		return strings.TrimSpace(v), true
	}
	if v, ok := get(SettingFreq); ok {
		s.Freq = v
	}
	if v, ok := get(SettingWeekday); ok {
		if n, err := strconv.Atoi(v); err == nil && n >= 1 && n <= 7 {
			s.Weekday = n
		}
	}
	if v, ok := get(SettingMonthday); ok {
		if n, err := strconv.Atoi(v); err == nil && n >= 1 && n <= 28 {
			s.Monthday = n
		}
	}
	if v, ok := get(SettingTime); ok {
		if _, _, valid := parseClock(v); valid {
			s.Time = v
		}
	}
	if v, ok := get(SettingKeep); ok {
		if n, err := strconv.Atoi(v); err == nil && n >= 1 && n <= 365 {
			s.Keep = n
		}
	}
	if v, ok := get(SettingDir); ok && v != "" {
		s.Dir = v
	}
	if v, ok := get(SettingLastAt); ok {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil {
			s.LastAt = n
		}
	}
	if v, ok := get(SettingLastError); ok {
		s.LastError = v
	}
	return s, nil
}

// Service 为备份服务。
type Service struct {
	st   *store.Store
	root string
	now  func() time.Time
	log  Logger
	loc  *time.Location
	// startAt 为服务创建时刻：早于它的计划执行点视为停机期间错过。
	startAt time.Time
	// startupMu/startupPending 标记启动后的首次 Tick，用于补做最近一次错过的自动备份。
	startupMu      sync.Mutex
	startupPending bool

	restoreMu      sync.Mutex // Restore 串行化
	lastPreRestore string     // 最近一次恢复生成的 pre_restore 文件名

	schedMu  sync.Mutex
	maintDay string // 已完成每日清理的日期（Asia/Shanghai 日历）
}

// New 构造备份服务；now 为空时使用 time.Now。
// 调度时区默认取 TZ 环境变量（空则 Asia/Shanghai），可通过 SetLocation 覆盖。
func New(st *store.Store, root string, now func() time.Time, log Logger) *Service {
	if now == nil {
		now = time.Now
	}
	s := &Service{
		st: st, root: root, now: now, log: log, loc: time.Local,
		startAt: now(), startupPending: true,
	}
	if loc := loadLocation(os.Getenv("TZ")); loc != nil {
		s.loc = loc
	}
	return s
}

// SetLocation 设置调度时区（cfg.TZ）。
func (s *Service) SetLocation(loc *time.Location) {
	if loc != nil {
		s.loc = loc
	}
}

// Location 返回当前调度时区。
func (s *Service) Location() *time.Location {
	if s == nil || s.loc == nil {
		return time.Local
	}
	return s.loc
}

// loadLocation 加载时区，空串回退到默认值；失败返回 nil。
func loadLocation(name string) *time.Location {
	name = strings.TrimSpace(name)
	if name == "" {
		name = DefaultTZ
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		return nil
	}
	return loc
}

// absRoot 返回根目录绝对路径；未配置时使用系统临时目录下的 keydock。
func (s *Service) absRoot() string {
	root := strings.TrimSpace(s.root)
	if root == "" {
		root = filepath.Join(os.TempDir(), "keydock")
	}
	if abs, err := filepath.Abs(root); err == nil {
		return abs
	}
	return root
}

// backupDir 读取设置并返回备份目录绝对路径。
func (s *Service) backupDir() (string, Settings, error) {
	cfg, err := LoadSettings(s.st)
	if err != nil {
		return "", Settings{}, err
	}
	dir, err := SafeRel(s.absRoot(), cfg.Dir)
	if err != nil {
		return "", cfg, err
	}
	return dir, cfg, nil
}

// Run 生成一份备份，写入 backups 表并返回文件名（不含目录）。
func (s *Service) Run(kind Kind) (string, error) {
	switch kind {
	case KindAuto, KindManual, KindPreRestore, KindPreChange:
	default:
		return "", fmt.Errorf("%w: 未知备份类型 %q", ErrInvalid, kind)
	}
	dir, _, err := s.backupDir()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("backup: 创建备份目录失败: %w", err)
	}

	now := s.now()
	base := fmt.Sprintf("keydock-%s-%s", kind, now.Format("20060102-150405"))
	name, full, err := uniquePath(dir, base)
	if err != nil {
		return "", err
	}
	if err := s.st.BackupTo(full); err != nil {
		return "", err
	}
	fi, err := os.Stat(full)
	if err != nil {
		_ = os.Remove(full)
		return "", fmt.Errorf("backup: 读取备份文件失败: %w", err)
	}
	rel, err := filepath.Rel(s.absRoot(), full)
	if err != nil {
		_ = os.Remove(full)
		return "", fmt.Errorf("backup: 计算备份相对路径失败: %w", err)
	}
	rel = filepath.ToSlash(rel)
	if err := s.st.AddBackup(rel, string(kind), fi.Size(), now.UnixMilli()); err != nil {
		_ = os.Remove(full)
		return "", err
	}
	s.infof("备份完成: %s (%d 字节)", rel, fi.Size())
	return name, nil
}

// uniquePath 在 dir 下生成唯一文件名：base.db，重名时依次 base-1.db、base-2.db……
func uniquePath(dir, base string) (name, full string, err error) {
	for i := 0; i < 1000; i++ {
		candidate := base + ".db"
		if i > 0 {
			candidate = fmt.Sprintf("%s-%d.db", base, i)
		}
		full = filepath.Join(dir, candidate)
		if _, statErr := os.Stat(full); os.IsNotExist(statErr) {
			return candidate, full, nil
		}
	}
	return "", "", errors.New("backup: 同名备份文件过多")
}

// Prune 仅清理 kind=auto：按 created_at 降序保留 keep 份，其余删除文件与记录。
// 返回删除的 auto 记录数。
func (s *Service) Prune(keep int) (int, error) {
	if keep < 1 || keep > 365 {
		return 0, fmt.Errorf("%w: keep 须为 1–365", ErrInvalid)
	}
	list, err := s.st.ListBackups()
	if err != nil {
		return 0, err
	}
	var autos []store.Backup
	for _, b := range list {
		if b.Kind == string(KindAuto) {
			autos = append(autos, b)
		}
	}
	if len(autos) <= keep {
		return 0, nil
	}
	removed := 0
	for _, b := range autos[keep:] {
		full := s.PathFor(b.File)
		if err := os.Remove(full); err != nil && !os.IsNotExist(err) {
			return removed, fmt.Errorf("backup: 删除备份文件失败: %w", err)
		}
		if err := s.st.DeleteBackup(b.File); err != nil {
			return removed, err
		}
		removed++
	}
	if removed > 0 {
		s.infof("清理自动备份 %d 份（保留 %d 份）", removed, keep)
	}
	return removed, nil
}

// PathFor 把 backups 表中的 file 字段解析为磁盘绝对路径。
// 兼容阶段 2c 只记录文件名（文件位于默认 backup 目录）的旧记录。
func (s *Service) PathFor(file string) string {
	p := filepath.FromSlash(file)
	if !filepath.IsAbs(p) {
		p = filepath.Join(s.absRoot(), p)
	}
	if _, err := os.Stat(p); err != nil && !strings.ContainsAny(file, `/\`) {
		alt := filepath.Join(s.absRoot(), DefaultDir, file)
		if _, altErr := os.Stat(alt); altErr == nil {
			return alt
		}
	}
	return p
}

// LastPreRestore 返回最近一次成功恢复生成的 pre_restore 文件名。
func (s *Service) LastPreRestore() string {
	s.restoreMu.Lock()
	defer s.restoreMu.Unlock()
	return s.lastPreRestore
}

func (s *Service) infof(format string, args ...any) {
	if s.log != nil {
		s.log.Infof(format, args...)
	}
}

func (s *Service) errorf(format string, args ...any) {
	if s.log != nil {
		s.log.Errorf(format, args...)
	}
}

// ---------- 调度时间 ----------

// NextAt 根据设置与 now 计算下次执行时刻（严格晚于 now）；freq=off 返回零值。
func NextAt(freq string, weekday, monthday int, hhmm string, now time.Time, loc *time.Location) time.Time {
	h, m, ok := parseClock(hhmm)
	if !ok {
		return time.Time{}
	}
	if loc == nil {
		loc = time.Local
	}
	base := now.In(loc)
	mk := func(year int, month time.Month, day int) time.Time {
		return time.Date(year, month, day, h, m, 0, 0, loc)
	}
	switch freq {
	case "off":
		return time.Time{}
	case "day":
		c := mk(base.Year(), base.Month(), base.Day())
		if !c.After(now) {
			c = c.AddDate(0, 0, 1)
		}
		return c
	case "week":
		if weekday < 1 || weekday > 7 {
			return time.Time{}
		}
		ahead := (weekday - isoWeekday(base) + 7) % 7
		c := mk(base.Year(), base.Month(), base.Day()+ahead)
		if !c.After(now) {
			c = c.AddDate(0, 0, 7)
		}
		return c
	case "month":
		if monthday < 1 || monthday > 28 {
			return time.Time{}
		}
		c := mk(base.Year(), base.Month(), monthday)
		if !c.After(now) {
			c = mk(base.Year(), base.Month()+1, monthday)
		}
		return c
	default:
		return time.Time{}
	}
}

// dueAt 返回不晚于 now 的最近一次计划执行时刻；freq=off 返回零值。
func dueAt(freq string, weekday, monthday int, hhmm string, now time.Time, loc *time.Location) time.Time {
	h, m, ok := parseClock(hhmm)
	if !ok || freq == "off" {
		return time.Time{}
	}
	if loc == nil {
		loc = time.Local
	}
	base := now.In(loc)
	mk := func(year int, month time.Month, day int) time.Time {
		return time.Date(year, month, day, h, m, 0, 0, loc)
	}
	switch freq {
	case "day":
		c := mk(base.Year(), base.Month(), base.Day())
		if c.After(now) {
			c = c.AddDate(0, 0, -1)
		}
		return c
	case "week":
		if weekday < 1 || weekday > 7 {
			return time.Time{}
		}
		back := (isoWeekday(base) - weekday + 7) % 7
		c := mk(base.Year(), base.Month(), base.Day()-back)
		if c.After(now) {
			c = c.AddDate(0, 0, -7)
		}
		return c
	case "month":
		if monthday < 1 || monthday > 28 {
			return time.Time{}
		}
		c := mk(base.Year(), base.Month(), monthday)
		if c.After(now) {
			c = mk(base.Year(), base.Month()-1, monthday)
		}
		return c
	default:
		return time.Time{}
	}
}

// isoWeekday 返回 ISO 星期（周一=1，周日=7）。
func isoWeekday(t time.Time) int {
	d := int(t.Weekday())
	if d == 0 {
		return 7
	}
	return d
}

// parseClock 解析 HH:MM（24 小时制）。
func parseClock(hhmm string) (hour, minute int, ok bool) {
	if len(hhmm) != 5 || hhmm[2] != ':' {
		return 0, 0, false
	}
	h, err := strconv.Atoi(hhmm[0:2])
	if err != nil || h < 0 || h > 23 {
		return 0, 0, false
	}
	m, err := strconv.Atoi(hhmm[3:5])
	if err != nil || m < 0 || m > 59 {
		return 0, 0, false
	}
	return h, m, true
}
