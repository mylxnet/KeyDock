// KeyDock 服务端入口。
package main

import (
	"context"
	"crypto/tls"
	"errors"
	"flag"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"keydock/internal/api"
	"keydock/internal/config"
	"keydock/internal/logx"
	"keydock/internal/store"
	"keydock/internal/tlsreload"
	"keydock/internal/userscript"
	"keydock/web"
)

// version 由 -ldflags "-X main.version=<VERSION>" 注入，未注入时为 dev。
var version = "dev"

func main() {
	showVersion := flag.Bool("version", false, "打印版本号后退出")
	flag.Parse()

	if *showVersion {
		fmt.Println(version)
		return
	}

	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "密钥坞启动失败: %v\n", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}

	var logger *logx.Logger
	reloadLogf := func(format string, a ...any) {
		if logger == nil {
			return
		}
		msg := fmt.Sprintf(format, a...)
		if strings.HasPrefix(msg, "ERROR ") {
			logger.Errorf("%s", strings.TrimPrefix(msg, "ERROR "))
			return
		}
		logger.Infof("%s", msg)
	}

	// 先加载证书：证书缺失/不可读时立即失败，且 stderr 含证书路径（S0-T06）。
	reloader, err := tlsreload.New(cfg.CertFile, cfg.KeyFile, cfg.CertCheck, reloadLogf)
	if err != nil {
		return fmt.Errorf("证书路径 cert=%s key=%s: %w", cfg.CertFile, cfg.KeyFile, err)
	}

	logger, err = logx.New(os.Stdout, filepath.Join(cfg.DataDir(), "logs"), cfg.LogLevel, time.Now)
	if err != nil {
		return err
	}
	defer func() { _ = logger.Close() }()
	if err := logger.Cleanup(14); err != nil {
		logger.Warnf("清理旧日志失败: %v", err)
	}

	st, err := store.Open(cfg.DBPath())
	if err != nil {
		return err
	}
	defer func() { _ = st.Close() }()

	var userJS []byte
	if raw, path, err := userscript.Find(); err != nil {
		logger.Warnf("未找到油猴脚本模板，/keydock.user.js 将返回 500: %v", err)
	} else {
		userJS = userscript.Render(raw, cfg.PublicURL, version)
		logger.Infof("油猴脚本已加载: %s（%d 字节）", path, len(userJS))
	}

	handler := api.New(api.Deps{
		Version: version,
		Store:   st,
		Now:     time.Now,
		Web:     web.FS,
		UserJS: func() ([]byte, error) {
			if userJS == nil {
				return nil, errors.New("油猴脚本模板不可用")
			}
			return userJS, nil
		},
	})

	srv := &http.Server{
		Addr:              cfg.Listen,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		TLSConfig: &tls.Config{
			MinVersion:     tls.VersionTLS12,
			GetCertificate: reloader.GetCertificate,
		},
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()
	go reloader.Start(ctx)

	errCh := make(chan error, 1)
	go func() {
		logger.Infof("密钥坞启动: version=%s listen=%s root=%s", version, cfg.Listen, cfg.Root)
		errCh <- srv.ListenAndServeTLS("", "")
	}()

	select {
	case <-ctx.Done():
		logger.Infof("收到退出信号，开始优雅关闭")
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			return fmt.Errorf("HTTPS 服务异常退出: %w", err)
		}
		return nil
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Errorf("优雅关闭失败: %v", err)
	}
	logger.Infof("密钥坞已退出")
	return nil
}
