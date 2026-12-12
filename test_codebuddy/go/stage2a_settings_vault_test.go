package blackbox

// 阶段 2a 补充黑盒测试（接口第 1 节 settings / vault / 常量、写入语义与参数校验）。
// 第 1 次运行遗漏了这些接口点，本次补齐；仍只依据 stage2a_interfaces.md 与 PROJECT.md 第 4 节。

import (
	"bytes"
	"database/sql"
	"errors"
	"path/filepath"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"keydock/internal/store"
)

// 接口第 1 节的三个常量必须取约定值。
func TestS2aConstants(t *testing.T) {
	if store.HistoryKeep != 10 {
		t.Errorf("HistoryKeep=%d，期望 10", store.HistoryKeep)
	}
	if store.UnlockKeep != 100 {
		t.Errorf("UnlockKeep=%d，期望 100", store.UnlockKeep)
	}
	if store.DeletedKeepDays != 90 {
		t.Errorf("DeletedKeepDays=%d，期望 90", store.DeletedKeepDays)
	}
}

// settings：单个读写、批量写入（单事务）、键不存在时 ok=false 且无错误、覆盖写。
func TestS2aT02Settings(t *testing.T) {
	s := openTestStore(t, store.Options{})

	// 不存在的键：ok=false，err 为 nil。
	if v, ok, err := s.GetSetting("absent"); err != nil || ok || v != "" {
		t.Fatalf("GetSetting(不存在) = (%q,%v,%v)，期望 (\"\",false,nil)", v, ok, err)
	}

	if err := s.SetSetting("k1", "v1"); err != nil {
		t.Fatalf("SetSetting 失败: %v", err)
	}
	if v, ok, err := s.GetSetting("k1"); err != nil || !ok || v != "v1" {
		t.Fatalf("GetSetting(k1) = (%q,%v,%v)，期望 (\"v1\",true,nil)", v, ok, err)
	}

	// 覆盖写。
	if err := s.SetSetting("k1", "v1b"); err != nil {
		t.Fatalf("SetSetting 覆盖失败: %v", err)
	}
	if v, _, _ := s.GetSetting("k1"); v != "v1b" {
		t.Errorf("覆盖后 k1=%q，期望 v1b", v)
	}

	// 批量写入（单事务）。
	if err := s.SetSettings(map[string]string{"a": "1", "b": "2", "c": "3"}); err != nil {
		t.Fatalf("SetSettings 失败: %v", err)
	}
	for k, want := range map[string]string{"a": "1", "b": "2", "c": "3"} {
		v, ok, err := s.GetSetting(k)
		if err != nil || !ok || v != want {
			t.Errorf("批量写入后 GetSetting(%q) = (%q,%v,%v)，期望 (%q,true,nil)", k, v, ok, err, want)
		}
	}
	// 批量写入应覆盖已有键。
	if err := s.SetSettings(map[string]string{"k1": "batch"}); err != nil {
		t.Fatalf("SetSettings 覆盖失败: %v", err)
	}
	if v, _, _ := s.GetSetting("k1"); v != "batch" {
		t.Errorf("批量覆盖后 k1=%q，期望 batch", v)
	}
}

// vault：不存在返回 ErrNotFound；PutVault 插入与整行替换；始终只有一行。
func TestS2aT02Vault(t *testing.T) {
	dir := testTempDir(t)
	path := filepath.Join(dir, "vault.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatalf("Open 失败: %v", err)
	}
	defer func() { _ = s.Close() }()

	if v, err := s.GetVault(); !errors.Is(err, store.ErrNotFound) || v != nil {
		t.Fatalf("空库 GetVault = (%v,%v)，期望 (nil,ErrNotFound)", v, err)
	}

	first := &store.Vault{
		KdfSalt:      []byte("salt-1"),
		KdfIter:      600000,
		ServerSalt:   []byte("srv-salt-1"),
		AuthHash:     []byte("auth-hash-1"),
		WrappedVK:    "wrapped-vk-1",
		RkSalt:       []byte("rk-salt-1"),
		RkAuthHash:   []byte("rk-auth-1"),
		WrappedVKRk:  "wrapped-vk-rk-1",
		VaultVersion: 1,
		CreatedAt:    time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC).UnixMilli(),
	}
	if err := s.PutVault(first); err != nil {
		t.Fatalf("PutVault 首次失败: %v", err)
	}
	got, err := s.GetVault()
	if err != nil {
		t.Fatalf("GetVault 失败: %v", err)
	}
	if !bytes.Equal(got.KdfSalt, first.KdfSalt) || !bytes.Equal(got.ServerSalt, first.ServerSalt) ||
		!bytes.Equal(got.AuthHash, first.AuthHash) || !bytes.Equal(got.RkSalt, first.RkSalt) ||
		!bytes.Equal(got.RkAuthHash, first.RkAuthHash) {
		t.Errorf("GetVault 二进制字段回读不一致: %+v", got)
	}
	if got.KdfIter != first.KdfIter || got.WrappedVK != first.WrappedVK ||
		got.WrappedVKRk != first.WrappedVKRk || got.VaultVersion != first.VaultVersion ||
		got.CreatedAt != first.CreatedAt {
		t.Errorf("GetVault 标量字段回读不一致: %+v", got)
	}

	// 整行替换。
	second := &store.Vault{
		KdfSalt:      []byte("salt-2"),
		KdfIter:      700000,
		ServerSalt:   []byte("srv-salt-2"),
		AuthHash:     []byte("auth-hash-2"),
		WrappedVK:    "wrapped-vk-2",
		RkSalt:       []byte("rk-salt-2"),
		RkAuthHash:   []byte("rk-auth-2"),
		WrappedVKRk:  "wrapped-vk-rk-2",
		VaultVersion: 2,
		CreatedAt:    first.CreatedAt + 1000,
	}
	if err := s.PutVault(second); err != nil {
		t.Fatalf("PutVault 替换失败: %v", err)
	}
	got, err = s.GetVault()
	if err != nil {
		t.Fatalf("替换后 GetVault 失败: %v", err)
	}
	if got.KdfIter != 700000 || got.WrappedVK != "wrapped-vk-2" || got.VaultVersion != 2 ||
		got.CreatedAt != second.CreatedAt || !bytes.Equal(got.KdfSalt, []byte("salt-2")) {
		t.Errorf("整行替换未生效: %+v", got)
	}

	// vault 是单行表：两次 PutVault 后仍只有一行。
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库文件失败: %v", err)
	}
	defer func() { _ = db.Close() }()
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM vault`).Scan(&n); err != nil {
		t.Fatalf("统计 vault 行数失败: %v", err)
	}
	if n != 1 {
		t.Errorf("vault 行数=%d，期望 1", n)
	}
}

// PutItemWithHistory 必须忽略调用方传入的 ServerAt，并返回实际分配的 server_at；
// Reason 为空或非法取值时返回 ErrInvalid。
func TestS2aT03ServerAtAndReason(t *testing.T) {
	base := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	clock := &fakeClock{t: base}
	s := openTestStore(t, store.Options{Now: clock.Now})

	sat, err := s.PutItemWithHistory(store.Item{
		ID: "i1", Cipher: "c1", Rev: 1,
		UpdatedAt: base.UnixMilli(), ServerAt: 1, // 传 1 应被忽略
	}, nil, "edit")
	if err != nil {
		t.Fatalf("PutItemWithHistory 失败: %v", err)
	}
	if sat != base.UnixMilli() {
		t.Errorf("返回 server_at=%d，期望注入时钟值 %d", sat, base.UnixMilli())
	}
	it, err := s.GetItem("i1")
	if err != nil {
		t.Fatalf("GetItem 失败: %v", err)
	}
	if it.ServerAt != sat {
		t.Errorf("库中 server_at=%d，期望返回的 %d（调用方传入值被忽略）", it.ServerAt, sat)
	}

	// 有旧版本时，reason 为空或非法 → ErrInvalid。
	old := *it
	next := store.Item{ID: "i1", Cipher: "c2", Rev: 2, UpdatedAt: base.UnixMilli() + 1}
	if _, err := s.PutItemWithHistory(next, &old, ""); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("PutItemWithHistory(空 reason) err=%v，期望 ErrInvalid", err)
	}
	if _, err := s.PutItemWithHistory(next, &old, "bogus"); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("PutItemWithHistory(非法 reason) err=%v，期望 ErrInvalid", err)
	}

	// 合法 reason 全部可用。
	for _, reason := range []string{"edit", "conflict", "import", "restore", "delete"} {
		cur, err := s.GetItem("i1")
		if err != nil {
			t.Fatalf("GetItem 失败: %v", err)
		}
		up := store.Item{ID: "i1", Cipher: "c-" + reason, Rev: cur.Rev + 1, UpdatedAt: base.UnixMilli() + 2}
		if _, err := s.PutItemWithHistory(up, cur, reason); err != nil {
			t.Errorf("PutItemWithHistory(reason=%q) 失败: %v", reason, err)
		}
	}
}

// 空 ID 必须统一返回 ErrInvalid（接口第 1 节末尾约束）。
func TestS2aT04EmptyIDs(t *testing.T) {
	s := openTestStore(t, store.Options{})

	if err := s.TouchDevice(store.Device{ID: "", Name: "x", Kind: "pc"}, 1); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("TouchDevice(空 id) err=%v，期望 ErrInvalid", err)
	}
	if _, err := s.GetDevice(""); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("GetDevice(空 id) err=%v，期望 ErrInvalid", err)
	}
	if err := s.RenameDevice("", "x"); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("RenameDevice(空 id) err=%v，期望 ErrInvalid", err)
	}
	if err := s.DeleteDevice(""); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("DeleteDevice(空 id) err=%v，期望 ErrInvalid", err)
	}
	if _, err := s.ListUnlocks(""); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("ListUnlocks(空 device_id) err=%v，期望 ErrInvalid", err)
	}
	if _, err := s.DeleteSessionsOfDevice(""); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("DeleteSessionsOfDevice(空 device_id) err=%v，期望 ErrInvalid", err)
	}
}
