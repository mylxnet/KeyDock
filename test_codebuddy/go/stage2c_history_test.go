package blackbox

// S2c-T04 历史裁剪到 10 条、restore 的 rev 校验、historyId 归属与 reason=restore。
// 只依据 stage2c_interfaces.md 第 2 节与 PROJECT.md 第 4 节。

import (
	"fmt"
	"net/http"
	"testing"
	"time"
)

func (s *s2cServer) restore(t *testing.T, sess s2cSession, itemID string, historyID int64, cipher string, rev, updatedAt int64) s2bResp {
	t.Helper()
	return s.api(t, sess, http.MethodPost, "/api/v1/items/"+itemID+"/restore",
		map[string]any{"historyId": historyID, "cipher": cipher, "rev": rev, "updatedAt": updatedAt})
}

func TestS2cT04HistoryTrimAndRestore(t *testing.T) {
	srv := s2cNewServer(t)
	_, sess := s2cInit(t, srv, s2bDeviceID(131), 0x61)
	now := time.Now().UnixMilli()
	id := "his-0001"

	// 当前版本 rev=1，随后连续修改 12 次（rev 2..13）。
	srv.pushOne(t, sess, s2cItem{ID: id, Cipher: s2cCipherTag(1), Rev: 1, UpdatedAt: now - 200000})
	for rev := int64(2); rev <= 13; rev++ {
		res := srv.pushOne(t, sess, s2cItem{
			ID: id, Cipher: s2cCipherTag(byte(rev)), Rev: rev, UpdatedAt: now - 200000 + rev*1000,
		})
		if res.Status != "accepted" {
			t.Fatalf("第 %d 次修改 status = %q，期望 accepted", rev, res.Status)
		}
	}

	h := srv.history(t, sess, id)
	if len(h) != 10 {
		t.Fatalf("连续修改 12 次后历史 = %d 条，期望裁剪到 10 条", len(h))
	}
	// 保留最近 10 条：旧版本 rev 12 直到 rev 3，按 replacedAt 降序。
	for i, e := range h {
		want := int64(12 - i)
		if e.Rev != want {
			t.Errorf("历史第 %d 条 rev = %d，期望 %d", i, e.Rev, want)
		}
		if e.Reason != "edit" {
			t.Errorf("历史第 %d 条 reason = %q，期望 edit", i, e.Reason)
		}
		if i > 0 && h[i-1].ReplacedAt < e.ReplacedAt {
			t.Errorf("历史未按 replacedAt 降序：第 %d 条 %d < 第 %d 条 %d", i-1, h[i-1].ReplacedAt, i, e.ReplacedAt)
		}
	}

	// restore：rev 必须等于 current.rev+1，否则 409 CONFLICT。
	target := h[2]
	for _, badRev := range []int64{15, 13, 12} {
		wrong := srv.restore(t, sess, id, target.ID, s2cCipherTag(0x77), badRev, now)
		if wrong.status != http.StatusConflict {
			t.Errorf("restore rev=%d（current=13）= %d，期望 409，体: %s", badRev, wrong.status, wrong.body)
			continue
		}
		if code := s2bErrorCode(t, wrong); code != "CONFLICT" {
			t.Errorf("restore rev=%d code = %s，期望 CONFLICT", badRev, code)
		}
	}
	// 409 后当前版本与历史均不应改变。
	sr, _ := srv.syncAt(t, sess, "since=0")
	if it := s2cFindSyncItem(t, sr, id); it.Rev != 13 {
		t.Errorf("restore 409 后当前 rev = %d，期望仍为 13", it.Rev)
	}
	if h2 := srv.history(t, sess, id); len(h2) != 10 {
		t.Errorf("restore 409 后历史 = %d 条，期望仍为 10", len(h2))
	}

	// 正确的 rev=14 → 200，当前版本写入历史 reason=restore。
	ok := srv.restore(t, sess, id, target.ID, s2cCipherTag(0x77), 14, now)
	if ok.status != http.StatusOK {
		t.Fatalf("restore rev=14 = %d，期望 200，体: %s", ok.status, ok.body)
	}
	var rr struct {
		ServerAt int64 `json:"serverAt"`
	}
	s2bDecode(t, ok, &rr)
	if rr.ServerAt <= 0 {
		t.Errorf("restore 返回 serverAt = %d，期望正数", rr.ServerAt)
	}

	sr, _ = srv.syncAt(t, sess, "since=0")
	it := s2cFindSyncItem(t, sr, id)
	if it.Rev != 14 || it.Cipher != s2cCipherTag(0x77) {
		t.Errorf("restore 后当前版本 rev/cipher = %d/%q，期望 14/新密文", it.Rev, it.Cipher)
	}
	h = srv.history(t, sess, id)
	if len(h) != 10 {
		t.Fatalf("restore 后历史 = %d 条，期望仍裁剪为 10", len(h))
	}
	if h[0].Reason != "restore" {
		t.Errorf("restore 后最新历史 reason = %q，期望 restore", h[0].Reason)
	}
	if h[0].Rev != 13 || h[0].Cipher != s2cCipherTag(13) {
		t.Errorf("restore 写入的历史应为修复前版本 rev=13，实际 rev=%d", h[0].Rev)
	}
}

func TestS2cT04HistoryOwnership(t *testing.T) {
	srv := s2cNewServer(t)
	_, sess := s2cInit(t, srv, s2bDeviceID(132), 0x62)
	now := time.Now().UnixMilli()

	// 条目 A 有两条历史。
	a := "his-a-0001"
	srv.pushOne(t, sess, s2cItem{ID: a, Cipher: s2cCipherTag(1), Rev: 1, UpdatedAt: now - 100000})
	srv.pushOne(t, sess, s2cItem{ID: a, Cipher: s2cCipherTag(2), Rev: 2, UpdatedAt: now - 90000})
	ha := srv.history(t, sess, a)
	if len(ha) != 1 {
		t.Fatalf("条目 A 历史 = %d 条，期望 1", len(ha))
	}

	// 条目 B 的两条历史，取其 historyId 用于跨条目恢复。
	b := "his-b-0001"
	srv.pushOne(t, sess, s2cItem{ID: b, Cipher: s2cCipherTag(3), Rev: 1, UpdatedAt: now - 100000})
	srv.pushOne(t, sess, s2cItem{ID: b, Cipher: s2cCipherTag(4), Rev: 2, UpdatedAt: now - 90000})
	hb := srv.history(t, sess, b)
	if len(hb) != 1 {
		t.Fatalf("条目 B 历史 = %d 条，期望 1", len(hb))
	}

	// historyId 不属于该条 → 404。
	r := srv.restore(t, sess, a, hb[0].ID, s2cCipherTag(9), 3, now)
	if r.status != http.StatusNotFound {
		t.Errorf("跨条目 historyId restore = %d，期望 404，体: %s", r.status, r.body)
	}

	// 不存在的 itemID → GET history 404。
	if r := srv.api(t, sess, http.MethodGet, "/api/v1/items/his-none-01/history", nil); r.status != http.StatusNotFound {
		t.Errorf("不存在条目的历史 = %d，期望 404", r.status)
	}

	// 不存在的 historyId → 404。
	if r := srv.restore(t, sess, a, 99999999, s2cCipherTag(9), 3, now); r.status != http.StatusNotFound {
		t.Errorf("不存在 historyId restore = %d，期望 404，体: %s", r.status, r.body)
	}

	// 上述失败不应改变 A。
	sr, _ := srv.syncAt(t, sess, "since=0")
	if it := s2cFindSyncItem(t, sr, a); it.Rev != 2 || it.Cipher != s2cCipherTag(2) {
		t.Errorf("失败的 restore 改动了条目 A：rev/cipher = %d/%q", it.Rev, it.Cipher)
	}
}

// s2cHistoryIDs 便于调试输出。
func s2cHistoryIDs(h []s2cHistoryEntry) string {
	out := ""
	for _, e := range h {
		out += fmt.Sprintf("%d(rev=%d,%s) ", e.ID, e.Rev, e.Reason)
	}
	return out
}
