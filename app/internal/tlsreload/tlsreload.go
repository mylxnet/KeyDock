// Package tlsreload 提供 HTTPS 证书热加载能力。
package tlsreload

import (
	"context"
	"crypto/tls"
	"fmt"
	"os"
	"sync"
	"time"
)

// fileSig 记录证书文件的修改时间与大小，用于判断是否需要重新加载。
type fileSig struct {
	modTime time.Time
	size    int64
	err     error
}

func statSig(path string) fileSig {
	info, err := os.Stat(path)
	if err != nil {
		return fileSig{err: err}
	}
	return fileSig{modTime: info.ModTime(), size: info.Size()}
}

func (a fileSig) equal(b fileSig) bool {
	if a.err != nil || b.err != nil {
		return a.err != nil && b.err != nil && a.err.Error() == b.err.Error()
	}
	return a.modTime.Equal(b.modTime) && a.size == b.size
}

// Reloader 持有当前证书，并按间隔检查文件变化后热加载。
type Reloader struct {
	mu       sync.RWMutex
	certFile string
	keyFile  string
	interval time.Duration
	logf     func(format string, a ...any)

	cert    *tls.Certificate
	certSig fileSig
	keySig  fileSig
}

// New 立即加载一次证书，失败返回错误（启动应失败，不得降级 HTTP）。
func New(certFile, keyFile string, interval time.Duration, logf func(format string, a ...any)) (*Reloader, error) {
	if logf == nil {
		logf = func(string, ...any) {}
	}
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	if err != nil {
		return nil, fmt.Errorf("tlsreload: 加载证书失败（cert=%s key=%s）: %w", certFile, keyFile, err)
	}
	r := &Reloader{
		certFile: certFile,
		keyFile:  keyFile,
		interval: interval,
		logf:     logf,
		cert:     &cert,
		certSig:  statSig(certFile),
		keySig:   statSig(keyFile),
	}
	return r, nil
}

// GetCertificate 供 tls.Config 使用，返回当前证书。
func (r *Reloader) GetCertificate(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if r.cert == nil {
		return nil, fmt.Errorf("tlsreload: 证书尚未加载")
	}
	c := *r.cert
	return &c, nil
}

// Check 立即检查一次（测试用），返回是否发生了重新加载。
// 文件未变化返回 (false, nil)；重新加载失败时保留旧证书并返回错误。
func (r *Reloader) Check() (reloaded bool, err error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	certSig := statSig(r.certFile)
	keySig := statSig(r.keyFile)
	if certSig.equal(r.certSig) && keySig.equal(r.keySig) {
		return false, nil
	}

	cert, loadErr := tls.LoadX509KeyPair(r.certFile, r.keyFile)
	if loadErr != nil {
		r.logf("ERROR 证书重新加载失败，继续使用旧证书: cert=%s key=%s: %v", r.certFile, r.keyFile, loadErr)
		return false, fmt.Errorf("tlsreload: 重新加载证书失败: %w", loadErr)
	}
	r.cert = &cert
	r.certSig = certSig
	r.keySig = keySig
	r.logf("证书已重新加载: cert=%s", r.certFile)
	return true, nil
}

// Start 启动后台检查：按 interval 比较证书与私钥文件的修改时间与大小，变化则重新加载。
// ctx 取消后退出。
func (r *Reloader) Start(ctx context.Context) {
	if r.interval <= 0 {
		return
	}
	ticker := time.NewTicker(r.interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_, _ = r.Check() // 失败已由 Check 内部记录 ERROR
		}
	}
}
