// KeyDock 服务端入口。
package main

import (
	"context"
	"crypto/tls"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"keydock/internal/api"
	"keydock/internal/auth"
	"keydock/internal/backup"
	"keydock/internal/config"
	"keydock/internal/lan"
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

	// 数据目录必须先存在且可写：容器内挂载卷权限不足时给出明确提示（S0 验收遗留）。
	dataDir := cfg.DataDir()
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return fmt.Errorf("数据目录不可写: %s（创建失败: %v；请执行 chown -R 10001:10001 %s）", dataDir, err, cfg.Root)
	}
	if err := store.CheckWritable(dataDir); err != nil {
		return fmt.Errorf("%w；请执行 chown -R 10001:10001 %s", err, cfg.Root)
	}

	// 油猴脚本必须在编译期打包；为空说明生成/构建流程有误，直接失败而不是降级。
	if len(userscript.Raw()) == 0 {
		return errors.New("油猴脚本未打包：请先运行 scripts/gen_userscript.sh 并重新构建")
	}
	// 纯 JS 加密后端供内网 HTTP 后台使用，同样必须打包。
	if len(userscript.PureCrypto()) == 0 {
		return errors.New("纯 JS 加密后端未打包：请先运行 scripts/gen_userscript.sh 并重新构建")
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
		// 迁移失败或结构不符时拒绝启动（D-2a-AQ1），提示从备份恢复。
		if errors.Is(err, store.ErrMigrate) || errors.Is(err, store.ErrSchemaMismatch) {
			return fmt.Errorf("%w；数据库结构异常，请从备份恢复", err)
		}
		return err
	}
	defer func() { _ = st.Close() }()

	// 启动清理：过期令牌与删除满 90 天的条目（含历史）。
	if n, err := st.PurgeExpiredSessions(); err != nil {
		logger.Warnf("清理过期令牌失败: %v", err)
	} else {
		logger.Infof("启动清理：过期令牌 %d 条", n)
	}
	if n, err := st.PurgeDeleted(store.DeletedKeepDays); err != nil {
		logger.Warnf("清理已删除条目失败: %v", err)
	} else {
		logger.Infof("启动清理：删除满 %d 天的条目 %d 条", store.DeletedKeepDays, n)
	}

	userJS := userscript.Render(userscript.Raw(), userscript.Params{
		BaseURL: cfg.PublicURL,
		Version: version,
	})
	logger.Infof("油猴脚本已打包: %d 字节", len(userJS))

	// 备份服务：调度时区取 cfg.TZ（默认 Asia/Shanghai），由 main 启动调度器。
	bk := backup.New(st, cfg.Root, time.Now, logger)
	if loc, err := time.LoadLocation(cfg.TZ); err == nil {
		bk.SetLocation(loc)
	} else {
		logger.Warnf("加载时区 %s 失败: %v，备份调度使用本地时区", cfg.TZ, err)
	}

	// 测试页默认关闭，仅开发/验收时通过 KD_TEST_PAGES=1 打开。
	testPages := cfg.TestPages
	var testFS fs.FS
	if testPages {
		testFS = locateTestPages()
		if testFS == nil {
			logger.Warnf("KD_TEST_PAGES=1 但未找到 test/ 目录，/test/* 将返回 404")
		}
	}

	// 内网免密通道（DESIGN 17.1）：独立 HTTP 监听。先探测端口可用性，
	// 绑定失败只跳过内网通道并记录错误，不影响外网 HTTPS。
	var lanLn net.Listener
	if cfg.LanEnabled() {
		ln, err := net.Listen("tcp", cfg.LanListen)
		if err != nil {
			logger.Errorf("内网通道监听失败: %v（已跳过内网通道，外网 HTTPS 不受影响；请检查 KD_LAN_LISTEN 端口是否被占用）", err)
		} else {
			lanLn = ln
		}
	}

	handler := api.New(api.Deps{
		Version:   version,
		Store:     st,
		Now:       time.Now,
		Web:       web.FS,
		UserJS:    func() ([]byte, error) { return userJS, nil },
		TestPages: testPages,
		TestFS:    testFS,
		Auth:      auth.New(st, auth.Config{Now: time.Now}),
		Logger:    logger,
		Root:      cfg.Root,
		Backup:    bk,

		// 内网免密通道（DESIGN 第 17 节）：同一进程多开一个 HTTP 监听。
		Lan: api.LanConfig{
			Enabled:             lanLn != nil,
			TTL:                 cfg.LanTTL,
			DownloadOnlyPrivate: cfg.LanDownloadOnlyPrivate,
			BaseURL:             lan.DetectBaseURL(cfg.LanListen),
			Port:                lan.ListenPort(cfg.LanListen),
		},
		LanUserJS: func(baseURL string) ([]byte, error) {
			// 额外内网域名 = 环境变量 KD_LAN_MATCH + 设置页填写的域名。
			matches := append([]string{}, cfg.LanMatch...)
			if v, ok, err := st.GetSetting("lan_match_domains"); err == nil && ok {
				for _, p := range strings.Split(v, ",") {
					if p = strings.TrimSpace(p); p != "" {
						matches = append(matches, p)
					}
				}
			}
			return userscript.Render(userscript.Raw(), userscript.Params{
				BaseURL: baseURL,
				Version: version,
				LAN:     true,
				Match:   matches,
			}), nil
		},
		PureJS: userscript.PureCrypto(),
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
	go bk.StartScheduler(ctx)

	errCh := make(chan error, 1)
	go func() {
		logger.Infof("密钥坞启动: version=%s listen=%s root=%s", version, cfg.Listen, cfg.Root)
		errCh <- srv.ListenAndServeTLS("", "")
	}()

	// 内网通道已在前面完成端口探测：这里只负责挂上处理器并记录日志。
	var lanSrv *http.Server
	if lanLn != nil {
		lanSrv = &http.Server{
			Addr:              cfg.LanListen,
			Handler:           lan.Guard(handler),
			ReadHeaderTimeout: 10 * time.Second,
		}
		if base := lan.DetectBaseURL(cfg.LanListen); base != "" {
			logger.Infof("内网通道已启用: listen=%s ttl=%s（探测地址 %s，容器内可能不准；实际以下内网访问地址为准）",
				cfg.LanListen, cfg.LanTTL, base)
		} else {
			logger.Infof("内网通道已启用: listen=%s ttl=%s", cfg.LanListen, cfg.LanTTL)
		}
		go func() {
			// 内网通道异常退出不拖垮外网：只记录错误。
			if err := lanSrv.Serve(lanLn); err != nil && !errors.Is(err, http.ErrServerClosed) {
				logger.Errorf("内网通道异常退出: %v（外网 HTTPS 继续服务）", err)
			}
		}()
	}

	select {
	case <-ctx.Done():
		logger.Infof("收到退出信号，开始优雅关闭")
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			return fmt.Errorf("服务异常退出: %w", err)
		}
		return nil
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Errorf("优雅关闭失败: %v", err)
	}
	if lanSrv != nil {
		if err := lanSrv.Shutdown(shutdownCtx); err != nil {
			logger.Errorf("内网通道优雅关闭失败: %v", err)
		}
	}
	logger.Infof("密钥坞已退出")
	return nil
}

// locateTestPages 依次在运行目录、可执行文件相邻目录查找 test/ 测试页目录。
// 测试页仅开发/验收使用，找不到时返回 nil（/test/* 返回 404）。
func locateTestPages() fs.FS {
	candidates := []string{"test"}
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Dir(exe)
		candidates = append(candidates,
			filepath.Join(dir, "test"),
			filepath.Join(dir, "..", "test"),
		)
	}
	for _, p := range candidates {
		if fi, err := os.Stat(p); err == nil && fi.IsDir() {
			return os.DirFS(p)
		}
	}
	return nil
}
