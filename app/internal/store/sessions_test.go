package store

import (
	"bytes"
	"errors"
	"testing"
	"time"
)

func TestSessionLifecycle(t *testing.T) {
	now := time.Date(2026, 12, 12, 12, 0, 0, 0, time.Local)
	s := openTestStore(t, func() time.Time { return now })

	hash := []byte{1, 2, 3, 4}
	if _, err := s.GetSession(hash); !errors.Is(err, ErrNotFound) {
		t.Fatalf("不存在令牌应返回 ErrNotFound，实际 %v", err)
	}
	if err := s.PutSession(Session{TokenHash: hash, DeviceID: "d1", CreatedAt: 1, ExpiresAt: now.UnixMilli() + 1000}); err != nil {
		t.Fatalf("PutSession 失败: %v", err)
	}
	got, err := s.GetSession(hash)
	if err != nil {
		t.Fatalf("GetSession 失败: %v", err)
	}
	if got.DeviceID != "d1" || got.CreatedAt != 1 || !bytes.Equal(got.TokenHash, hash) {
		t.Fatalf("令牌往返不符: %+v", got)
	}

	// 同一 token_hash 覆盖写入。
	if err := s.PutSession(Session{TokenHash: hash, DeviceID: "d2", CreatedAt: 2, ExpiresAt: now.UnixMilli() + 2000}); err != nil {
		t.Fatalf("覆盖 PutSession 失败: %v", err)
	}
	got, err = s.GetSession(hash)
	if err != nil {
		t.Fatalf("覆盖后 GetSession 失败: %v", err)
	}
	if got.DeviceID != "d2" || got.CreatedAt != 2 {
		t.Fatalf("覆盖写入未生效: %+v", got)
	}

	if err := s.DeleteSession(hash); err != nil {
		t.Fatalf("DeleteSession 失败: %v", err)
	}
	if _, err := s.GetSession(hash); !errors.Is(err, ErrNotFound) {
		t.Fatalf("删除后应返回 ErrNotFound，实际 %v", err)
	}
	if err := s.DeleteSession(hash); err != nil {
		t.Fatalf("重复 DeleteSession 不应报错: %v", err)
	}

	// 参数校验。
	if err := s.PutSession(Session{DeviceID: "d1"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空 token hash 应返回 ErrInvalid，实际 %v", err)
	}
	if err := s.PutSession(Session{TokenHash: []byte{9}}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空 device id 应返回 ErrInvalid，实际 %v", err)
	}
	if _, err := s.GetSession(nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空 token hash GetSession 应返回 ErrInvalid，实际 %v", err)
	}
	if err := s.DeleteSession(nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空 token hash DeleteSession 应返回 ErrInvalid，实际 %v", err)
	}
}

func TestSessionExpired(t *testing.T) {
	now := time.Date(2026, 12, 12, 12, 0, 0, 0, time.Local)
	s := openTestStore(t, func() time.Time { return now })
	ms := now.UnixMilli()

	cases := map[string]int64{
		"already": ms - 1,
		"equal":   ms,
		"future":  ms + 1,
	}
	for name, exp := range cases {
		hash := []byte(name)
		if err := s.PutSession(Session{TokenHash: hash, DeviceID: "d1", CreatedAt: 1, ExpiresAt: exp}); err != nil {
			t.Fatalf("PutSession(%s) 失败: %v", name, err)
		}
		_, err := s.GetSession(hash)
		if name == "future" {
			if err != nil {
				t.Fatalf("未过期令牌应可读取: %v", err)
			}
			continue
		}
		if !errors.Is(err, ErrNotFound) {
			t.Fatalf("过期令牌 %s 应返回 ErrNotFound，实际 %v", name, err)
		}
	}
}

func TestSessionBulkDeleteAndPurge(t *testing.T) {
	now := time.Date(2026, 12, 12, 12, 0, 0, 0, time.Local)
	s := openTestStore(t, func() time.Time { return now })
	ms := now.UnixMilli()

	put := func(hash byte, device string, exp int64) {
		t.Helper()
		if err := s.PutSession(Session{TokenHash: []byte{hash}, DeviceID: device, CreatedAt: 1, ExpiresAt: exp}); err != nil {
			t.Fatalf("PutSession(%d) 失败: %v", hash, err)
		}
	}
	put(1, "d1", ms+1000)
	put(2, "d1", ms+1000)
	put(3, "d2", ms+1000)
	put(4, "d2", ms-1) // 已过期
	put(5, "d3", ms-5) // 已过期

	n, err := s.DeleteSessionsOfDevice("d1")
	if err != nil || n != 2 {
		t.Fatalf("DeleteSessionsOfDevice = %d, %v，want 2, nil", n, err)
	}
	if _, err := s.GetSession([]byte{1}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("d1 令牌应已删除，err=%v", err)
	}

	n, err = s.PurgeExpiredSessions()
	if err != nil || n != 2 {
		t.Fatalf("PurgeExpiredSessions = %d, %v，want 2, nil", n, err)
	}
	if _, err := s.GetSession([]byte{3}); err != nil {
		t.Fatalf("未过期令牌不应被清理: %v", err)
	}

	n, err = s.DeleteAllSessions()
	if err != nil || n != 1 {
		t.Fatalf("DeleteAllSessions = %d, %v，want 1, nil", n, err)
	}
	if n, err := s.DeleteAllSessions(); err != nil || n != 0 {
		t.Fatalf("再次 DeleteAllSessions = %d, %v，want 0, nil", n, err)
	}
	if _, err := s.DeleteSessionsOfDevice(""); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空设备 ID 应返回 ErrInvalid，实际 %v", err)
	}
}
