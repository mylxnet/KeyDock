package auth

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"keydock/internal/store"
)

type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

// seqReader 按块生成递增序号，保证令牌唯一且可复现。
type seqReader struct {
	mu  sync.Mutex
	ctr uint64
}

func (r *seqReader) Read(p []byte) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range p {
		if i%8 == 0 {
			r.ctr++
		}
		p[i] = byte(r.ctr >> (8 * uint(i%8)))
	}
	return len(p), nil
}

func newTestService(t *testing.T, cfg Config) (*Service, *store.Store, *fakeClock, []byte, []byte) {
	t.Helper()
	clock := &fakeClock{t: time.Date(2026, 12, 12, 12, 0, 0, 0, time.UTC)}
	path := filepath.Join(t.TempDir(), "keydock.db")
	st, err := store.OpenWith(path, store.Options{Now: clock.Now})
	if err != nil {
		t.Fatalf("打开测试库失败: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	serverSalt := []byte("0123456789abcdef")
	authKey := bytes.Repeat([]byte{0xA1}, 32)
	rkAuth := bytes.Repeat([]byte{0xB2}, 32)
	if err := st.PutVault(&store.Vault{
		KdfSalt:      bytes.Repeat([]byte{7}, 16),
		KdfIter:      100000,
		ServerSalt:   serverSalt,
		AuthHash:     HashCredential(serverSalt, authKey),
		WrappedVK:    `{"v":1,"iv":"AAAAAAAAAAAAAAAA","ct":"AAAA"}`,
		RkSalt:       bytes.Repeat([]byte{8}, 16),
		RkAuthHash:   HashCredential(serverSalt, rkAuth),
		WrappedVKRk:  `{"v":1,"iv":"AAAAAAAAAAAAAAAA","ct":"AAAA"}`,
		VaultVersion: 1,
		CreatedAt:    clock.Now().UnixMilli(),
	}); err != nil {
		t.Fatalf("写入 vault 失败: %v", err)
	}

	cfg.Now = clock.Now
	if cfg.Rand == nil {
		cfg.Rand = &seqReader{}
	}
	return New(st, cfg), st, clock, authKey, rkAuth
}

func TestTokenLifecycle(t *testing.T) {
	s, st, clock, _, _ := newTestService(t, Config{TokenTTL: 2 * time.Hour})

	const dev = "device_0123456789abcdef"
	if err := st.TouchDevice(store.Device{ID: dev, Name: "测试机", Kind: "Chrome"}, clock.Now().UnixMilli()); err != nil {
		t.Fatalf("写入设备失败: %v", err)
	}

	token, expiresAt, err := s.Issue(dev)
	if err != nil {
		t.Fatalf("Issue 失败: %v", err)
	}
	if len(token) != 43 {
		t.Fatalf("令牌长度 = %d, want 43（32 字节 Base64URL 无填充）", len(token))
	}
	if want := clock.Now().Add(2 * time.Hour).UnixMilli(); expiresAt != want {
		t.Fatalf("expiresAt = %d, want %d", expiresAt, want)
	}

	got, err := s.Verify(token, "10.0.0.9")
	if err != nil || got != dev {
		t.Fatalf("Verify = %q, %v", got, err)
	}
	d, err := st.GetDevice(dev)
	if err != nil {
		t.Fatalf("读取设备失败: %v", err)
	}
	if d.LastIP != "10.0.0.9" || d.LastAt != clock.Now().UnixMilli() {
		t.Fatalf("Verify 未更新设备活跃信息: %+v", d)
	}

	// 令牌原文不入库，只存 SHA-256。
	sess, err := st.GetSession(hashToken(token))
	if err != nil {
		t.Fatalf("读取会话失败: %v", err)
	}
	if bytes.Equal(sess.TokenHash, []byte(token)) {
		t.Fatal("会话表中不应存令牌原文")
	}
	wantHash := sha256.Sum256([]byte(token))
	if !bytes.Equal(sess.TokenHash, wantHash[:]) {
		t.Fatal("会话表应存令牌的 SHA-256")
	}

	newToken, _, err := s.Refresh(token)
	if err != nil {
		t.Fatalf("Refresh 失败: %v", err)
	}
	if newToken == token {
		t.Fatal("续签后令牌应变化")
	}
	if _, err := s.Verify(token, "10.0.0.9"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("旧令牌应失效，实际: %v", err)
	}
	if _, err := s.Verify(newToken, "10.0.0.9"); err != nil {
		t.Fatalf("新令牌应有效: %v", err)
	}

	if err := s.Revoke(newToken); err != nil {
		t.Fatalf("Revoke 失败: %v", err)
	}
	if _, err := s.Verify(newToken, "10.0.0.9"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("吊销后应失效，实际: %v", err)
	}
}

func TestTokenExpires(t *testing.T) {
	s, st, clock, _, _ := newTestService(t, Config{TokenTTL: time.Hour})
	const dev = "device_0123456789abcdef"
	if err := st.TouchDevice(store.Device{ID: dev}, clock.Now().UnixMilli()); err != nil {
		t.Fatal(err)
	}
	token, _, err := s.Issue(dev)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Verify(token, "127.0.0.1"); err != nil {
		t.Fatalf("未过期应有效: %v", err)
	}
	clock.Advance(time.Hour + time.Millisecond)
	if _, err := s.Verify(token, "127.0.0.1"); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("过期令牌应返回 ErrUnauthorized，实际: %v", err)
	}
	if _, _, err := s.Refresh(token); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("过期令牌续签应返回 ErrUnauthorized，实际: %v", err)
	}
}

func TestLoginLockAndReset(t *testing.T) {
	s, _, clock, authKey, _ := newTestService(t, Config{})
	const ip = "192.168.1.10"
	bad := bytes.Repeat([]byte{0xFF}, 32)

	for i := 1; i <= 5; i++ {
		if err := s.CheckLogin(ip, bad); !errors.Is(err, ErrAuthFailed) {
			t.Fatalf("第 %d 次错误密码应 ErrAuthFailed，实际: %v", i, err)
		}
	}
	err := s.CheckLogin(ip, authKey)
	var le *LockedError
	if !errors.As(err, &le) {
		t.Fatalf("第 6 次应返回 *LockedError，实际: %v", err)
	}
	if le.RetryAfter <= 0 || le.RetryAfter > 15*time.Minute {
		t.Fatalf("RetryAfter = %s", le.RetryAfter)
	}
	if !errors.Is(err, ErrLocked) {
		t.Fatalf("errors.Is(err, ErrLocked) 应为真: %v", err)
	}

	clock.Advance(15 * time.Minute)
	if err := s.CheckLogin(ip, authKey); err != nil {
		t.Fatalf("锁定到期后正确凭证应通过，实际: %v", err)
	}

	// 成功一次后连续失败计数清零：再错 4 次仍不锁定。
	for i := 0; i < 4; i++ {
		if err := s.CheckLogin(ip, bad); !errors.Is(err, ErrAuthFailed) {
			t.Fatalf("重置后再错第 %d 次应 ErrAuthFailed，实际: %v", i+1, err)
		}
	}
	if err := s.CheckLogin(ip, authKey); err != nil {
		t.Fatalf("成功应清零失败计数: %v", err)
	}
}

func TestLoginSuccessResetsFailureCount(t *testing.T) {
	s, _, _, authKey, _ := newTestService(t, Config{})
	const ip = "192.168.1.11"
	bad := bytes.Repeat([]byte{0xFF}, 32)
	for i := 0; i < 4; i++ {
		if err := s.CheckLogin(ip, bad); !errors.Is(err, ErrAuthFailed) {
			t.Fatalf("第 %d 次应 ErrAuthFailed: %v", i+1, err)
		}
	}
	if err := s.CheckLogin(ip, authKey); err != nil {
		t.Fatalf("第 5 次正确凭证应成功: %v", err)
	}
	if err := s.CheckLogin(ip, bad); !errors.Is(err, ErrAuthFailed) {
		t.Fatalf("成功清零后再次失败应仍是 ErrAuthFailed（未累计到 5）: %v", err)
	}
}

func TestGlobalRateLimit(t *testing.T) {
	s, _, _, authKey, _ := newTestService(t, Config{GlobalPerMin: 2})
	const ip = "192.168.1.12"
	if err := s.CheckLogin(ip, authKey); err != nil {
		t.Fatalf("第 1 次应通过: %v", err)
	}
	if err := s.CheckLogin(ip, authKey); err != nil {
		t.Fatalf("第 2 次应通过: %v", err)
	}
	if err := s.CheckLogin(ip, authKey); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("第 3 次应 ErrRateLimited，实际: %v", err)
	}
}

func TestRecoverySharesLimit(t *testing.T) {
	s, _, clock, _, rkAuth := newTestService(t, Config{})
	const ip = "192.168.1.13"
	bad := bytes.Repeat([]byte{0xFF}, 32)
	for i := 0; i < 5; i++ {
		if err := s.CheckRecovery(ip, bad); !errors.Is(err, ErrAuthFailed) {
			t.Fatalf("第 %d 次应 ErrAuthFailed: %v", i+1, err)
		}
	}
	if err := s.CheckRecovery(ip, rkAuth); !errors.Is(err, ErrLocked) {
		t.Fatalf("恢复密钥共用锁定计数，第 6 次应 ErrLocked，实际: %v", err)
	}
	// 登录同样被锁。
	if err := s.CheckLogin(ip, rkAuth); !errors.Is(err, ErrLocked) {
		t.Fatalf("登录与恢复共用锁定，应 ErrLocked，实际: %v", err)
	}
	clock.Advance(15 * time.Minute)
	if err := s.CheckRecovery(ip, rkAuth); err != nil {
		t.Fatalf("解锁后正确恢复密钥应通过: %v", err)
	}
}

func TestNotInited(t *testing.T) {
	clock := &fakeClock{t: time.Now()}
	path := filepath.Join(t.TempDir(), "empty.db")
	st, err := store.OpenWith(path, store.Options{Now: clock.Now})
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	s := New(st, Config{Now: clock.Now, Rand: &seqReader{}})
	if err := s.CheckLogin("1.1.1.1", bytes.Repeat([]byte{1}, 32)); !errors.Is(err, ErrNotInited) {
		t.Fatalf("未初始化应 ErrNotInited，实际: %v", err)
	}
	if err := s.CheckRecovery("1.1.1.1", bytes.Repeat([]byte{1}, 32)); !errors.Is(err, ErrNotInited) {
		t.Fatalf("未初始化应 ErrNotInited，实际: %v", err)
	}
}

func TestIssueTokensUnique(t *testing.T) {
	s, st, clock, _, _ := newTestService(t, Config{})
	const dev = "device_0123456789abcdef"
	if err := st.TouchDevice(store.Device{ID: dev}, clock.Now().UnixMilli()); err != nil {
		t.Fatal(err)
	}
	seen := make(map[string]bool)
	for i := 0; i < 20; i++ {
		tok, _, err := s.Issue(dev)
		if err != nil {
			t.Fatal(err)
		}
		if seen[tok] {
			t.Fatal("令牌重复")
		}
		seen[tok] = true
		if _, err := base64.RawURLEncoding.DecodeString(tok); err != nil {
			t.Fatalf("令牌不是合法 Base64URL: %v", err)
		}
	}
}

func TestRandomSourceFailure(t *testing.T) {
	s, _, _, _, _ := newTestService(t, Config{Rand: errorReader{}})
	if _, _, err := s.Issue("device_0123456789abcdef"); err == nil {
		t.Fatal("随机源失败应返回错误")
	}
}

type errorReader struct{}

func (errorReader) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }
