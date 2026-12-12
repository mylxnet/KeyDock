package blackbox

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	"keydock/internal/config"
)

// getenvFrom 构造可注入的 getenv，用于黑盒驱动配置读取。
func getenvFrom(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

// S0-T01 默认值：七个变量的默认值必须与接口一致。
func TestConfigDefaults(t *testing.T) {
	cfg, err := config.Load(getenvFrom(map[string]string{}))
	if err != nil {
		t.Fatalf("空环境下 Load 不应报错，实际: %v", err)
	}

	cases := []struct {
		name string
		got  string
		want string
	}{
		{"Root", cfg.Root, "/kd"},
		{"Listen", cfg.Listen, ":10086"},
		{"CertFile", cfg.CertFile, "/certs/fullchain.pem"},
		{"KeyFile", cfg.KeyFile, "/certs/privkey.pem"},
		{"PublicURL", cfg.PublicURL, "https://nas.example.com:10086"},
		{"LogLevel", cfg.LogLevel, "INFO"},
	}
	for _, c := range cases {
		if c.got != c.want {
			t.Errorf("%s 默认值 = %q，期望 %q", c.name, c.got, c.want)
		}
	}
	if cfg.CertCheck != 6*time.Hour {
		t.Errorf("CertCheck 默认值 = %v，期望 6h", cfg.CertCheck)
	}
}

// S0-T01 各变量覆盖：逐项设置环境变量后必须原样生效。
func TestConfigOverrides(t *testing.T) {
	env := map[string]string{
		"KD_ROOT":       "/tmp/kd-test-root",
		"KD_LISTEN":     ":19999",
		"KD_CERT":       "/tmp/kd-test/certs/fullchain.pem",
		"KD_KEY":        "/tmp/kd-test/certs/privkey.pem",
		"KD_PUBLIC_URL": "https://kd.example.test:8443",
		"KD_LOG_LEVEL":  "debug",
		"KD_CERT_CHECK": "90s",
	}
	cfg, err := config.Load(getenvFrom(env))
	if err != nil {
		t.Fatalf("合法覆盖值 Load 不应报错，实际: %v", err)
	}
	if cfg.Root != env["KD_ROOT"] {
		t.Errorf("Root = %q，期望 %q", cfg.Root, env["KD_ROOT"])
	}
	if cfg.Listen != env["KD_LISTEN"] {
		t.Errorf("Listen = %q，期望 %q", cfg.Listen, env["KD_LISTEN"])
	}
	if cfg.CertFile != env["KD_CERT"] {
		t.Errorf("CertFile = %q，期望 %q", cfg.CertFile, env["KD_CERT"])
	}
	if cfg.KeyFile != env["KD_KEY"] {
		t.Errorf("KeyFile = %q，期望 %q", cfg.KeyFile, env["KD_KEY"])
	}
	if cfg.PublicURL != env["KD_PUBLIC_URL"] {
		t.Errorf("PublicURL = %q，期望 %q", cfg.PublicURL, env["KD_PUBLIC_URL"])
	}
	// 日志级别不区分大小写，输出统一大写
	if cfg.LogLevel != "DEBUG" {
		t.Errorf("LogLevel = %q，期望统一大写 %q", cfg.LogLevel, "DEBUG")
	}
	if cfg.CertCheck != 90*time.Second {
		t.Errorf("CertCheck = %v，期望 90s", cfg.CertCheck)
	}
}

// S0-T01 非法 LogLevel：报错且错误信息含变量名。
func TestConfigInvalidLogLevel(t *testing.T) {
	_, err := config.Load(getenvFrom(map[string]string{"KD_LOG_LEVEL": "TRACE"}))
	if err == nil {
		t.Fatal("非法 LogLevel 应返回错误，实际为 nil")
	}
	if !strings.Contains(err.Error(), "KD_LOG_LEVEL") {
		t.Errorf("错误信息应含变量名 KD_LOG_LEVEL，实际: %v", err)
	}
}

// S0-T01 非法 CertCheck：报错且错误信息含变量名。
func TestConfigInvalidCertCheck(t *testing.T) {
	_, err := config.Load(getenvFrom(map[string]string{"KD_CERT_CHECK": "not-a-duration"}))
	if err == nil {
		t.Fatal("非法 CertCheck 应返回错误，实际为 nil")
	}
	if !strings.Contains(err.Error(), "KD_CERT_CHECK") {
		t.Errorf("错误信息应含变量名 KD_CERT_CHECK，实际: %v", err)
	}
}

// S0-T01 LogLevel 不区分大小写：四种合法级别的任意大小写都应接受，并统一输出为大写。
func TestConfigLogLevelCaseInsensitive(t *testing.T) {
	for _, raw := range []string{"debug", "Info", "wArN", "error", "ERROR"} {
		cfg, err := config.Load(getenvFrom(map[string]string{"KD_LOG_LEVEL": raw}))
		if err != nil {
			t.Errorf("合法级别 %q 不应报错，实际: %v", raw, err)
			continue
		}
		if cfg.LogLevel != strings.ToUpper(raw) {
			t.Errorf("LogLevel(%q) = %q，期望统一大写 %q", raw, cfg.LogLevel, strings.ToUpper(raw))
		}
	}
}

// S0-T01 CertCheck 支持短间隔：测试约定的 "1s" 必须被接受。
func TestConfigCertCheckShortInterval(t *testing.T) {
	cfg, err := config.Load(getenvFrom(map[string]string{"KD_CERT_CHECK": "1s"}))
	if err != nil {
		t.Fatalf("KD_CERT_CHECK=1s 不应报错，实际: %v", err)
	}
	if cfg.CertCheck != time.Second {
		t.Errorf("CertCheck = %v，期望 1s", cfg.CertCheck)
	}
}

// S0-T01 DataDir/DBPath 路径拼接。
func TestConfigDataDirAndDBPath(t *testing.T) {
	cfg := config.Config{Root: "/srv/keydock"}
	if got, want := cfg.DataDir(), filepath.Join("/srv/keydock", "data"); got != want {
		t.Errorf("DataDir() = %q，期望 %q", got, want)
	}
	if got, want := cfg.DBPath(), filepath.Join("/srv/keydock", "data", "keydock.db"); got != want {
		t.Errorf("DBPath() = %q，期望 %q", got, want)
	}

	defaults, err := config.Load(getenvFrom(map[string]string{}))
	if err != nil {
		t.Fatalf("Load 失败: %v", err)
	}
	if defaults.DataDir() != "/kd/data" {
		t.Errorf("默认 DataDir() = %q，期望 %q", defaults.DataDir(), "/kd/data")
	}
	if defaults.DBPath() != "/kd/data/keydock.db" {
		t.Errorf("默认 DBPath() = %q，期望 %q", defaults.DBPath(), "/kd/data/keydock.db")
	}
}
