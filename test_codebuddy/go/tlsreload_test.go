package blackbox

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"keydock/internal/tlsreload"
)

// writeSelfSigned 在 dir 下生成自签证书与私钥，返回两个文件路径。
// cn 与 serial 不同可使证书大小、内容都不同，便于触发重载。
func writeSelfSigned(t *testing.T, dir, name, cn string, serial int64, notAfter time.Time) (certFile, keyFile string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("生成私钥失败: %v", err)
	}
	tpl := &x509.Certificate{
		SerialNumber:          big.NewInt(serial),
		Subject:               pkix.Name{CommonName: cn},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              notAfter,
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:              []string{"localhost", cn},
		BasicConstraintsValid: true,
	}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		t.Fatalf("生成证书失败: %v", err)
	}
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		t.Fatalf("序列化私钥失败: %v", err)
	}

	certFile = filepath.Join(dir, name+"-fullchain.pem")
	keyFile = filepath.Join(dir, name+"-privkey.pem")
	writeFile(t, certFile, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
	writeFile(t, keyFile, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}))
	return certFile, keyFile
}

// certSerial 取出 GetCertificate 返回证书的序列号。
func certSerial(t *testing.T, r *tlsreload.Reloader) *big.Int {
	t.Helper()
	c, err := r.GetCertificate(&tls.ClientHelloInfo{ServerName: "localhost"})
	if err != nil {
		t.Fatalf("GetCertificate 失败: %v", err)
	}
	if c == nil || len(c.Certificate) == 0 {
		t.Fatal("GetCertificate 返回空证书")
	}
	leaf, err := x509.ParseCertificate(c.Certificate[0])
	if err != nil {
		t.Fatalf("解析返回证书失败: %v", err)
	}
	return leaf.SerialNumber
}

// S0-T04 初始加载失败：证书路径不存在时 New 必须报错（不得降级为 HTTP）。
func TestTLSReloadInitialLoadFailure(t *testing.T) {
	dir := testTempDir(t)
	logs := &logBuffer{}
	r, err := tlsreload.New(filepath.Join(dir, "missing.pem"), filepath.Join(dir, "missing.key"), time.Second, logs.logf)
	if err == nil {
		t.Fatal("证书不存在时 New 应返回错误，实际为 nil")
	}
	if r != nil {
		t.Errorf("New 失败时应返回 nil Reloader，实际非空")
	}
}

// S0-T04 未变更时 Check 返回 false；替换为新证书后返回 true 且 GetCertificate 返回新证书。
func TestTLSReloadCheckDetectsNewCert(t *testing.T) {
	dir := testTempDir(t)
	certFile, keyFile := writeSelfSigned(t, dir, "v1", "kd-one", 1, time.Now().Add(24*time.Hour))

	logs := &logBuffer{}
	r, err := tlsreload.New(certFile, keyFile, time.Second, logs.logf)
	if err != nil {
		t.Fatalf("New 首次加载失败: %v", err)
	}
	if got := certSerial(t, r); got.Cmp(big.NewInt(1)) != 0 {
		t.Fatalf("初始证书序列号 = %v，期望 1", got)
	}

	reloaded, err := r.Check()
	if err != nil {
		t.Fatalf("证书未变时 Check 不应报错: %v", err)
	}
	if reloaded {
		t.Error("证书未变时 Check 应返回 false，实际 true")
	}
	if got := certSerial(t, r); got.Cmp(big.NewInt(1)) != 0 {
		t.Errorf("未变更后证书序列号应仍为 1，实际 %v", got)
	}

	// 用不同 CN 长度与序列号写入新证书，确保修改时间或大小至少一项变化
	cert2, key2 := writeSelfSigned(t, dir, "v2", "kd-second-certificate-with-long-name", 2, time.Now().Add(48*time.Hour))
	if err := os.Rename(cert2, certFile); err != nil {
		t.Fatalf("替换证书文件失败: %v", err)
	}
	if err := os.Rename(key2, keyFile); err != nil {
		t.Fatalf("替换私钥文件失败: %v", err)
	}

	reloaded, err = r.Check()
	if err != nil {
		t.Fatalf("替换为新证书后 Check 报错: %v", err)
	}
	if !reloaded {
		t.Fatal("替换为新证书后 Check 应返回 true，实际 false")
	}
	if got := certSerial(t, r); got.Cmp(big.NewInt(2)) != 0 {
		t.Errorf("重载后证书序列号 = %v，期望 2", got)
	}
}

// S0-T04 替换为损坏文件：Check 报错、保留旧证书、记录 ERROR 日志。
func TestTLSReloadKeepsOldCertOnBrokenFile(t *testing.T) {
	dir := testTempDir(t)
	certFile, keyFile := writeSelfSigned(t, dir, "v1", "kd-one", 11, time.Now().Add(24*time.Hour))

	logs := &logBuffer{}
	r, err := tlsreload.New(certFile, keyFile, time.Second, logs.logf)
	if err != nil {
		t.Fatalf("New 首次加载失败: %v", err)
	}

	writeFile(t, certFile, []byte("-----BEGIN CERTIFICATE-----\n这不是证书\n-----END CERTIFICATE-----\n"))

	reloaded, err := r.Check()
	if err == nil {
		t.Error("证书文件损坏时 Check 应返回错误，实际为 nil")
	}
	if reloaded {
		t.Error("重新加载失败时 Check 应返回 false，实际 true")
	}
	if got := certSerial(t, r); got.Cmp(big.NewInt(11)) != 0 {
		t.Errorf("重新加载失败后应保留旧证书（序列号 11），实际 %v", got)
	}
	if !strings.Contains(strings.ToUpper(logs.String()), "ERROR") {
		t.Errorf("重新加载失败时应调用 logf 记录 ERROR，实际日志: %q", logs.String())
	}
}

// S0-T04 Start 后台检查：文件变更后无需手动 Check 也能自动换成新证书，
// ctx 取消后 Start 应退出。Start 放在协程中调用，兼容「阻塞到 ctx 取消」与「立即返回」两种实现。
func TestTLSReloadStartAutoReload(t *testing.T) {
	dir := testTempDir(t)
	certFile, keyFile := writeSelfSigned(t, dir, "v1", "kd-one", 21, time.Now().Add(24*time.Hour))

	logs := &logBuffer{}
	r, err := tlsreload.New(certFile, keyFile, 50*time.Millisecond, logs.logf)
	if err != nil {
		t.Fatalf("New 首次加载失败: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		r.Start(ctx)
		close(done)
	}()
	defer func() {
		cancel()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
			t.Error("ctx 取消后 Start 未在 3 秒内退出")
		}
	}()

	cert2, key2 := writeSelfSigned(t, dir, "v2", "kd-second-certificate-with-long-name", 22, time.Now().Add(48*time.Hour))
	if err := os.Rename(cert2, certFile); err != nil {
		t.Fatalf("替换证书文件失败: %v", err)
	}
	if err := os.Rename(key2, keyFile); err != nil {
		t.Fatalf("替换私钥文件失败: %v", err)
	}

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		c, err := r.GetCertificate(&tls.ClientHelloInfo{ServerName: "localhost"})
		if err == nil && c != nil && len(c.Certificate) > 0 {
			if leaf, perr := x509.ParseCertificate(c.Certificate[0]); perr == nil && leaf.SerialNumber.Cmp(big.NewInt(22)) == 0 {
				return
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("Start 启动后 5 秒内未自动重载新证书，当前序列号 %v", certSerial(t, r))
}
