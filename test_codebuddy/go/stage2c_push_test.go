package blackbox

// S2c-T03 push 逐条校验、单条拒绝不影响其他、每类条数上限与 20 MB 体积上限。
// 只依据 stage2c_interfaces.md 1.2。

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestS2cT03PushValidation(t *testing.T) {
	srv := s2cNewServer(t)
	_, sess := s2cInit(t, srv, s2bDeviceID(121), 0x51)
	now := time.Now().UnixMilli()

	seq := 0
	newID := func() string {
		seq++
		return fmt.Sprintf("val-%04d", seq)
	}

	mustReject := func(name string, it s2cItem, wantCode string) {
		t.Helper()
		res := srv.pushOne(t, sess, it)
		if res.Status != "rejected" {
			t.Errorf("%s：status = %q，期望 rejected", name, res.Status)
			return
		}
		if wantCode != "" {
			if res.Code != wantCode {
				t.Errorf("%s：rejected code = %q，期望 %q", name, res.Code, wantCode)
			}
		} else if res.Code == "" {
			t.Errorf("%s：rejected 未给出 code", name)
		}
	}

	// id 长度边界：8 / 64 接受，7 / 65 拒绝。
	if res := srv.pushOne(t, sess, s2cItem{ID: "abcdefgh", Cipher: s2cCipher(), Rev: 1, UpdatedAt: now - 50000}); res.Status != "accepted" {
		t.Errorf("8 位 id status = %q，期望 accepted", res.Status)
	}
	if res := srv.pushOne(t, sess, s2cItem{ID: strings.Repeat("A", 64), Cipher: s2cCipher(), Rev: 1, UpdatedAt: now - 50000}); res.Status != "accepted" {
		t.Errorf("64 位 id status = %q，期望 accepted", res.Status)
	}
	mustReject("7 位 id", s2cItem{ID: "abcdefg", Cipher: s2cCipher(), Rev: 1, UpdatedAt: now - 50000}, "")
	mustReject("65 位 id", s2cItem{ID: strings.Repeat("A", 65), Cipher: s2cCipher(), Rev: 1, UpdatedAt: now - 50000}, "")
	// 接口规定 id 只允许 [A-Za-z0-9_-]，其他字符即使长度合法也应拒绝。
	mustReject("id 含空格", s2cItem{ID: "bad id00", Cipher: s2cCipher(), Rev: 1, UpdatedAt: now - 50000}, "")
	mustReject("id 含 @", s2cItem{ID: "bad@id00", Cipher: s2cCipher(), Rev: 1, UpdatedAt: now - 50000}, "")

	// cipher 非法：非 JSON、iv 长度非 12、版本号非 1、iv 不是 Base64。
	mustReject("cipher 非 JSON", s2cItem{ID: newID(), Cipher: "not-json", Rev: 1, UpdatedAt: now - 50000}, "")
	mustReject("iv 0 字节", s2cItem{ID: newID(), Cipher: s2cCipherIV(0, 32), Rev: 1, UpdatedAt: now - 50000}, "")
	mustReject("iv 11 字节", s2cItem{ID: newID(), Cipher: s2cCipherIV(11, 32), Rev: 1, UpdatedAt: now - 50000}, "")
	mustReject("iv 13 字节", s2cItem{ID: newID(), Cipher: s2cCipherIV(13, 32), Rev: 1, UpdatedAt: now - 50000}, "")
	mustReject("cipher 缺 ct", s2cItem{ID: newID(), Cipher: fmt.Sprintf(`{"v":1,"iv":%q}`, s2cB64Zeros(12)), Rev: 1, UpdatedAt: now - 50000}, "")
	mustReject("cipher v=2", s2cItem{ID: newID(), Cipher: fmt.Sprintf(`{"v":2,"iv":%q,"ct":%q}`, s2cB64Zeros(12), s2cB64Zeros(32)), Rev: 1, UpdatedAt: now - 50000}, "")
	mustReject("iv 非 Base64", s2cItem{ID: newID(), Cipher: `{"v":1,"iv":"not-base64!","ct":"AAAA"}`, Rev: 1, UpdatedAt: now - 50000}, "")

	// 64 KB 上限：以整个 cipher 字符串计，精确构造 65536（接受）与 65537（拒绝）。
	// Base64 长度按 4 字节跳变，用 JSON 空白补齐到精确边界。
	justUnder := s2cCipherIV(12, 49120)
	exact := strings.Replace(justUnder, `{"v":1`, `{"v":1 `, 1)
	justOver := strings.Replace(justUnder, `{"v":1`, `{"v":1  `, 1)
	t.Logf("构造的 cipher 长度：%d（应 ≤65536）、%d（应 =65536）、%d（应 >65536）",
		len(justUnder), len(exact), len(justOver))
	if len(exact) != 65536 || len(justOver) != 65537 {
		t.Fatalf("cipher 边界构造失败：%d / %d", len(exact), len(justOver))
	}
	if res := srv.pushOne(t, sess, s2cItem{ID: newID(), Cipher: justUnder, Rev: 1, UpdatedAt: now - 50000}); res.Status != "accepted" {
		t.Errorf("65535 字节 cipher status = %q，期望 accepted", res.Status)
	}
	if res := srv.pushOne(t, sess, s2cItem{ID: newID(), Cipher: exact, Rev: 1, UpdatedAt: now - 50000}); res.Status != "accepted" {
		t.Errorf("65536 字节 cipher status = %q，期望 accepted", res.Status)
	}
	mustReject("65537 字节 cipher", s2cItem{ID: newID(), Cipher: justOver, Rev: 1, UpdatedAt: now - 50000}, "")

	// deleted=true 时 cipher 可为空串。
	delID := newID()
	if res := srv.pushOne(t, sess, s2cItem{ID: delID, Cipher: "", Rev: 2, UpdatedAt: now - 1000, Deleted: true}); res.Status != "accepted" {
		t.Errorf("deleted=true 空 cipher status = %q，期望 accepted", res.Status)
	}
	if sr, _ := srv.syncAt(t, sess, "since=0"); !s2cFindSyncItem(t, sr, delID).Deleted {
		t.Errorf("deleted=true 空 cipher 未按删除入库")
	}

	// 时钟偏差：晚于 Now+5min 拒绝且 code=CLOCK_SKEW；Now+4min 接受。
	mustReject("updatedAt=Now+10min",
		s2cItem{ID: newID(), Cipher: s2cCipher(), Rev: 1, UpdatedAt: now + 10*60*1000}, "CLOCK_SKEW")
	if res := srv.pushOne(t, sess, s2cItem{ID: newID(), Cipher: s2cCipher(), Rev: 1, UpdatedAt: now + 4*60*1000}); res.Status != "accepted" {
		t.Errorf("updatedAt=Now+4min status = %q，期望 accepted", res.Status)
	}

	// 单条校验失败只影响该条。
	bad := s2cItem{ID: "badid00", Cipher: "not-json", Rev: 1, UpdatedAt: now - 50000}
	good := s2cItem{ID: newID(), Cipher: s2cCipher(), Rev: 1, UpdatedAt: now - 50000}
	pr := srv.pushOK(t, sess, s2cItemsOf(bad, good))
	if len(pr.Results) != 2 {
		t.Fatalf("混合推送返回 %d 条结果，期望 2", len(pr.Results))
	}
	if pr.Results[0].Status != "rejected" {
		t.Errorf("坏条目 status = %q，期望 rejected", pr.Results[0].Status)
	}
	if pr.Results[1].Status != "accepted" {
		t.Errorf("同一请求中的好条目 status = %q，期望 accepted", pr.Results[1].Status)
	}
	// 响应 cursor 应为本次写入后的最大 server_at；被拒绝的条目不参与。
	if pr.Cursor != pr.Results[1].ServerAt || pr.Cursor <= 0 {
		t.Errorf("push cursor = %d，期望等于唯一 accepted 的 serverAt %d", pr.Cursor, pr.Results[1].ServerAt)
	}
}

// S2c-T03 每类超过 1000 条 → 整个请求 400。
func TestS2cT03PushClassLimits(t *testing.T) {
	srv := s2cNewServer(t)
	_, sess := s2cInit(t, srv, s2bDeviceID(122), 0x52)
	now := time.Now().UnixMilli()

	items := make([]s2cItem, 1001)
	for i := range items {
		items[i] = s2cItem{ID: fmt.Sprintf("blk-%04d", i), Cipher: s2cCipher(), Rev: 1, UpdatedAt: now - 50000}
	}
	if r := srv.push(t, sess, s2cPushBody{Items: items, Groups: []s2cGroup{}, NeverSave: []s2cNever{}}); r.status != http.StatusBadRequest {
		t.Errorf("1001 条 items = %d，期望 400，体: %s", r.status, r.body)
	}

	groups := make([]s2cGroup, 1001)
	for i := range groups {
		groups[i] = s2cGroup{ID: fmt.Sprintf("blg-%04d", i), Cipher: s2cCipher(), Sort: int64(i), UpdatedAt: now - 50000}
	}
	if r := srv.push(t, sess, s2cPushBody{Items: []s2cItem{}, Groups: groups, NeverSave: []s2cNever{}}); r.status != http.StatusBadRequest {
		t.Errorf("1001 条 groups = %d，期望 400，体: %s", r.status, r.body)
	}

	nevers := make([]s2cNever, 1001)
	for i := range nevers {
		nevers[i] = s2cNever{ID: fmt.Sprintf("bln-%04d", i), Cipher: s2cCipher()}
	}
	if r := srv.push(t, sess, s2cPushBody{Items: []s2cItem{}, Groups: []s2cGroup{}, NeverSave: nevers}); r.status != http.StatusBadRequest {
		t.Errorf("1001 条 neverSave = %d，期望 400，体: %s", r.status, r.body)
	}

	// 恰好 1000 条应被接受。
	exact := make([]s2cItem, 1000)
	for i := range exact {
		exact[i] = s2cItem{ID: fmt.Sprintf("ok-%05d", i), Cipher: s2cCipher(), Rev: 1, UpdatedAt: now - 50000}
	}
	pr := srv.pushOK(t, sess, s2cPushBody{Items: exact, Groups: []s2cGroup{}, NeverSave: []s2cNever{}})
	if len(pr.Results) != 1000 {
		t.Errorf("1000 条 items 返回 %d 条结果，期望 1000", len(pr.Results))
	}
}

// S2c-T03 20 MB 上限仅此接口放宽：1 MB 以上仍可推送，超过 20 MB 返回 413。
func TestS2cT03PushBodyLimits(t *testing.T) {
	srv := s2cNewServer(t)
	_, sess := s2cInit(t, srv, s2bDeviceID(123), 0x53)
	now := time.Now().UnixMilli()

	// 20 条 × 约 60 KB ≈ 1.2 MB，超过普通接口 1 MB 上限，本接口应接受。
	big := s2cCipherIV(12, 45000)
	items := make([]s2cItem, 20)
	for i := range items {
		items[i] = s2cItem{ID: fmt.Sprintf("big-%04d", i), Cipher: big, Rev: 1, UpdatedAt: now - 50000}
	}
	if r := srv.push(t, sess, s2cPushBody{Items: items, Groups: []s2cGroup{}, NeverSave: []s2cNever{}}); r.status != http.StatusOK {
		t.Errorf("约 1.2 MB 的 push = %d，期望 200（本接口放宽到 20 MB），体: %s", r.status, r.body)
	}

	// 20 MB + 1 字节 → 413 TOO_LARGE。
	const limit = 20 * 1024 * 1024
	prefix := `{"x":"`
	suffix := `"}`
	body := []byte(prefix + strings.Repeat("a", limit+1-len(prefix)-len(suffix)) + suffix)
	if len(body) != limit+1 {
		t.Fatalf("构造请求体长度 = %d，期望 %d", len(body), limit+1)
	}
	r := srv.callRaw(t, http.MethodPost, "/api/v1/sync/push", body, sess.headers())
	if r.status != http.StatusRequestEntityTooLarge {
		t.Fatalf("20 MB+1 的 push = %d，期望 413，体: %s", r.status, r.body)
	}
	if code := s2bErrorCode(t, r); code != "TOO_LARGE" {
		t.Errorf("413 code = %s，期望 TOO_LARGE", code)
	}
}
