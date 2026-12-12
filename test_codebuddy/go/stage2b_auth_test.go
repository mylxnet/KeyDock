package blackbox

// 阶段 2b auth 服务黑盒测试（S2b-T03 时钟与限流、S2b-T04 令牌生命周期）。
// 只依据 doc/tasks/stage2b_interfaces.md 第 1 节，不查看 app/ 下实现。

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"testing"
	"time"

	"keydock/internal/auth"
	"keydock/internal/store"
)

// s2bAuthEnv 装配一个带注入时钟的 auth.Service，并预置 vault 行。
// auth_hash 按接口 SHA256(server_salt ‖ authKey) 计算。
type s2bAuthEnv struct {
	svc     *auth.Service
	st      *store.Store
	clock   *fakeClock
	authKey []byte
}

func s2bNewAuthEnv(t *testing.T) *s2bAuthEnv {
	t.Helper()
	clock := &fakeClock{t: time.Date(2026, 12, 12, 9, 0, 0, 0, time.UTC)}
	st := openTestStore(t, store.Options{Now: clock.Now})

	authKey := bytes.Repeat([]byte{0x11}, 32)
	serverSalt := bytes.Repeat([]byte{0x33}, 16)
	h := sha256.Sum256(append(append([]byte{}, serverSalt...), authKey...))
	rkAuth := bytes.Repeat([]byte{0x22}, 32)
	rh := sha256.Sum256(append(append([]byte{}, serverSalt...), rkAuth...))
	if err := st.PutVault(&store.Vault{
		KdfSalt:      bytes.Repeat([]byte{0x44}, 16),
		KdfIter:      100000,
		ServerSalt:   serverSalt,
		AuthHash:     h[:],
		WrappedVK:    `{"v":1,"iv":"AAAAAAAAAAAAAAAA","ct":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}`,
		RkSalt:       bytes.Repeat([]byte{0x55}, 16),
		RkAuthHash:   rh[:],
		WrappedVKRk:  `{"v":1,"iv":"AAAAAAAAAAAAAAAA","ct":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}`,
		VaultVersion: 1,
		CreatedAt:    clock.t.UnixMilli(),
	}); err != nil {
		t.Fatalf("预置 vault 失败: %v", err)
	}

	svc := auth.New(st, auth.Config{
		Now:          clock.Now,
		TokenTTL:     168 * time.Hour,
		FailLimit:    5,
		LockFor:      15 * time.Minute,
		GlobalPerMin: 20,
	})
	return &s2bAuthEnv{svc: svc, st: st, clock: clock, authKey: authKey}
}

// S2b-T03 同 IP 连续失败后锁定、正确凭证也拒绝、注入时钟 15 分钟后恢复、成功后计数清零。
func TestS2bT03AuthLockResetAndClock(t *testing.T) {
	env := s2bNewAuthEnv(t)
	ip := "203.0.113.9"
	wrong := bytes.Repeat([]byte{0x99}, 32)

	if err := env.svc.CheckLogin(ip, env.authKey); err != nil {
		t.Fatalf("正确凭证首次 CheckLogin = %v，期望 nil", err)
	}

	// 前 4 次失败必须是 ErrAuthFailed；第 5 次可能已触发锁定，不作强断言。
	for i := 0; i < 4; i++ {
		if err := env.svc.CheckLogin(ip, wrong); !errors.Is(err, auth.ErrAuthFailed) {
			t.Fatalf("第 %d 次错误凭证 = %v，期望 ErrAuthFailed", i+1, err)
		}
	}
	_ = env.svc.CheckLogin(ip, wrong)

	// 锁定判断在密码比较之前：第 6 次即使凭证正确也必须 LOCKED。
	err := env.svc.CheckLogin(ip, env.authKey)
	if !errors.Is(err, auth.ErrLocked) {
		t.Fatalf("锁定后正确凭证 = %v，期望 ErrLocked", err)
	}
	var le *auth.LockedError
	if !errors.As(err, &le) {
		t.Fatalf("ErrLocked 应可 errors.As 为 *LockedError，实际: %v", err)
	}
	if le.RetryAfter <= 14*time.Minute || le.RetryAfter > 15*time.Minute+time.Second {
		t.Errorf("RetryAfter = %v，期望约 15m", le.RetryAfter)
	}

	// 注入时钟前进 15 分钟 + 1 秒后自动解锁。
	env.clock.Set(env.clock.t.Add(15*time.Minute + time.Second))
	if err := env.svc.CheckLogin(ip, env.authKey); err != nil {
		t.Fatalf("锁定到期后正确凭证 = %v，期望 nil", err)
	}

	// 成功后计数清零：再错 4 次后正确仍能通过。
	for i := 0; i < 4; i++ {
		if err := env.svc.CheckLogin(ip, wrong); !errors.Is(err, auth.ErrAuthFailed) {
			t.Fatalf("清零后第 %d 次错误凭证 = %v，期望 ErrAuthFailed", i+1, err)
		}
	}
	if err := env.svc.CheckLogin(ip, env.authKey); err != nil {
		t.Fatalf("成功后计数未清零：4 次失败后正确凭证 = %v，期望 nil", err)
	}

	// 再次连续失败仍可锁定。
	for i := 0; i < 5; i++ {
		_ = env.svc.CheckLogin(ip, wrong)
	}
	if err := env.svc.CheckLogin(ip, env.authKey); !errors.Is(err, auth.ErrLocked) {
		t.Errorf("第二次连续失败后 = %v，期望再次 ErrLocked", err)
	}
}

// S2b-T03 全局限流：同一分钟第 21 次登录尝试返回 ErrRateLimited（成功与失败都计数）。
func TestS2bT03AuthGlobalRateLimit(t *testing.T) {
	env := s2bNewAuthEnv(t)
	wrong := bytes.Repeat([]byte{0x99}, 32)

	// 20 个不同 IP 各失败一次：不会触发单 IP 锁定，只累计全局计数。
	for i := 0; i < 20; i++ {
		ip := fmt.Sprintf("198.51.100.%d", i+1)
		if err := env.svc.CheckLogin(ip, wrong); !errors.Is(err, auth.ErrAuthFailed) {
			t.Fatalf("第 %d 个 IP 首次失败 = %v，期望 ErrAuthFailed", i+1, err)
		}
	}

	if err := env.svc.CheckLogin("192.0.2.200", wrong); !errors.Is(err, auth.ErrRateLimited) {
		t.Fatalf("第 21 次登录尝试 = %v，期望 ErrRateLimited", err)
	}
	// 全局超限时，正确凭证同样被拒。
	if err := env.svc.CheckLogin("192.0.2.201", env.authKey); !errors.Is(err, auth.ErrRateLimited) {
		t.Errorf("全局超限后正确凭证 = %v，期望 ErrRateLimited", err)
	}
}

// s2bTokenEnv 装配令牌测试所需的最小环境：预置一台设备（令牌必须属于已有设备）。
func s2bTokenEnv(t *testing.T) (*auth.Service, *store.Store, *fakeClock) {
	t.Helper()
	const dev = "dev-token-0000000000001"
	clock := &fakeClock{t: time.Date(2026, 12, 12, 9, 0, 0, 0, time.UTC)}
	st := openTestStore(t, store.Options{Now: clock.Now})
	if err := st.TouchDevice(store.Device{ID: dev, Name: "令牌设备", Kind: "Other"}, clock.t.UnixMilli()); err != nil {
		t.Fatalf("预置设备失败: %v", err)
	}
	svc := auth.New(st, auth.Config{Now: clock.Now, TokenTTL: 168 * time.Hour})
	return svc, st, clock
}

// S2b-T04 令牌签发、校验、过期、续签作废旧令牌、吊销、无效令牌统一 ErrUnauthorized。
func TestS2bT04AuthTokenLifecycle(t *testing.T) {
	const dev = "dev-token-0000000000001"

	t.Run("签发与校验", func(t *testing.T) {
		svc, st, clock := s2bTokenEnv(t)
		if err := st.TouchDevice(store.Device{ID: dev, Name: "令牌设备", Kind: "Other"}, clock.t.UnixMilli()); err != nil {
			t.Fatalf("预置设备失败: %v", err)
		}
		tok, exp, err := svc.Issue(dev)
		if err != nil {
			t.Fatalf("Issue 失败: %v", err)
		}
		if len(tok) != 43 {
			t.Errorf("令牌长度 = %d，期望 32 字节 Base64URL 无填充的 43 字符", len(tok))
		}
		if raw, err := base64.RawURLEncoding.DecodeString(tok); err != nil || len(raw) != 32 {
			t.Errorf("令牌不是 32 字节 Base64URL 无填充: err=%v len=%d", err, len(raw))
		}
		if want := clock.t.Add(168 * time.Hour).UnixMilli(); exp != want {
			t.Errorf("expiresAt = %d，期望 %d", exp, want)
		}

		// 库中应存 SHA-256，而不是令牌原文。
		sum := sha256.Sum256([]byte(tok))
		sess, err := st.GetSession(sum[:])
		if err != nil {
			t.Fatalf("按 SHA-256 查会话失败: %v", err)
		}
		if sess.DeviceID != dev {
			t.Errorf("会话 device_id = %q，期望 %q", sess.DeviceID, dev)
		}
		if _, err := st.GetSession([]byte(tok)); !errors.Is(err, store.ErrNotFound) {
			t.Errorf("令牌原文不应直接作为会话键，实际查询 err=%v", err)
		}

		got, err := svc.Verify(tok, "192.0.2.10")
		if err != nil {
			t.Fatalf("Verify 有效令牌失败: %v", err)
		}
		if got != dev {
			t.Errorf("Verify 返回设备 %q，期望 %q", got, dev)
		}
		d, err := st.GetDevice(dev)
		if err != nil {
			t.Fatalf("Verify 后读设备失败: %v", err)
		}
		if d.LastAt != clock.t.UnixMilli() {
			t.Errorf("Verify 后设备 LastAt = %d，期望 %d", d.LastAt, clock.t.UnixMilli())
		}
	})

	t.Run("过期", func(t *testing.T) {
		svc, _, clock := s2bTokenEnv(t)
		tok, _, err := svc.Issue(dev)
		if err != nil {
			t.Fatalf("Issue 失败: %v", err)
		}
		clock.Set(clock.t.Add(168*time.Hour + time.Millisecond))
		if _, err := svc.Verify(tok, "192.0.2.10"); !errors.Is(err, auth.ErrUnauthorized) {
			t.Errorf("过期令牌 Verify = %v，期望 ErrUnauthorized", err)
		}
	})

	t.Run("续签", func(t *testing.T) {
		svc, _, clock := s2bTokenEnv(t)
		old, _, err := svc.Issue(dev)
		if err != nil {
			t.Fatalf("Issue 失败: %v", err)
		}
		clock.Set(clock.t.Add(time.Hour))
		fresh, exp, err := svc.Refresh(old)
		if err != nil {
			t.Fatalf("Refresh 失败: %v", err)
		}
		if fresh == old {
			t.Errorf("Refresh 返回了相同令牌")
		}
		if want := clock.t.Add(168 * time.Hour).UnixMilli(); exp != want {
			t.Errorf("续签 expiresAt = %d，期望 %d", exp, want)
		}
		if _, err := svc.Verify(old, "192.0.2.10"); !errors.Is(err, auth.ErrUnauthorized) {
			t.Errorf("续签后旧令牌 Verify = %v，期望 ErrUnauthorized", err)
		}
		if _, err := svc.Verify(fresh, "192.0.2.10"); err != nil {
			t.Errorf("续签后新令牌 Verify = %v，期望 nil", err)
		}
	})

	t.Run("吊销", func(t *testing.T) {
		svc, _, _ := s2bTokenEnv(t)
		tok, _, err := svc.Issue(dev)
		if err != nil {
			t.Fatalf("Issue 失败: %v", err)
		}
		if err := svc.Revoke(tok); err != nil {
			t.Fatalf("Revoke 失败: %v", err)
		}
		if _, err := svc.Verify(tok, "192.0.2.10"); !errors.Is(err, auth.ErrUnauthorized) {
			t.Errorf("吊销后 Verify = %v，期望 ErrUnauthorized", err)
		}
	})

	t.Run("无效与不存在一致", func(t *testing.T) {
		svc, _, _ := s2bTokenEnv(t)
		for _, tok := range []string{"", "not-a-token", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"} {
			if _, err := svc.Verify(tok, "192.0.2.10"); !errors.Is(err, auth.ErrUnauthorized) {
				t.Errorf("Verify(%q) = %v，期望 ErrUnauthorized", tok, err)
			}
		}
	})
}
