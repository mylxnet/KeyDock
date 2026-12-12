package blackbox

// S2d-T04 备份设置接口（接口第 1 节）：
// 默认值、GET/PUT 回显、nextAt、每字段非法值 400（含字段名）、PATH_DENIED、
// DIR_NOT_WRITABLE（普通文件冒充目录）、校验失败不落库。

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// s2dSameConfig 只比较可写配置字段；lastAt/lastError/nextAt 随时间变化，不参与「是否落库」判断。
func s2dSameConfig(a, b s2dSettings) bool {
	return a.Freq == b.Freq && a.Weekday == b.Weekday && a.Monthday == b.Monthday &&
		a.Time == b.Time && a.Keep == b.Keep && a.Dir == b.Dir
}

func TestS2dT04SettingsDefaults(t *testing.T) {
	srv := s2dNewServer(t)
	_, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(201), 0x21)

	got, r := srv.getSettings(t, sess)
	if r.status != http.StatusOK {
		t.Fatalf("GET settings = %d，期望 200，体: %s", r.status, r.body)
	}
	if got.Freq != "day" || got.Weekday != 1 || got.Monthday != 1 || got.Time != "03:00" || got.Keep != 30 || got.Dir != "backup" {
		t.Errorf("默认设置 = %+v，期望 day/1/1/03:00/30/backup", got)
	}
	if got.LastAt != 0 || got.LastError != "" {
		t.Errorf("初始 lastAt/lastError = %d/%q，期望 0/空", got.LastAt, got.LastError)
	}
	now := time.Now().UnixMilli()
	if got.NextAt <= now {
		t.Errorf("nextAt = %d，期望晚于当前时间 %d", got.NextAt, now)
	}
	if got.NextAt > now+25*3600*1000 {
		t.Errorf("nextAt = %d 超出 25 小时，day 频率不合理", got.NextAt)
	}
}

func TestS2dT04SettingsInvalidFields(t *testing.T) {
	srv := s2dNewServer(t)
	_, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(210), 0x23)

	base, _ := srv.getSettings(t, sess)

	cases := []struct {
		name  string
		field string
		patch map[string]any
	}{
		{"freq 空", "freq", map[string]any{"freq": ""}},
		{"freq 未知值", "freq", map[string]any{"freq": "hourly"}},
		{"freq 大小写", "freq", map[string]any{"freq": "DAY"}},
		{"weekday 0", "weekday", map[string]any{"weekday": 0}},
		{"weekday 8", "weekday", map[string]any{"weekday": 8}},
		{"weekday 负数", "weekday", map[string]any{"weekday": -1}},
		{"monthday 0", "monthday", map[string]any{"monthday": 0}},
		{"monthday 29", "monthday", map[string]any{"monthday": 29}},
		{"time 24 点", "time", map[string]any{"time": "24:00"}},
		{"time 一位小时", "time", map[string]any{"time": "3:00"}},
		{"time 分钟越界", "time", map[string]any{"time": "03:60"}},
		{"time 无冒号", "time", map[string]any{"time": "0300"}},
		{"time 带秒", "time", map[string]any{"time": "03:00:00"}},
		{"time 空", "time", map[string]any{"time": ""}},
		{"keep 0", "keep", map[string]any{"keep": 0}},
		{"keep 366", "keep", map[string]any{"keep": 366}},
		{"keep 负数", "keep", map[string]any{"keep": -3}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			body := s2dBaseBody()
			for k, v := range c.patch {
				body[k] = v
			}
			r := srv.putSettings(t, sess, body)
			if r.status != http.StatusBadRequest {
				t.Fatalf("PUT = %d，期望 400，体: %s", r.status, r.body)
			}
			if code := s2bErrorCode(t, r); code != "BAD_SETTING" {
				t.Errorf("code = %s，期望 BAD_SETTING", code)
			}
			if msg := s2dErrMessage(t, r); !strings.Contains(strings.ToLower(msg), c.field) {
				t.Errorf("message = %q，未包含字段名 %q", msg, c.field)
			}
			// 校验失败不得落库。
			after, _ := srv.getSettings(t, sess)
			if !s2dSameConfig(after, base) {
				t.Errorf("非法值被写入：%+v → %+v", base, after)
			}
		})
	}

	// 类型不符的字段同样拒绝（不限定错误码）。
	badTypes := []struct {
		name string
		body map[string]any
	}{
		{"weekday 为字符串", map[string]any{"weekday": "1"}},
		{"keep 为布尔", map[string]any{"keep": true}},
		{"freq 为数字", map[string]any{"freq": 1}},
	}
	for _, c := range badTypes {
		body := s2dBaseBody()
		for k, v := range c.body {
			body[k] = v
		}
		if r := srv.putSettings(t, sess, body); r.status != http.StatusBadRequest {
			t.Errorf("%s: PUT = %d，期望 400，体: %s", c.name, r.status, r.body)
		}
	}
}

func TestS2dT04SettingsPathDenied(t *testing.T) {
	srv := s2dNewServer(t)
	_, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(220), 0x24)

	base, _ := srv.getSettings(t, sess)
	for _, dir := range []string{
		"..", "../x", "a/../../x", "/etc", "/", `a\b`, "a:b", "data", "data/x", "data/a/b", "x\x00y",
		strings.Repeat("a", 65), strings.Repeat("a", 64) + "/" + strings.Repeat("b", 64) + "/" + strings.Repeat("c", 64) + "/" + strings.Repeat("d", 64),
	} {
		body := s2dBaseBody()
		body["dir"] = dir
		r := srv.putSettings(t, sess, body)
		if r.status != http.StatusBadRequest {
			t.Errorf("dir=%q: PUT = %d，期望 400，体: %s", dir, r.status, r.body)
			continue
		}
		if code := s2bErrorCode(t, r); code != "PATH_DENIED" {
			t.Errorf("dir=%q: code = %s，期望 PATH_DENIED", dir, code)
		}
	}

	// 符号链接指向 root 外。
	outside := testTempDir(t)
	if err := os.Symlink(outside, filepath.Join(srv.root, "escape")); err != nil {
		t.Fatalf("创建越界符号链接失败: %v", err)
	}
	body := s2dBaseBody()
	body["dir"] = "escape"
	if r := srv.putSettings(t, sess, body); r.status != http.StatusBadRequest || s2bErrorCode(t, r) != "PATH_DENIED" {
		t.Errorf("dir=escape: PUT = %d/%s，期望 400/PATH_DENIED", r.status, s2bErrorCode(t, r))
	}

	after, _ := srv.getSettings(t, sess)
	if !s2dSameConfig(after, base) {
		t.Errorf("非法目录被写入：%+v → %+v", base, after)
	}
}

func TestS2dT04SettingsDirNotWritable(t *testing.T) {
	srv := s2dNewServer(t)
	_, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(230), 0x25)

	// 用普通文件冒充目录：探测写入必然失败。
	if err := os.WriteFile(filepath.Join(srv.root, "notadir"), []byte("x"), 0o644); err != nil {
		t.Fatalf("创建占位文件失败: %v", err)
	}
	base, _ := srv.getSettings(t, sess)

	body := s2dBaseBody()
	body["dir"] = "notadir"
	r := srv.putSettings(t, sess, body)
	if r.status != http.StatusBadRequest {
		t.Fatalf("dir 指向普通文件 = %d，期望 400，体: %s", r.status, r.body)
	}
	if code := s2bErrorCode(t, r); code != "DIR_NOT_WRITABLE" {
		t.Errorf("code = %s，期望 DIR_NOT_WRITABLE", code)
	}
	if after, _ := srv.getSettings(t, sess); !s2dSameConfig(after, base) {
		t.Errorf("不可写目录被写入：%+v → %+v", base, after)
	}

	// 不存在的目录：接口未明确，接受「自动创建成功」或「不可写」两种，但不得 500。
	body = s2dBaseBody()
	body["dir"] = "brandnew"
	if r := srv.putSettings(t, sess, body); r.status >= 500 {
		t.Errorf("dir 指向不存在目录 = %d，不应为 5xx，体: %s", r.status, r.body)
	}
}

func TestS2dT04SettingsRoundTrip(t *testing.T) {
	srv := s2dNewServer(t)
	_, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(240), 0x26)

	// 允许写入的新目录先建好，避免 DIR_NOT_WRITABLE 干扰。
	if err := os.MkdirAll(filepath.Join(srv.root, "bk2"), 0o755); err != nil {
		t.Fatalf("建 bk2 失败: %v", err)
	}
	body := map[string]any{
		"freq":     "week",
		"weekday":  3,
		"monthday": 5,
		"time":     "04:07",
		"keep":     7,
		"dir":      "bk2",
		// 只读字段应被忽略。
		"lastAt":    12345,
		"lastError": "ignored",
	}
	put := srv.putSettingsOK(t, sess, body)
	if put.Freq != "week" || put.Weekday != 3 || put.Monthday != 5 || put.Time != "04:07" || put.Keep != 7 || put.Dir != "bk2" {
		t.Errorf("PUT 回显 = %+v", put)
	}
	if put.LastAt == 12345 || put.LastError == "ignored" {
		t.Errorf("只读字段被写入：%+v", put)
	}
	got, _ := srv.getSettings(t, sess)
	if got != put {
		t.Errorf("GET 与 PUT 回显不一致：%+v vs %+v", got, put)
	}

	now := time.Now().UnixMilli()
	if got.NextAt <= now || got.NextAt > now+8*24*3600*1000 {
		t.Errorf("week 的 nextAt = %d，期望在 8 天内", got.NextAt)
	}

	// off 时 nextAt 为 0。
	off := map[string]any{"freq": "off", "weekday": 3, "monthday": 5, "time": "04:07", "keep": 7, "dir": "bk2"}
	put = srv.putSettingsOK(t, sess, off)
	if put.NextAt != 0 {
		t.Errorf("freq=off 的 nextAt = %d，期望 0", put.NextAt)
	}

	// 时间边界：keep 1 与 365、weekday 7、monthday 28、time 00:00/23:59 均可保存。
	edge := map[string]any{"freq": "month", "weekday": 7, "monthday": 28, "time": "23:59", "keep": 365, "dir": "bk2"}
	put = srv.putSettingsOK(t, sess, edge)
	if put.Keep != 365 || put.Weekday != 7 || put.Monthday != 28 || put.Time != "23:59" {
		t.Errorf("边界值保存失败：%+v", put)
	}
	edge["keep"] = 1
	edge["time"] = "00:00"
	put = srv.putSettingsOK(t, sess, edge)
	if put.Keep != 1 || put.Time != "00:00" {
		t.Errorf("下边界保存失败：%+v", put)
	}
}

// TestS2dT04SettingsAuth 未认证访问设置接口返回 401。
func TestS2dT04SettingsAuth(t *testing.T) {
	srv := s2dNewServer(t)
	_, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(250), 0x27)

	if r := srv.call(t, http.MethodGet, "/api/v1/settings/backup", nil, nil); r.status != http.StatusUnauthorized {
		t.Errorf("未认证 GET settings = %d，期望 401", r.status)
	}
	if r := srv.call(t, http.MethodPut, "/api/v1/settings/backup", s2dBaseBody(), nil); r.status != http.StatusUnauthorized {
		t.Errorf("未认证 PUT settings = %d，期望 401", r.status)
	}
	// 缺设备头。
	if r := srv.call(t, http.MethodGet, "/api/v1/settings/backup", nil, map[string]string{"Authorization": "Bearer " + sess.Token}); r.status != http.StatusBadRequest {
		t.Errorf("缺 X-KD-Device GET settings = %d，期望 400", r.status)
	}
}
