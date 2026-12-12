package tlsreload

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
)

// writeCert 在 dir 下生成一对自签证书，serial 用于区分不同版本。
func writeCert(t *testing.T, dir, prefix string, serial int64, notBefore time.Time) (certPath, keyPath string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(serial),
		Subject:      pkix.Name{CommonName: "localhost"},
		NotBefore:    notBefore,
		NotAfter:     notBefore.Add(24 * time.Hour),
		DNSNames:     []string{"localhost"},
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	certPath = filepath.Join(dir, prefix+"-cert.pem")
	keyPath = filepath.Join(dir, prefix+"-key.pem")
	if err := os.WriteFile(certPath, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(keyPath, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}), 0o644); err != nil {
		t.Fatal(err)
	}
	return certPath, keyPath
}

func serialOf(t *testing.T, r *Reloader) int64 {
	t.Helper()
	cert, err := r.GetCertificate(&tls.ClientHelloInfo{ServerName: "localhost"})
	if err != nil {
		t.Fatalf("GetCertificate 失败: %v", err)
	}
	leaf, err := x509.ParseCertificate(cert.Certificate[0])
	if err != nil {
		t.Fatalf("解析证书失败: %v", err)
	}
	return leaf.SerialNumber.Int64()
}

func TestNewMissingCert(t *testing.T) {
	dir := t.TempDir()
	_, err := New(filepath.Join(dir, "none.pem"), filepath.Join(dir, "none.key"), time.Second, nil)
	if err == nil {
		t.Fatal("证书不存在时应返回错误")
	}
}

func TestCheckNoChange(t *testing.T) {
	dir := t.TempDir()
	certPath, keyPath := writeCert(t, dir, "a", 1001, time.Now())
	r, err := New(certPath, keyPath, time.Second, nil)
	if err != nil {
		t.Fatalf("New 失败: %v", err)
	}
	reloaded, err := r.Check()
	if err != nil {
		t.Fatalf("Check 失败: %v", err)
	}
	if reloaded {
		t.Fatal("文件未变化时不应重新加载")
	}
	if got := serialOf(t, r); got != 1001 {
		t.Fatalf("证书序列号 = %d, want 1001", got)
	}
}

func TestCheckReloadsNewCert(t *testing.T) {
	dir := t.TempDir()
	certPath, keyPath := writeCert(t, dir, "a", 2001, time.Now())
	var logs []string
	r, err := New(certPath, keyPath, time.Second, func(f string, a ...any) { logs = append(logs, f) })
	if err != nil {
		t.Fatalf("New 失败: %v", err)
	}

	// 覆盖为另一张证书，并显式改 mtime 以确保变化可检测。
	np, nk := writeCert(t, dir, "b", 2002, time.Now())
	certData, err := os.ReadFile(np)
	if err != nil {
		t.Fatal(err)
	}
	keyData, err := os.ReadFile(nk)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(certPath, certData, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(keyPath, keyData, 0o644); err != nil {
		t.Fatal(err)
	}
	future := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(certPath, future, future); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(keyPath, future, future); err != nil {
		t.Fatal(err)
	}

	reloaded, err := r.Check()
	if err != nil {
		t.Fatalf("Check 失败: %v", err)
	}
	if !reloaded {
		t.Fatal("证书变化后应重新加载")
	}
	if got := serialOf(t, r); got != 2002 {
		t.Fatalf("热加载后证书序列号 = %d, want 2002", got)
	}
	if len(logs) == 0 {
		t.Fatal("热加载应记录日志")
	}
}

func TestCheckKeepsOldCertOnCorrupt(t *testing.T) {
	dir := t.TempDir()
	certPath, keyPath := writeCert(t, dir, "a", 3001, time.Now())
	var logs []string
	r, err := New(certPath, keyPath, time.Second, func(f string, a ...any) {
		logs = append(logs, f)
	})
	if err != nil {
		t.Fatalf("New 失败: %v", err)
	}

	if err := os.WriteFile(certPath, []byte("corrupted cert"), 0o644); err != nil {
		t.Fatal(err)
	}
	future := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(certPath, future, future); err != nil {
		t.Fatal(err)
	}

	reloaded, err := r.Check()
	if err == nil {
		t.Fatal("损坏文件应返回错误")
	}
	if reloaded {
		t.Fatal("损坏文件不应视为已重新加载")
	}
	if got := serialOf(t, r); got != 3001 {
		t.Fatalf("应保留旧证书，序列号 = %d, want 3001", got)
	}
	if len(logs) == 0 || !strings.Contains(strings.Join(logs, "\n"), "ERROR") {
		t.Fatalf("应记录 ERROR 日志，实际: %v", logs)
	}
}

func TestStartStopsOnContext(t *testing.T) {
	dir := t.TempDir()
	certPath, keyPath := writeCert(t, dir, "a", 4001, time.Now())
	r, err := New(certPath, keyPath, 10*time.Millisecond, nil)
	if err != nil {
		t.Fatalf("New 失败: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		r.Start(ctx)
		close(done)
	}()
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("ctx 取消后 Start 未退出")
	}
}
