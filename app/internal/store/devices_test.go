package store

import (
	"errors"
	"strings"
	"testing"
)

func TestTouchDevice(t *testing.T) {
	s := openTestStore(t, nil)

	if err := s.TouchDevice(Device{ID: "d1", Name: "手机", Kind: "android", LastIP: "1.1.1.1"}, 100); err != nil {
		t.Fatalf("首次 TouchDevice 失败: %v", err)
	}
	d, err := s.GetDevice("d1")
	if err != nil {
		t.Fatalf("GetDevice 失败: %v", err)
	}
	if d.Name != "手机" || d.Kind != "android" || d.FirstAt != 100 || d.LastAt != 100 || d.LastIP != "1.1.1.1" {
		t.Fatalf("首次写入设备字段不符: %+v", d)
	}

	if err := s.TouchDevice(Device{ID: "d1", Name: "新名字", Kind: "ios", LastIP: "2.2.2.2"}, 200); err != nil {
		t.Fatalf("再次 TouchDevice 失败: %v", err)
	}
	d, err = s.GetDevice("d1")
	if err != nil {
		t.Fatalf("GetDevice 失败: %v", err)
	}
	if d.Name != "手机" {
		t.Fatalf("已有名称不应被覆盖，实际 %q", d.Name)
	}
	if d.Kind != "android" {
		t.Fatalf("Kind 不应被覆盖，实际 %q", d.Kind)
	}
	if d.FirstAt != 100 || d.LastAt != 200 || d.LastIP != "2.2.2.2" {
		t.Fatalf("活跃字段更新不符: %+v", d)
	}

	// 原名为空时补写名称。
	if err := s.TouchDevice(Device{ID: "d2", Name: "", Kind: "web"}, 300); err != nil {
		t.Fatalf("TouchDevice d2 失败: %v", err)
	}
	if err := s.TouchDevice(Device{ID: "d2", Name: "补名", Kind: "web"}, 400); err != nil {
		t.Fatalf("TouchDevice d2 补名失败: %v", err)
	}
	d2, err := s.GetDevice("d2")
	if err != nil {
		t.Fatalf("GetDevice d2 失败: %v", err)
	}
	if d2.Name != "补名" {
		t.Fatalf("原名称为空时应补写，实际 %q", d2.Name)
	}
	if d2.FirstAt != 300 || d2.LastAt != 400 {
		t.Fatalf("d2 活跃字段不符: %+v", d2)
	}
}

func TestListDevicesOrder(t *testing.T) {
	s := openTestStore(t, nil)
	if err := s.TouchDevice(Device{ID: "old", Kind: "web"}, 100); err != nil {
		t.Fatal(err)
	}
	if err := s.TouchDevice(Device{ID: "new", Kind: "web"}, 300); err != nil {
		t.Fatal(err)
	}
	if err := s.TouchDevice(Device{ID: "mid", Kind: "web"}, 200); err != nil {
		t.Fatal(err)
	}
	list, err := s.ListDevices()
	if err != nil {
		t.Fatalf("ListDevices 失败: %v", err)
	}
	got := []string{list[0].ID, list[1].ID, list[2].ID}
	want := []string{"new", "mid", "old"}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("ListDevices 顺序 = %v, want %v", got, want)
		}
	}

	if _, err := s.GetDevice("nope"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("不存在设备应返回 ErrNotFound，实际 %v", err)
	}
	if _, err := s.GetDevice(""); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空设备 ID 应返回 ErrInvalid，实际 %v", err)
	}
	if err := s.TouchDevice(Device{ID: ""}, 1); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空设备 ID TouchDevice 应返回 ErrInvalid，实际 %v", err)
	}
}

func TestRenameDevice(t *testing.T) {
	s := openTestStore(t, nil)
	if err := s.TouchDevice(Device{ID: "d1", Name: "旧名", Kind: "web"}, 1); err != nil {
		t.Fatal(err)
	}

	if err := s.RenameDevice("d1", "  新名  "); err != nil {
		t.Fatalf("RenameDevice 失败: %v", err)
	}
	d, _ := s.GetDevice("d1")
	if d.Name != "新名" {
		t.Fatalf("改名后名称 = %q, want 新名", d.Name)
	}
	for _, name := range []string{"", "   ", strings.Repeat("字", 31)} {
		if err := s.RenameDevice("d1", name); !errors.Is(err, ErrInvalid) {
			t.Fatalf("非法名称 %q 应返回 ErrInvalid，实际 %v", name, err)
		}
	}
	if err := s.RenameDevice("d1", strings.Repeat("字", 30)); err != nil {
		t.Fatalf("30 字符名称应允许: %v", err)
	}
	if err := s.RenameDevice("nope", "名字"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("不存在设备改名应返回 ErrNotFound，实际 %v", err)
	}
}

func TestDeleteDeviceCascade(t *testing.T) {
	s := openTestStore(t, nil)
	if err := s.TouchDevice(Device{ID: "d1", Name: "手机", Kind: "web"}, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddUnlock(UnlockLog{DeviceID: "d1", At: 10, IP: "1.1.1.1", Result: "ok"}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutSession(Session{TokenHash: []byte{1, 2, 3}, DeviceID: "d1", CreatedAt: 1, ExpiresAt: 1 << 62}); err != nil {
		t.Fatal(err)
	}

	if err := s.DeleteDevice("d1"); err != nil {
		t.Fatalf("DeleteDevice 失败: %v", err)
	}
	if _, err := s.GetDevice("d1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("设备应已删除，err=%v", err)
	}
	if list, err := s.ListUnlocks("d1"); err != nil || len(list) != 0 {
		t.Fatalf("解锁记录应连带删除，len=%d err=%v", len(list), err)
	}
	if _, err := s.GetSession([]byte{1, 2, 3}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("令牌应连带删除，err=%v", err)
	}
	if err := s.DeleteDevice("d1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("重复删除应返回 ErrNotFound，实际 %v", err)
	}
}

func TestUnlockTrim(t *testing.T) {
	s := openTestStore(t, nil)
	for i := 1; i <= 120; i++ {
		if _, err := s.AddUnlock(UnlockLog{DeviceID: "d1", At: int64(i), IP: "1.1.1.1", Result: "ok"}); err != nil {
			t.Fatalf("第 %d 条解锁记录失败: %v", i, err)
		}
	}
	list, err := s.ListUnlocks("d1")
	if err != nil {
		t.Fatalf("ListUnlocks 失败: %v", err)
	}
	if len(list) != UnlockKeep {
		t.Fatalf("解锁记录数 = %d, want %d", len(list), UnlockKeep)
	}
	if list[0].At != 120 || list[len(list)-1].At != 21 {
		t.Fatalf("应保留最近 100 条（at 21..120），实际首尾 %d..%d", list[0].At, list[len(list)-1].At)
	}
	for i := 1; i < len(list); i++ {
		if list[i-1].At < list[i].At {
			t.Fatalf("解锁记录未按 at 降序")
		}
	}

	// 删除记录。
	id := list[0].ID
	if err := s.DeleteUnlock(id); err != nil {
		t.Fatalf("DeleteUnlock 失败: %v", err)
	}
	if err := s.DeleteUnlock(id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("重复删除应返回 ErrNotFound，实际 %v", err)
	}
	if _, err := s.AddUnlock(UnlockLog{DeviceID: "d1", Result: "bad"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("非法结果应返回 ErrInvalid，实际 %v", err)
	}
	if _, err := s.AddUnlock(UnlockLog{DeviceID: "", Result: "ok"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空设备 ID 应返回 ErrInvalid，实际 %v", err)
	}
}
