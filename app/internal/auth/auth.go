// Package auth 负责登录校验、令牌签发/续签/吊销，以及内存限流与锁定。
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"sync"
	"time"

	"keydock/internal/store"
)

// 认证层错误，均可用 errors.Is 判断。
var (
	// ErrUnauthorized 表示令牌无效、过期或对应设备不存在。
	ErrUnauthorized = errors.New("auth: unauthorized")
	// ErrAuthFailed 表示登录凭证（主密码 AuthKey 或恢复密钥）不匹配。
	ErrAuthFailed = errors.New("auth: auth failed")
	// ErrLocked 表示同一 IP 连续失败次数过多，处于锁定期。
	ErrLocked = errors.New("auth: locked")
	// ErrRateLimited 表示全局每分钟登录尝试超限。
	ErrRateLimited = errors.New("auth: rate limited")
	// ErrNotInited 表示尚未初始化。
	ErrNotInited = errors.New("auth: not initialized")
	// ErrAlreadyInited 表示已经初始化。
	ErrAlreadyInited = errors.New("auth: already initialized")
)

// LockedError 携带剩余锁定时间；errors.As 可取。
type LockedError struct {
	RetryAfter time.Duration
}

// Error 实现 error。
func (e *LockedError) Error() string {
	return fmt.Sprintf("auth: locked, retry after %s", e.RetryAfter)
}

// Unwrap 让 errors.Is(err, ErrLocked) 成立。
func (e *LockedError) Unwrap() error { return ErrLocked }

// 默认参数（PROJECT.md 第 7 节）。
const (
	defaultTokenTTL     = 168 * time.Hour
	defaultFailLimit    = 5
	defaultLockFor      = 15 * time.Minute
	defaultGlobalPerMin = 20
)

// Config 为认证服务配置；零值字段使用默认值。
type Config struct {
	Now          func() time.Time // 可注入时钟，默认 time.Now
	Rand         io.Reader        // 可注入随机源，默认 crypto/rand.Reader
	TokenTTL     time.Duration    // 默认 168h
	FailLimit    int              // 默认 5：同一 IP 连续失败次数
	LockFor      time.Duration    // 默认 15m
	GlobalPerMin int              // 默认 20：全局每分钟登录尝试（成功 + 失败）
}

// ipState 为单个 IP 的失败计数与锁定状态。
type ipState struct {
	fails       int
	lockedUntil time.Time
}

// Service 为认证服务。
type Service struct {
	st  *store.Store
	cfg Config

	mu       sync.Mutex
	ipStates map[string]*ipState
	attempts []time.Time // 最近一分钟内的登录/恢复尝试时间
}

// New 构造认证服务，未设置的配置项使用默认值。
func New(st *store.Store, c Config) *Service {
	if c.Now == nil {
		c.Now = time.Now
	}
	if c.Rand == nil {
		c.Rand = rand.Reader
	}
	if c.TokenTTL <= 0 {
		c.TokenTTL = defaultTokenTTL
	}
	if c.FailLimit <= 0 {
		c.FailLimit = defaultFailLimit
	}
	if c.LockFor <= 0 {
		c.LockFor = defaultLockFor
	}
	if c.GlobalPerMin <= 0 {
		c.GlobalPerMin = defaultGlobalPerMin
	}
	return &Service{st: st, cfg: c, ipStates: make(map[string]*ipState)}
}

// HashCredential 返回 SHA256(serverSalt ‖ secret)，即服务端保存的凭证哈希。
func HashCredential(serverSalt, secret []byte) []byte {
	h := sha256.New()
	_, _ = h.Write(serverSalt)
	_, _ = h.Write(secret)
	return h.Sum(nil)
}

// hashToken 返回令牌原文的 SHA-256。
func hashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// Issue 签发新令牌：32 字节随机，客户端得到 Base64URL（无填充），库中存 SHA-256。
func (s *Service) Issue(deviceID string) (token string, expiresAt int64, err error) {
	return s.IssueWithTTL(deviceID, s.cfg.TokenTTL)
}

// IssueWithTTL 按指定有效期签发令牌；ttl ≤ 0 时回退到默认有效期。
// 内网来源使用更长的 KD_LAN_TTL（DESIGN 17.2），公网来源仍用 KD_TOKEN_TTL。
func (s *Service) IssueWithTTL(deviceID string, ttl time.Duration) (token string, expiresAt int64, err error) {
	if ttl <= 0 {
		ttl = s.cfg.TokenTTL
	}
	token, hash, expiresAt, err := s.newToken(ttl)
	if err != nil {
		return "", 0, err
	}
	now := s.cfg.Now().UnixMilli()
	err = s.st.PutSession(store.Session{
		TokenHash: hash,
		DeviceID:  deviceID,
		CreatedAt: now,
		ExpiresAt: expiresAt,
	})
	if err != nil {
		return "", 0, err
	}
	return token, expiresAt, nil
}

// newToken 生成令牌原文、哈希与过期时间。
func (s *Service) newToken(ttl time.Duration) (token string, hash []byte, expiresAt int64, err error) {
	buf := make([]byte, 32)
	if _, err := io.ReadFull(s.cfg.Rand, buf); err != nil {
		return "", nil, 0, fmt.Errorf("auth: 生成令牌失败: %w", err)
	}
	token = base64.RawURLEncoding.EncodeToString(buf)
	expiresAt = s.cfg.Now().Add(ttl).UnixMilli()
	return token, hashToken(token), expiresAt, nil
}

// Verify 校验令牌：有效时返回设备 ID，并把该设备 LastAt/LastIP 更新为当前时间与来源 IP。
func (s *Service) Verify(token string, ip string) (deviceID string, err error) {
	if token == "" {
		return "", ErrUnauthorized
	}
	sess, err := s.st.GetSession(hashToken(token))
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrInvalid) {
		return "", ErrUnauthorized
	}
	if err != nil {
		return "", err
	}
	if sess.ExpiresAt <= s.cfg.Now().UnixMilli() {
		return "", ErrUnauthorized
	}
	d, err := s.st.GetDevice(sess.DeviceID)
	if errors.Is(err, store.ErrNotFound) {
		// 设备已删除：令牌一并清理，按无效令牌处理。
		_ = s.st.DeleteSession(hashToken(token))
		return "", ErrUnauthorized
	}
	if err != nil {
		return "", err
	}
	if err := s.st.TouchDevice(store.Device{
		ID: d.ID, Name: d.Name, Kind: d.Kind, LastIP: ip,
	}, s.cfg.Now().UnixMilli()); err != nil {
		return "", err
	}
	return d.ID, nil
}

// Refresh 用旧令牌换新令牌；旧令牌立即作废。
func (s *Service) Refresh(token string) (newToken string, expiresAt int64, err error) {
	return s.RefreshWithTTL(token, s.cfg.TokenTTL)
}

// RefreshWithTTL 用旧令牌换新令牌，按指定有效期签发；旧令牌立即作废。
func (s *Service) RefreshWithTTL(token string, ttl time.Duration) (newToken string, expiresAt int64, err error) {
	if token == "" {
		return "", 0, ErrUnauthorized
	}
	oldHash := hashToken(token)
	sess, err := s.st.GetSession(oldHash)
	if errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrInvalid) {
		return "", 0, ErrUnauthorized
	}
	if err != nil {
		return "", 0, err
	}
	if sess.ExpiresAt <= s.cfg.Now().UnixMilli() {
		return "", 0, ErrUnauthorized
	}
	if err := s.st.DeleteSession(oldHash); err != nil {
		return "", 0, err
	}
	return s.IssueWithTTL(sess.DeviceID, ttl)
}

// Revoke 吊销令牌；令牌不存在不报错。
func (s *Service) Revoke(token string) error {
	if token == "" {
		return nil
	}
	return s.st.DeleteSession(hashToken(token))
}

// CheckLogin 校验主密码派生的 AuthKey；先做限流与锁定判断。
func (s *Service) CheckLogin(ip string, authKey []byte) error {
	now := s.cfg.Now()
	if err := s.beginAttempt(ip, now); err != nil {
		return err
	}
	v, err := s.st.GetVault()
	if errors.Is(err, store.ErrNotFound) {
		return ErrNotInited
	}
	if err != nil {
		return err
	}
	if !secretEqual(HashCredential(v.ServerSalt, authKey), v.AuthHash) {
		s.recordFailure(ip, now)
		return ErrAuthFailed
	}
	s.recordSuccess(ip)
	return nil
}

// CheckRecovery 校验恢复密钥派生的 rkAuth；与登录共用限流与失败计数。
func (s *Service) CheckRecovery(ip string, rkAuth []byte) error {
	now := s.cfg.Now()
	if err := s.beginAttempt(ip, now); err != nil {
		return err
	}
	v, err := s.st.GetVault()
	if errors.Is(err, store.ErrNotFound) {
		return ErrNotInited
	}
	if err != nil {
		return err
	}
	if !secretEqual(HashCredential(v.ServerSalt, rkAuth), v.RkAuthHash) {
		s.recordFailure(ip, now)
		return ErrAuthFailed
	}
	s.recordSuccess(ip)
	return nil
}

// secretEqual 常数时间比较两个字节切片。
func secretEqual(a, b []byte) bool {
	if len(a) == 0 || len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare(a, b) == 1
}

// beginAttempt 在密码比较之前做锁定与全局限流判断；通过后记录一次尝试。
func (s *Service) beginAttempt(ip string, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	st := s.ipStates[ip]
	if st != nil && now.Before(st.lockedUntil) {
		return &LockedError{RetryAfter: st.lockedUntil.Sub(now)}
	}
	// 锁定期已过：失败计数清零。
	if st != nil && !st.lockedUntil.IsZero() {
		st.fails = 0
		st.lockedUntil = time.Time{}
	}

	// 滑动一分钟窗口。
	cutoff := now.Add(-time.Minute)
	kept := s.attempts[:0]
	for _, t := range s.attempts {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	s.attempts = kept
	if len(s.attempts) >= s.cfg.GlobalPerMin {
		return ErrRateLimited
	}
	s.attempts = append(s.attempts, now)
	return nil
}

// recordFailure 增加该 IP 的连续失败次数，达到上限时进入锁定期。
func (s *Service) recordFailure(ip string, now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st := s.ipStates[ip]
	if st == nil {
		st = &ipState{}
		s.ipStates[ip] = st
	}
	st.fails++
	if st.fails >= s.cfg.FailLimit {
		st.lockedUntil = now.Add(s.cfg.LockFor)
	}
}

// recordSuccess 成功后把该 IP 的失败计数清零。
func (s *Service) recordSuccess(ip string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if st := s.ipStates[ip]; st != nil {
		st.fails = 0
		st.lockedUntil = time.Time{}
	}
}

// Init 在单事务内写入 vault、设备、解锁记录并签发令牌（用于 /init）。
func (s *Service) Init(v *store.Vault, d store.Device, ip string) (token string, expiresAt int64, err error) {
	now := s.cfg.Now().UnixMilli()
	token, hash, expiresAt, err := s.newToken(s.cfg.TokenTTL)
	if err != nil {
		return "", 0, err
	}
	err = s.st.InitVault(v, d, now, store.Session{
		TokenHash: hash,
		DeviceID:  d.ID,
		CreatedAt: now,
		ExpiresAt: expiresAt,
	}, store.UnlockLog{DeviceID: d.ID, At: now, IP: ip, Result: "ok"})
	if errors.Is(err, store.ErrAlreadyInitialized) {
		return "", 0, ErrAlreadyInited
	}
	if err != nil {
		return "", 0, err
	}
	return token, expiresAt, nil
}

// Recover 在单事务内替换 vault、吊销全部令牌并为本设备签发新令牌（用于 /recover）。
func (s *Service) Recover(v *store.Vault, d store.Device, ip string) (token string, expiresAt int64, err error) {
	now := s.cfg.Now().UnixMilli()
	token, hash, expiresAt, err := s.newToken(s.cfg.TokenTTL)
	if err != nil {
		return "", 0, err
	}
	err = s.st.RecoverVault(v, d, now, store.Session{
		TokenHash: hash,
		DeviceID:  d.ID,
		CreatedAt: now,
		ExpiresAt: expiresAt,
	}, store.UnlockLog{DeviceID: d.ID, At: now, IP: ip, Result: "ok"})
	if err != nil {
		return "", 0, err
	}
	return token, expiresAt, nil
}

// Rekey 在单事务内替换 vault、全部密文、吊销旧令牌并签发新令牌（用于 /rekey/commit）。
func (s *Service) Rekey(v *store.Vault, ch store.RekeyChanges, deviceID string) (token string, expiresAt int64, err error) {
	now := s.cfg.Now().UnixMilli()
	token, hash, expiresAt, err := s.newToken(s.cfg.TokenTTL)
	if err != nil {
		return "", 0, err
	}
	err = s.st.RekeyCommit(v, ch, store.Session{
		TokenHash: hash,
		DeviceID:  deviceID,
		CreatedAt: now,
		ExpiresAt: expiresAt,
	})
	if err != nil {
		return "", 0, err
	}
	return token, expiresAt, nil
}

// Snapshot 返回当前配置（测试用）。
func (s *Service) Snapshot() Config { return s.cfg }
