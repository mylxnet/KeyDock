package blackbox

// S2c-T01 冲突判定（接口 1.2 表格逐行）与 S2c-T02 sync 增量/游标/分页。
// 只依据 stage2c_interfaces.md 第 1 节、PROJECT.md 6.1/6.4；不看实现。

import (
	"fmt"
	"net/http"
	"testing"
	"time"
)

// ---------- S2c-T01 冲突表 ----------

func TestS2cT01ConflictTable(t *testing.T) {
	srv := s2cNewServer(t)
	_, sess := s2cInit(t, srv, s2bDeviceID(101), 0x31)
	now := time.Now().UnixMilli()
	id := "itm-conf-0001"

	// 行 1：服务端无此 id → 插入、accepted，无历史。
	res := srv.pushOne(t, sess, s2cItem{ID: id, Cipher: s2cCipherTag(1), Rev: 1, UpdatedAt: now - 100000})
	if res.Kind != "item" {
		t.Errorf("插入结果 kind = %q，期望 item", res.Kind)
	}
	if res.Status != "accepted" {
		t.Fatalf("新 id 插入 status = %q，期望 accepted", res.Status)
	}
	if h := srv.history(t, sess, id); len(h) != 0 {
		t.Errorf("新 id 插入后历史 = %d 条，期望 0", len(h))
	}

	// 行 2：updatedAt 更旧一方胜出且 rev=current.rev+1 → 覆盖 accepted，旧版本进历史 reason=edit。
	res = srv.pushOne(t, sess, s2cItem{ID: id, Cipher: s2cCipherTag(2), Rev: 2, UpdatedAt: now - 90000})
	if res.Status != "accepted" {
		t.Fatalf("rev=current.rev+1 覆盖 status = %q，期望 accepted", res.Status)
	}
	h := srv.history(t, sess, id)
	if len(h) != 1 {
		t.Fatalf("覆盖后历史 = %d 条，期望 1", len(h))
	}
	if h[0].Reason != "edit" {
		t.Errorf("rev+1 覆盖的历史 reason = %q，期望 edit", h[0].Reason)
	}
	if h[0].Rev != 1 || h[0].Cipher != s2cCipherTag(1) {
		t.Errorf("覆盖历史应为旧版本 rev=1/cipher(tag1)，实际 rev=%d", h[0].Rev)
	}

	// 行 3：updatedAt 更新但 rev 不等于 current.rev+1 → 覆盖 accepted，旧版本 reason=conflict。
	res = srv.pushOne(t, sess, s2cItem{ID: id, Cipher: s2cCipherTag(3), Rev: 9, UpdatedAt: now - 80000})
	if res.Status != "accepted" {
		t.Fatalf("rev 非 +1 的覆盖 status = %q，期望 accepted", res.Status)
	}
	h = srv.history(t, sess, id)
	if len(h) != 2 {
		t.Fatalf("第二次覆盖后历史 = %d 条，期望 2", len(h))
	}
	if h[0].Reason != "conflict" {
		t.Errorf("rev 非 +1 覆盖的历史 reason = %q，期望 conflict", h[0].Reason)
	}
	if h[0].Rev != 2 {
		t.Errorf("该历史应为 rev=2，实际 rev=%d", h[0].Rev)
	}

	// 行 4：incoming.updatedAt <= current.updatedAt → superseded，来稿写入历史 reason=conflict，返回当前版本。
	res = srv.pushOne(t, sess, s2cItem{ID: id, Cipher: s2cCipherTag(4), Rev: 10, UpdatedAt: now - 150000})
	if res.Status != "superseded" {
		t.Fatalf("较旧来稿 status = %q，期望 superseded", res.Status)
	}
	if res.Current == nil {
		t.Fatalf("superseded 未返回服务端当前版本")
	}
	if res.Current.Cipher != s2cCipherTag(3) {
		t.Errorf("superseded 返回的 current cipher 不是服务端当前版本")
	}
	h = srv.history(t, sess, id)
	if len(h) != 3 {
		t.Fatalf("superseded 后历史 = %d 条，期望 3", len(h))
	}
	if h[0].Reason != "conflict" || h[0].Cipher != s2cCipherTag(4) {
		t.Errorf("superseded 来稿应写入历史 reason=conflict，实际 reason=%q", h[0].Reason)
	}

	// 行 5：cipher、deleted、updatedAt 完全相同 → unchanged，不写历史（rev 不同不影响判定）。
	res = srv.pushOne(t, sess, s2cItem{ID: id, Cipher: s2cCipherTag(3), Rev: 999, UpdatedAt: now - 80000})
	if res.Status != "unchanged" {
		t.Fatalf("完全相同来稿 status = %q，期望 unchanged", res.Status)
	}
	if h = srv.history(t, sess, id); len(h) != 3 {
		t.Errorf("unchanged 后历史 = %d 条，期望仍为 3", len(h))
	}

	// 行 6：删除来稿更新 → accepted，设置 deleted_at，旧版本进历史 reason=delete。
	res = srv.pushOne(t, sess, s2cItem{ID: id, Cipher: "", Rev: 10, UpdatedAt: now - 70000, Deleted: true})
	if res.Status != "accepted" {
		t.Fatalf("删除胜出 status = %q，期望 accepted", res.Status)
	}
	h = srv.history(t, sess, id)
	if len(h) != 4 {
		t.Fatalf("删除后历史 = %d 条，期望 4", len(h))
	}
	if h[0].Reason != "delete" {
		t.Errorf("删除写历史 reason = %q，期望 delete", h[0].Reason)
	}
	sr, _ := srv.syncAt(t, sess, "since=0")
	if it := s2cFindSyncItem(t, sr, id); !it.Deleted || it.DeletedAt <= 0 {
		t.Errorf("删除后 sync 返回 deleted=%v deletedAt=%d，期望 true 且 >0", it.Deleted, it.DeletedAt)
	}

	// 行 7：删除来稿但 updatedAt 更旧 → superseded，且删除来稿不写历史。
	res = srv.pushOne(t, sess, s2cItem{ID: id, Cipher: "", Rev: 11, UpdatedAt: now - 160000, Deleted: true})
	if res.Status != "superseded" {
		t.Fatalf("较旧删除来稿 status = %q，期望 superseded", res.Status)
	}
	if h = srv.history(t, sess, id); len(h) != 4 {
		t.Errorf("较旧删除来稿写入了历史：历史 = %d 条，期望 4", len(h))
	}

	// 行 8：从删除恢复（来稿 deleted=false 且胜出）→ accepted，清空 deleted_at，旧版本进历史。
	res = srv.pushOne(t, sess, s2cItem{ID: id, Cipher: s2cCipherTag(5), Rev: 11, UpdatedAt: now - 60000})
	if res.Status != "accepted" {
		t.Fatalf("删除恢复 status = %q，期望 accepted", res.Status)
	}
	h = srv.history(t, sess, id)
	if len(h) != 5 {
		t.Fatalf("删除恢复后历史 = %d 条，期望 5", len(h))
	}
	if h[0].Reason != "edit" || h[0].Rev != 10 {
		t.Errorf("删除恢复的历史 reason/rev = %q/%d，期望 edit/10", h[0].Reason, h[0].Rev)
	}
	sr, _ = srv.syncAt(t, sess, "since=0")
	it := s2cFindSyncItem(t, sr, id)
	if it.Deleted || it.DeletedAt != 0 {
		t.Errorf("恢复后 sync 返回 deleted=%v deletedAt=%d，期望 false/0", it.Deleted, it.DeletedAt)
	}
	if it.Cipher != s2cCipherTag(5) {
		t.Errorf("恢复后 cipher 不是新值")
	}
	if it.Rev != 11 {
		t.Errorf("恢复后 rev = %d，期望 11", it.Rev)
	}
}

// S2c-T01 补充：groups / neverSave 正常入库并在 sync 中回传（这两类不保留历史）。
func TestS2cT01GroupsAndNeverSave(t *testing.T) {
	srv := s2cNewServer(t)
	_, sess := s2cInit(t, srv, s2bDeviceID(102), 0x32)
	now := time.Now().UnixMilli()

	pr := srv.pushOK(t, sess, s2cPushBody{
		Items:     []s2cItem{},
		Groups:    []s2cGroup{{ID: "grp-0001", Cipher: s2cCipherTag(6), Sort: 3, UpdatedAt: now - 50000}},
		NeverSave: []s2cNever{{ID: "nsv-0001", Cipher: s2cCipherTag(7)}},
	})
	if len(pr.Results) != 2 {
		t.Fatalf("groups/neverSave 推送返回 %d 条结果，期望 2：%+v", len(pr.Results), pr.Results)
	}
	var seenGroup, seenNever bool
	for _, r := range pr.Results {
		switch r.Kind {
		case "group":
			seenGroup = r.Status == "accepted"
		case "neverSave":
			seenNever = r.Status == "accepted"
		default:
			t.Errorf("未知结果 kind = %q", r.Kind)
		}
	}
	if !seenGroup || !seenNever {
		t.Errorf("groups/neverSave 未全部 accepted：%+v", pr.Results)
	}

	sr, _ := srv.syncAt(t, sess, "since=0")
	if len(sr.Groups) != 1 || sr.Groups[0].ID != "grp-0001" || sr.Groups[0].Sort != 3 || sr.Groups[0].Cipher != s2cCipherTag(6) {
		t.Errorf("sync 返回的 groups 不符：%+v", sr.Groups)
	}
	if len(sr.NeverSave) != 1 || sr.NeverSave[0].ID != "nsv-0001" || sr.NeverSave[0].Cipher != s2cCipherTag(7) {
		t.Errorf("sync 返回的 neverSave 不符：%+v", sr.NeverSave)
	}
}

// ---------- S2c-T02 sync ----------

func TestS2cT02SyncBasics(t *testing.T) {
	srv := s2cNewServer(t)
	_, sess := s2cInit(t, srv, s2bDeviceID(111), 0x41)
	now := time.Now().UnixMilli()

	// since 缺省为 0：空库返回 200、cursor=0、三类空。
	sr, r := srv.syncAt(t, sess, "")
	if r.status != http.StatusOK {
		t.Fatalf("空库 GET /sync = %d，期望 200，体: %s", r.status, r.body)
	}
	if sr.Cursor != 0 {
		t.Errorf("空库 cursor = %d，期望 0", sr.Cursor)
	}
	if len(sr.Items) != 0 {
		t.Errorf("空库 items = %d，期望 0", len(sr.Items))
	}
	if sr.ServerTime <= 0 {
		t.Errorf("serverTime = %d，期望正数毫秒", sr.ServerTime)
	}

	// 非法 since → 400 BAD_REQUEST。
	for _, q := range []string{"since=abc", "since=-1", "since=1.5"} {
		_, br := srv.syncAt(t, sess, q)
		if br.status != http.StatusBadRequest {
			t.Errorf("GET /sync?%s = %d，期望 400，体: %s", q, br.status, br.body)
			continue
		}
		if code := s2bErrorCode(t, br); code != "BAD_REQUEST" {
			t.Errorf("GET /sync?%s code = %s，期望 BAD_REQUEST", q, code)
		}
	}

	// 推送 3 条，cursor 严格为正且等于本次最大 server_at。
	var ids []string
	for i := 1; i <= 3; i++ {
		id := fmt.Sprintf("sy-%05d", i)
		ids = append(ids, id)
		if res := srv.pushOne(t, sess, s2cItem{ID: id, Cipher: s2cCipherTag(byte(i)), Rev: 1, UpdatedAt: now - 50000}); res.Status != "accepted" {
			t.Fatalf("第 %d 条推送 status = %q", i, res.Status)
		}
	}
	sr, r = srv.syncAt(t, sess, "since=0")
	if r.status != http.StatusOK {
		t.Fatalf("推送后 GET /sync = %d，期望 200，体: %s", r.status, r.body)
	}
	if len(sr.Items) != 3 {
		t.Fatalf("since=0 返回 %d 条，期望 3", len(sr.Items))
	}
	for i := 1; i < len(sr.Items); i++ {
		if sr.Items[i-1].ServerAt >= sr.Items[i].ServerAt {
			t.Errorf("items 未按 serverAt 严格升序：%d >= %d", sr.Items[i-1].ServerAt, sr.Items[i].ServerAt)
		}
	}
	if sr.Cursor != sr.Items[len(sr.Items)-1].ServerAt {
		t.Errorf("cursor = %d，期望等于本次最大 serverAt %d", sr.Cursor, sr.Items[len(sr.Items)-1].ServerAt)
	}

	// 无变化时 cursor 等于 since。
	sr2, _ := srv.syncAt(t, sess, fmt.Sprintf("since=%d", sr.Cursor))
	if len(sr2.Items) != 0 || sr2.Cursor != sr.Cursor {
		t.Errorf("无变化时 items=%d cursor=%d，期望 0/%d", len(sr2.Items), sr2.Cursor, sr.Cursor)
	}

	// 增量只返回 server_at > since 的记录；含已删除。
	oldCursor := sr.Cursor
	del := ids[2]
	if res := srv.pushOne(t, sess, s2cItem{ID: del, Cipher: "", Rev: 2, UpdatedAt: now - 40000, Deleted: true}); res.Status != "accepted" {
		t.Fatalf("删除推送 status = %q，期望 accepted", res.Status)
	}
	sr3, _ := srv.syncAt(t, sess, fmt.Sprintf("since=%d", oldCursor))
	if len(sr3.Items) != 1 {
		t.Fatalf("增量返回 %d 条，期望 1（仅被删除条目）", len(sr3.Items))
	}
	if sr3.Items[0].ID != del || !sr3.Items[0].Deleted {
		t.Errorf("增量条目 = %+v，期望 %s 且 deleted=true", sr3.Items[0], del)
	}
	if sr3.Cursor <= oldCursor {
		t.Errorf("删除后 cursor = %d，应大于 %d", sr3.Cursor, oldCursor)
	}
}

// S2c-T02 分页：构造 5001 条，单次最多 5000 条且 more=true，用新 cursor 续拉剩余 1 条。
func TestS2cT02SyncPagination(t *testing.T) {
	srv := s2cNewServer(t)
	_, sess := s2cInit(t, srv, s2bDeviceID(112), 0x42)
	now := time.Now().UnixMilli()

	const total = 5001
	const batch = 1000
	sent := 0
	for n := 1; sent < total; n++ {
		size := batch
		if total-sent < size {
			size = total - sent
		}
		items := make([]s2cItem, 0, size)
		for i := 0; i < size; i++ {
			idx := sent + i
			items = append(items, s2cItem{
				ID:        fmt.Sprintf("pg-%05d", idx),
				Cipher:    s2cCipherTag(byte(idx%251 + 1)),
				Rev:       1,
				UpdatedAt: now - 50000,
			})
		}
		pr := srv.pushOK(t, sess, s2cPushBody{Items: items, Groups: []s2cGroup{}, NeverSave: []s2cNever{}})
		if len(pr.Results) != size {
			t.Fatalf("第 %d 批返回 %d 条结果，期望 %d", n, len(pr.Results), size)
		}
		for _, r := range pr.Results {
			if r.Status != "accepted" {
				t.Fatalf("第 %d 批存在非 accepted：%+v", n, r)
			}
		}
		sent += size
	}

	first, r := srv.syncAt(t, sess, "since=0")
	if r.status != http.StatusOK {
		t.Fatalf("分页第一次 GET /sync = %d，期望 200，体: %s", r.status, r.body)
	}
	if len(first.Items) != 5000 {
		t.Fatalf("第一次同步返回 %d 条，期望 5000", len(first.Items))
	}
	if !first.More {
		t.Errorf("超过 5000 条时 more 应为 true")
	}
	if first.Cursor != first.Items[len(first.Items)-1].ServerAt {
		t.Errorf("分页 cursor = %d，期望等于本页最大 serverAt %d", first.Cursor, first.Items[len(first.Items)-1].ServerAt)
	}

	second, r := srv.syncAt(t, sess, fmt.Sprintf("since=%d", first.Cursor))
	if r.status != http.StatusOK {
		t.Fatalf("分页第二次 GET /sync = %d，期望 200，体: %s", r.status, r.body)
	}
	if len(second.Items) != 1 {
		t.Fatalf("第二次同步返回 %d 条，期望 1", len(second.Items))
	}
	if second.More {
		t.Errorf("剩余 1 条时 more 应为 false")
	}
	if second.Items[0].ID != "pg-05000" {
		t.Errorf("第二页条目 = %s，期望 pg-05000", second.Items[0].ID)
	}
}

// s2cPushItemBatches 按每批 1000 条推送 items，返回实际条数。
func (s *s2cServer) pushItemBatches(t *testing.T, sess s2cSession, prefix string, total int, now int64) {
	t.Helper()
	const batch = 1000
	for sent := 0; sent < total; {
		size := batch
		if total-sent < size {
			size = total - sent
		}
		items := make([]s2cItem, 0, size)
		for i := 0; i < size; i++ {
			idx := sent + i
			items = append(items, s2cItem{
				ID:        fmt.Sprintf("%s-%05d", prefix, idx),
				Cipher:    s2cCipherTag(byte(idx%251 + 1)),
				Rev:       1,
				UpdatedAt: now - 50000,
			})
		}
		pr := s.pushOK(t, sess, s2cPushBody{Items: items, Groups: []s2cGroup{}, NeverSave: []s2cNever{}})
		for _, r := range pr.Results {
			if r.Status != "accepted" {
				t.Fatalf("%s 第 %d 条推送 status = %q", prefix, sent, r.Status)
			}
		}
		sent += size
	}
}

// s2cMaxServerAt 取三类记录中的最大 server_at，用于核对 cursor。
func s2cMaxServerAt(r s2cSyncResp) int64 {
	var max int64
	for _, it := range r.Items {
		if it.ServerAt > max {
			max = it.ServerAt
		}
	}
	for _, g := range r.Groups {
		if g.ServerAt > max {
			max = g.ServerAt
		}
	}
	for _, n := range r.NeverSave {
		if n.ServerAt > max {
			max = n.ServerAt
		}
	}
	return max
}

// S2c-T02 边界：三类合计恰好 5000 条时 more 必须为 false。
func TestS2cT02SyncExactLimit(t *testing.T) {
	srv := s2cNewServer(t)
	_, sess := s2cInit(t, srv, s2bDeviceID(113), 0x43)
	now := time.Now().UnixMilli()

	srv.pushItemBatches(t, sess, "ex", 4000, now)
	groups := make([]s2cGroup, 1000)
	for i := range groups {
		groups[i] = s2cGroup{
			ID:        fmt.Sprintf("exg-%04d", i),
			Cipher:    s2cCipherTag(byte(i%251 + 1)),
			Sort:      int64(i),
			UpdatedAt: now - 50000,
		}
	}
	pr := srv.pushOK(t, sess, s2cPushBody{Items: []s2cItem{}, Groups: groups, NeverSave: []s2cNever{}})
	if len(pr.Results) != 1000 {
		t.Fatalf("groups 推送返回 %d 条结果，期望 1000", len(pr.Results))
	}

	sr, r := srv.syncAt(t, sess, "since=0")
	if r.status != http.StatusOK {
		t.Fatalf("恰好 5000 条 GET /sync = %d，期望 200，体: %s", r.status, r.body)
	}
	if len(sr.Items) != 4000 || len(sr.Groups) != 1000 {
		t.Fatalf("返回 items=%d groups=%d，期望 4000/1000", len(sr.Items), len(sr.Groups))
	}
	if sr.More {
		t.Errorf("三类合计恰好 5000 条时 more 应为 false")
	}
	if want := s2cMaxServerAt(sr); sr.Cursor != want {
		t.Errorf("cursor = %d，期望等于最大 serverAt %d", sr.Cursor, want)
	}
	for i := 1; i < len(sr.Groups); i++ {
		if sr.Groups[i-1].ServerAt >= sr.Groups[i].ServerAt {
			t.Errorf("groups 未按 serverAt 严格升序：%d >= %d", sr.Groups[i-1].ServerAt, sr.Groups[i].ServerAt)
		}
	}
}

// S2c-T02 分页：5000 条上限按三类合计计算，而不是每类各 5000。
func TestS2cT02SyncPaginationMixed(t *testing.T) {
	srv := s2cNewServer(t)
	_, sess := s2cInit(t, srv, s2bDeviceID(114), 0x44)
	now := time.Now().UnixMilli()

	srv.pushItemBatches(t, sess, "mx", 4000, now)
	groups := make([]s2cGroup, 1000)
	for i := range groups {
		groups[i] = s2cGroup{
			ID:        fmt.Sprintf("mxg-%04d", i),
			Cipher:    s2cCipherTag(byte(i%251 + 1)),
			Sort:      int64(i),
			UpdatedAt: now - 50000,
		}
	}
	srv.pushOK(t, sess, s2cPushBody{Items: []s2cItem{}, Groups: groups, NeverSave: []s2cNever{}})
	// 最后一条 neverSave 使总数达到 5001。
	if res := srv.pushOK(t, sess, s2cPushBody{
		Items:     []s2cItem{},
		Groups:    []s2cGroup{},
		NeverSave: []s2cNever{{ID: "mxn-0000", Cipher: s2cCipherTag(9)}},
	}); len(res.Results) != 1 || res.Results[0].Status != "accepted" {
		t.Fatalf("neverSave 推送异常：%+v", res.Results)
	}

	first, r := srv.syncAt(t, sess, "since=0")
	if r.status != http.StatusOK {
		t.Fatalf("混合分页第一次 GET /sync = %d，期望 200，体: %s", r.status, r.body)
	}
	if total := len(first.Items) + len(first.Groups) + len(first.NeverSave); total != 5000 {
		t.Fatalf("第一页三类合计 %d 条，期望 5000（items=%d groups=%d never=%d）",
			total, len(first.Items), len(first.Groups), len(first.NeverSave))
	}
	if !first.More {
		t.Errorf("三类合计 5001 条时 more 应为 true")
	}
	if want := s2cMaxServerAt(first); first.Cursor != want {
		t.Errorf("第一页 cursor = %d，期望等于最大 serverAt %d", first.Cursor, want)
	}

	second, r := srv.syncAt(t, sess, fmt.Sprintf("since=%d", first.Cursor))
	if r.status != http.StatusOK {
		t.Fatalf("混合分页第二次 GET /sync = %d，期望 200，体: %s", r.status, r.body)
	}
	if n := len(second.Items) + len(second.Groups) + len(second.NeverSave); n != 1 {
		t.Fatalf("第二页合计 %d 条，期望 1", n)
	}
	if len(second.NeverSave) != 1 || second.NeverSave[0].ID != "mxn-0000" {
		t.Errorf("第二页应为剩余 neverSave，实际 %+v", second.NeverSave)
	}
	if second.More {
		t.Errorf("剩余 1 条时 more 应为 false")
	}
}
