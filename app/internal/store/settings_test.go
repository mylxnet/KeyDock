package store

import (
	"bytes"
	"errors"
	"path/filepath"
	"testing"
	"time"
)

func TestSettings(t *testing.T) {
	s := openTestStore(t, nil)

	if _, ok, err := s.GetSetting("missing"); err != nil || ok {
		t.Fatalf("缺失配置应返回 ok=false, err=nil，实际 ok=%v err=%v", ok, err)
	}
	if err := s.SetSetting("a", "1"); err != nil {
		t.Fatalf("SetSetting 失败: %v", err)
	}
	if v, ok, err := s.GetSetting("a"); err != nil || !ok || v != "1" {
		t.Fatalf("GetSetting = %q,%v,%v，want 1,true,nil", v, ok, err)
	}
	if err := s.SetSettings(map[string]string{"b": "2", "c": "3"}); err != nil {
		t.Fatalf("SetSettings 失败: %v", err)
	}
	for k, want := range map[string]string{"b": "2", "c": "3"} {
		if v, ok, err := s.GetSetting(k); err != nil || !ok || v != want {
			t.Fatalf("GetSetting(%q) = %q,%v,%v", k, v, ok, err)
		}
	}

	// 含非法键时整个事务回滚，已处理的合法键也不应落库。
	if err := s.SetSettings(map[string]string{"d": "4", "": "x"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空键应返回 ErrInvalid，实际 %v", err)
	}
	if _, ok, err := s.GetSetting("d"); err != nil || ok {
		t.Fatalf("事务回滚后 d 不应存在，ok=%v err=%v", ok, err)
	}
	if err := s.SetSetting("", "x"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空键 SetSetting 应返回 ErrInvalid，实际 %v", err)
	}
	if _, _, err := s.GetSetting(""); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空键 GetSetting 应返回 ErrInvalid，实际 %v", err)
	}
}

func TestVault(t *testing.T) {
	s := openTestStore(t, nil)

	if v, err := s.GetVault(); v != nil || !errors.Is(err, ErrNotFound) {
		t.Fatalf("空库 GetVault 应返回 (nil, ErrNotFound)，实际 (%v, %v)", v, err)
	}

	in := &Vault{
		KdfSalt:      []byte{1, 2, 3},
		KdfIter:      600000,
		ServerSalt:   []byte{4, 5},
		AuthHash:     []byte{6, 7, 8},
		WrappedVK:    `{"v":1}`,
		RkSalt:       []byte{9},
		RkAuthHash:   []byte{10},
		WrappedVKRk:  `{"v":2}`,
		VaultVersion: 1,
		CreatedAt:    1700000000000,
	}
	if err := s.PutVault(in); err != nil {
		t.Fatalf("PutVault 失败: %v", err)
	}
	got, err := s.GetVault()
	if err != nil {
		t.Fatalf("GetVault 失败: %v", err)
	}
	if !bytes.Equal(got.KdfSalt, in.KdfSalt) || got.KdfIter != in.KdfIter ||
		!bytes.Equal(got.ServerSalt, in.ServerSalt) || !bytes.Equal(got.AuthHash, in.AuthHash) ||
		got.WrappedVK != in.WrappedVK || !bytes.Equal(got.RkSalt, in.RkSalt) ||
		!bytes.Equal(got.RkAuthHash, in.RkAuthHash) || got.WrappedVKRk != in.WrappedVKRk ||
		got.VaultVersion != in.VaultVersion || got.CreatedAt != in.CreatedAt {
		t.Fatalf("Vault 往返不一致: %+v vs %+v", got, in)
	}

	// 整行替换。
	in.KdfIter = 100000
	in.WrappedVK = `{"v":2}`
	if err := s.PutVault(in); err != nil {
		t.Fatalf("第二次 PutVault 失败: %v", err)
	}
	got2, err := s.GetVault()
	if err != nil {
		t.Fatalf("第二次 GetVault 失败: %v", err)
	}
	if got2.KdfIter != 100000 || got2.WrappedVK != `{"v":2}` {
		t.Fatalf("整行替换未生效: %+v", got2)
	}

	if err := s.PutVault(nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("nil vault 应返回 ErrInvalid，实际 %v", err)
	}
}

func TestNextServerAtMonotonic(t *testing.T) {
	path := filepath.Join(t.TempDir(), "keydock.db")
	cur := time.UnixMilli(1000)
	clock := func() time.Time { return cur }
	s, err := OpenWith(path, Options{Now: clock})
	if err != nil {
		t.Fatalf("OpenWith 失败: %v", err)
	}

	first, err := s.NextServerAt()
	if err != nil {
		t.Fatalf("NextServerAt 失败: %v", err)
	}
	if first != 1000 {
		t.Fatalf("首次游标 = %d, want 1000", first)
	}
	// 同一毫秒连续调用严格递增。
	for i := 0; i < 1000; i++ {
		v, err := s.NextServerAt()
		if err != nil {
			t.Fatalf("第 %d 次 NextServerAt 失败: %v", i, err)
		}
		if v <= first {
			t.Fatalf("同毫秒游标未递增: %d <= %d", v, first)
		}
		first = v
	}
	// 时钟回拨仍递增。
	cur = time.UnixMilli(500)
	v, err := s.NextServerAt()
	if err != nil {
		t.Fatalf("回拨后 NextServerAt 失败: %v", err)
	}
	if v <= first {
		t.Fatalf("时钟回拨后游标未递增: %d <= %d", v, first)
	}
	first = v
	if err := s.Close(); err != nil {
		t.Fatalf("Close 失败: %v", err)
	}

	// 重新打开后仍从上次值继续递增。
	s2, err := OpenWith(path, Options{Now: clock})
	if err != nil {
		t.Fatalf("重新 OpenWith 失败: %v", err)
	}
	defer s2.Close()
	v2, err := s2.NextServerAt()
	if err != nil {
		t.Fatalf("重开后 NextServerAt 失败: %v", err)
	}
	if v2 <= first {
		t.Fatalf("重开后游标未递增: %d <= %d", v2, first)
	}
}

// openTestStore 在临时目录打开一个测试库；now 为 nil 时用真实时钟。
func openTestStore(t *testing.T, now func() time.Time) *Store {
	t.Helper()
	path := filepath.Join(t.TempDir(), "keydock.db")
	s, err := OpenWith(path, Options{Now: now})
	if err != nil {
		t.Fatalf("OpenWith 失败: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}
