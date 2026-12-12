package backuppkg

// S2d-T02 NextAt（接口第 2 节）：day / week / month 各多组时刻、off、跨月跨年、Asia/Shanghai 换算。
// 只依据 stage2d_interfaces.md 第 2 节与 stage2d.md C2d-2，不看实现。
//
// 说明：「正好到点」取同一分钟的 30 秒处（03:00:30），此时当日 03:00 已过，
// 期望顺延到下一个周期，可避开对「返回值是否允许等于 now」的实现歧义。

import (
	"fmt"
	"testing"
	"time"

	"keydock/internal/backup"
)

func TestS2dT02NextAt(t *testing.T) {
	loc := shanghai(t)
	at := func(y int, mo time.Month, d, h, mi, s int) time.Time {
		return time.Date(y, mo, d, h, mi, s, 0, loc)
	}

	cases := []struct {
		name     string
		freq     string
		weekday  int
		monthday int
		hhmm     string
		now      time.Time
		want     time.Time
	}{
		{"off 返回零值", "off", 1, 1, "03:00", at(2026, 12, 12, 1, 0, 0), time.Time{}},
		{"day 当天未到", "day", 1, 1, "03:00", at(2026, 12, 12, 1, 0, 0), at(2026, 12, 12, 3, 0, 0)},
		{"day 正好到点（同一分钟已过）", "day", 1, 1, "03:00", at(2026, 12, 12, 3, 0, 30), at(2026, 12, 13, 3, 0, 0)},
		{"day 当天已过", "day", 1, 1, "03:00", at(2026, 12, 12, 12, 0, 0), at(2026, 12, 13, 3, 0, 0)},
		{"day 当天最后一分钟", "day", 1, 1, "03:00", at(2026, 12, 12, 23, 59, 0), at(2026, 12, 13, 3, 0, 0)},
		{"day 跨月", "day", 1, 1, "03:00", at(2026, 12, 31, 23, 0, 0), at(2027, 1, 1, 3, 0, 0)},
		{"day 跨年", "day", 1, 1, "03:00", at(2026, 12, 31, 1, 0, 0), at(2026, 12, 31, 3, 0, 0)},
		{"day 自定义分钟", "day", 1, 1, "23:45", at(2026, 6, 1, 0, 0, 0), at(2026, 6, 1, 23, 45, 0)},

		{"week 周六到周一", "week", 1, 1, "03:00", at(2026, 12, 12, 10, 0, 0), at(2026, 12, 14, 3, 0, 0)},
		{"week 周一未到", "week", 1, 1, "03:00", at(2026, 12, 14, 2, 0, 0), at(2026, 12, 14, 3, 0, 0)},
		{"week 周一已过", "week", 1, 1, "03:00", at(2026, 12, 14, 4, 0, 0), at(2026, 12, 21, 3, 0, 0)},
		{"week 周日 23 点到周一", "week", 1, 1, "03:00", at(2026, 12, 13, 23, 0, 0), at(2026, 12, 14, 3, 0, 0)},
		{"week 周日为第 7 天：周六到周日", "week", 7, 1, "03:00", at(2026, 12, 12, 10, 0, 0), at(2026, 12, 13, 3, 0, 0)},
		{"week 周三跨周", "week", 3, 1, "06:30", at(2026, 12, 12, 9, 0, 0), at(2026, 12, 16, 6, 30, 0)},

		{"month 月中到次月 1 号", "month", 1, 1, "03:00", at(2026, 12, 12, 10, 0, 0), at(2027, 1, 1, 3, 0, 0)},
		{"month 当天未到", "month", 1, 1, "03:00", at(2026, 12, 1, 1, 0, 0), at(2026, 12, 1, 3, 0, 0)},
		{"month 当天已过", "month", 1, 1, "03:00", at(2026, 12, 1, 4, 0, 0), at(2027, 1, 1, 3, 0, 0)},
		{"month 28 号跨月", "month", 1, 28, "03:00", at(2026, 2, 28, 4, 0, 0), at(2026, 3, 28, 3, 0, 0)},
		{"month 跨年 12 月 31 日", "month", 1, 1, "03:00", at(2026, 12, 31, 10, 0, 0), at(2027, 1, 1, 3, 0, 0)},
		{"month 5 号", "month", 1, 5, "22:10", at(2026, 7, 4, 23, 0, 0), at(2026, 7, 5, 22, 10, 0)},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := backup.NextAt(c.freq, c.weekday, c.monthday, c.hhmm, c.now, loc)
			if c.want.IsZero() {
				if !got.IsZero() {
					t.Fatalf("freq=off 应返回零值，实际 %v", got.In(loc))
				}
				return
			}
			if !got.Equal(c.want) {
				t.Fatalf("NextAt = %v，期望 %v（now=%v）", got.In(loc), c.want.In(loc), c.now.In(loc))
			}
			if got.In(loc).Hour()*60+got.In(loc).Minute() != parseHHMM(t, c.hhmm) {
				t.Errorf("返回时刻的时分 = %02d:%02d，期望 %s", got.In(loc).Hour(), got.In(loc).Minute(), c.hhmm)
			}
		})
	}
}

// S2d-T02 时区：now 用 UTC 表示，结果按 Asia/Shanghai 墙钟计算，换算回 UTC 必须正确。
func TestS2dT02NextAtUTCConversion(t *testing.T) {
	loc := shanghai(t)

	// 2026-12-11T19:00Z = 上海 2026-12-12 03:00（正好到点），day 应顺延到 12-13 03:00 = 12-12T19:00Z。
	now := time.Date(2026, 12, 11, 19, 0, 0, 0, time.UTC)
	want := time.Date(2026, 12, 12, 19, 0, 0, 0, time.UTC)
	got := backup.NextAt("day", 1, 1, "03:00", now, loc)
	if !got.Equal(want) {
		t.Errorf("上海时区换算：NextAt = %v (UTC %v)，期望 %v (UTC %v)",
			got.In(loc), got.UTC(), want.In(loc), want.UTC())
	}

	// 上海 20:00 = UTC 12:00，day 03:00 已过，次日 03:00。
	now2 := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC) // 上海 6-1 20:00
	got2 := backup.NextAt("day", 1, 1, "03:00", now2, loc)
	want2 := time.Date(2026, 6, 2, 3, 0, 0, 0, loc)
	if !got2.Equal(want2) {
		t.Errorf("NextAt = %v，期望 %v", got2.In(loc), want2.In(loc))
	}
	if got2.UTC() != time.Date(2026, 6, 1, 19, 0, 0, 0, time.UTC) {
		t.Errorf("UTC 换算 = %v，期望 2026-06-01T19:00:00Z", got2.UTC())
	}
}

func parseHHMM(t *testing.T, s string) int {
	t.Helper()
	var h, m int
	if _, err := fmt.Sscanf(s, "%d:%d", &h, &m); err != nil {
		t.Fatalf("解析 %q 失败: %v", s, err)
	}
	return h*60 + m
}
