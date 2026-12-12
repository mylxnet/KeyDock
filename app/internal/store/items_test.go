package store

import (
	"errors"
	"fmt"
	"testing"
	"time"
)

func TestPutItemWithoutHistory(t *testing.T) {
	s := openTestStore(t, nil)

	serverAt, err := s.PutItemWithHistory(Item{ID: "a", Cipher: "c1", Rev: 1, UpdatedAt: 100}, nil, "edit")
	if err != nil {
		t.Fatalf("PutItemWithHistory 失败: %v", err)
	}
	if serverAt == 0 {
		t.Fatal("server_at 不应为 0")
	}
	it, err := s.GetItem("a")
	if err != nil {
		t.Fatalf("GetItem 失败: %v", err)
	}
	if it.Cipher != "c1" || it.Rev != 1 || it.ServerAt != serverAt || it.Deleted {
		t.Fatalf("条目内容不符: %+v", it)
	}
	h, err := s.ListHistory("a")
	if err != nil {
		t.Fatalf("ListHistory 失败: %v", err)
	}
	if len(h) != 0 {
		t.Fatalf("首次写入不应产生历史，实际 %d 条", len(h))
	}
}

func TestHistoryTrimToKeep(t *testing.T) {
	s := openTestStore(t, nil)

	var prev *Item
	var lastRev int64
	for i := 1; i <= 15; i++ {
		it := Item{ID: "a", Cipher: fmt.Sprintf("c%d", i), Rev: int64(i), UpdatedAt: int64(i)}
		if _, err := s.PutItemWithHistory(it, prev, "edit"); err != nil {
			t.Fatalf("第 %d 次写入失败: %v", i, err)
		}
		cur := it
		prev = &cur
		lastRev = int64(i)
	}
	h, err := s.ListHistory("a")
	if err != nil {
		t.Fatalf("ListHistory 失败: %v", err)
	}
	if len(h) != HistoryKeep {
		t.Fatalf("历史条数 = %d, want %d", len(h), HistoryKeep)
	}
	// 最近 10 条应为 rev 从 14 递减到 5，且 replaced_at 降序。
	for i, e := range h {
		wantRev := lastRev - 1 - int64(i)
		if e.Rev != wantRev {
			t.Fatalf("第 %d 条历史 rev = %d, want %d", i, e.Rev, wantRev)
		}
		if i > 0 && h[i-1].ReplacedAt < e.ReplacedAt {
			t.Fatalf("历史未按 replaced_at 降序: %d < %d", h[i-1].ReplacedAt, e.ReplacedAt)
		}
	}
}

func TestAddHistoryTrim(t *testing.T) {
	s := openTestStore(t, nil)

	for i := 1; i <= 15; i++ {
		err := s.AddHistory(HistoryEntry{
			ItemID: "a", Cipher: fmt.Sprintf("c%d", i), Rev: int64(i),
			UpdatedAt: int64(i), ReplacedAt: int64(i), Reason: "conflict",
		})
		if err != nil {
			t.Fatalf("第 %d 次 AddHistory 失败: %v", i, err)
		}
	}
	h, err := s.ListHistory("a")
	if err != nil {
		t.Fatalf("ListHistory 失败: %v", err)
	}
	if len(h) != HistoryKeep {
		t.Fatalf("历史条数 = %d, want %d", len(h), HistoryKeep)
	}
	if h[0].Rev != 15 || h[len(h)-1].Rev != 6 {
		t.Fatalf("裁剪后应保留 rev 6..15，实际首尾 rev = %d..%d", h[0].Rev, h[len(h)-1].Rev)
	}
}

func TestItemsSince(t *testing.T) {
	s := openTestStore(t, nil)

	var ats []int64
	for i := 1; i <= 3; i++ {
		at, err := s.PutItemWithHistory(Item{ID: fmt.Sprintf("i%d", i), Cipher: "c", Rev: 1}, nil, "edit")
		if err != nil {
			t.Fatalf("写入失败: %v", err)
		}
		ats = append(ats, at)
	}
	// 删除 i2，增量应仍包含它。
	old, err := s.GetItem("i2")
	if err != nil {
		t.Fatalf("GetItem 失败: %v", err)
	}
	if _, err := s.PutItemWithHistory(Item{ID: "i2", Cipher: "c", Rev: 2, Deleted: true, DeletedAt: 123}, old, "delete"); err != nil {
		t.Fatalf("软删除失败: %v", err)
	}

	all, err := s.ItemsSince(0)
	if err != nil {
		t.Fatalf("ItemsSince(0) 失败: %v", err)
	}
	if len(all) != 3 {
		t.Fatalf("ItemsSince(0) 返回 %d 条, want 3", len(all))
	}
	for i := 1; i < len(all); i++ {
		if all[i-1].ServerAt >= all[i].ServerAt {
			t.Fatalf("ItemsSince 未按 server_at 升序")
		}
	}
	var deletedSeen bool
	for _, it := range all {
		if it.ID == "i2" {
			deletedSeen = true
			if !it.Deleted || it.DeletedAt != 123 {
				t.Fatalf("增量中的 i2 删除状态不符: %+v", it)
			}
		}
	}
	if !deletedSeen {
		t.Fatalf("增量应包含已删除条目 i2，实际 %+v", all)
	}
	// 等于 since 的不返回。
	latest := all[len(all)-1].ServerAt
	eq, err := s.ItemsSince(latest)
	if err != nil {
		t.Fatalf("ItemsSince(latest) 失败: %v", err)
	}
	if len(eq) != 0 {
		t.Fatalf("server_at 等于 since 时不应返回，实际 %d 条", len(eq))
	}
	after, err := s.ItemsSince(ats[0])
	if err != nil {
		t.Fatalf("ItemsSince(ats[0]) 失败: %v", err)
	}
	if len(after) != 2 {
		t.Fatalf("ItemsSince(ats[0]) 返回 %d 条, want 2", len(after))
	}
}

func TestPurgeDeletedBoundary(t *testing.T) {
	now := time.Date(2026, 12, 12, 12, 0, 0, 0, time.Local)
	s := openTestStore(t, func() time.Time { return now })

	cutoff := now.Add(-DeletedKeepDays * 24 * time.Hour).UnixMilli()
	mkDeleted := func(id string, deletedAt int64) {
		t.Helper()
		if _, err := s.PutItemWithHistory(Item{ID: id, Cipher: "c", Rev: 1}, nil, "edit"); err != nil {
			t.Fatalf("写入 %s 失败: %v", id, err)
		}
		old, err := s.GetItem(id)
		if err != nil {
			t.Fatalf("读取 %s 失败: %v", id, err)
		}
		if _, err := s.PutItemWithHistory(
			Item{ID: id, Cipher: "c", Rev: 2, Deleted: true, DeletedAt: deletedAt}, old, "delete",
		); err != nil {
			t.Fatalf("删除 %s 失败: %v", id, err)
		}
	}

	mkDeleted("keep89", now.Add(-89*24*time.Hour).UnixMilli())
	mkDeleted("drop90", cutoff)
	if _, err := s.PutItemWithHistory(Item{ID: "alive", Cipher: "c", Rev: 1}, nil, "edit"); err != nil {
		t.Fatalf("写入 alive 失败: %v", err)
	}

	n, err := s.PurgeDeleted(DeletedKeepDays)
	if err != nil {
		t.Fatalf("PurgeDeleted 失败: %v", err)
	}
	if n != 1 {
		t.Fatalf("PurgeDeleted 删除 %d 条, want 1", n)
	}
	if _, err := s.GetItem("drop90"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("满 90 天条目应被彻底删除，err=%v", err)
	}
	if _, err := s.GetItem("keep89"); err != nil {
		t.Fatalf("89 天条目不应删除: %v", err)
	}
	if _, err := s.GetItem("alive"); err != nil {
		t.Fatalf("未删除条目不应受影响: %v", err)
	}
	// 历史连带删除。
	if h, err := s.ListHistory("drop90"); err != nil || len(h) != 0 {
		t.Fatalf("满 90 天条目的历史应连带删除，len=%d err=%v", len(h), err)
	}
	if h, err := s.ListHistory("keep89"); err != nil || len(h) == 0 {
		t.Fatalf("保留条目的历史不应删除，len=%d err=%v", len(h), err)
	}
}

func TestItemValidation(t *testing.T) {
	s := openTestStore(t, nil)

	if _, err := s.GetItem(""); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空 ID GetItem 应返回 ErrInvalid，实际 %v", err)
	}
	if _, err := s.GetItem("nope"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("不存在条目应返回 ErrNotFound，实际 %v", err)
	}
	if _, err := s.PutItemWithHistory(Item{ID: ""}, nil, "edit"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空 ID 写入应返回 ErrInvalid，实际 %v", err)
	}
	if _, err := s.PutItemWithHistory(Item{ID: "a"}, nil, ""); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空 reason 应返回 ErrInvalid，实际 %v", err)
	}
	if _, err := s.PutItemWithHistory(Item{ID: "a"}, nil, "bogus"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("非法 reason 应返回 ErrInvalid，实际 %v", err)
	}
	if err := s.AddHistory(HistoryEntry{ItemID: "a", Reason: "edit"}); err != nil {
		t.Fatalf("合法 AddHistory 失败: %v", err)
	}
	if err := s.AddHistory(HistoryEntry{ItemID: "", Reason: "edit"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空 ItemID AddHistory 应返回 ErrInvalid，实际 %v", err)
	}
	if err := s.AddHistory(HistoryEntry{ItemID: "a", Reason: "weird"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("非法 reason AddHistory 应返回 ErrInvalid，实际 %v", err)
	}
	if _, err := s.ListHistory(""); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空 ID ListHistory 应返回 ErrInvalid，实际 %v", err)
	}
	if _, err := s.PurgeDeleted(-1); !errors.Is(err, ErrInvalid) {
		t.Fatalf("负天数 PurgeDeleted 应返回 ErrInvalid，实际 %v", err)
	}
}
