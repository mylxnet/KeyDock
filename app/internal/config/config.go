// Package config 负责从环境变量读取并校验 KeyDock 的运行配置。
package config

import (
	"fmt"
	"path/filepath"
	"strings"
	"time"
)

// Config 为服务端运行配置。
type Config struct {
	Root      string        // KD_ROOT，默认 "/kd"
	Listen    string        // KD_LISTEN，默认 ":10086"
	CertFile  string        // KD_CERT，默认 "/certs/fullchain.pem"
	KeyFile   string        // KD_KEY，默认 "/certs/privkey.pem"
	PublicURL string        // KD_PUBLIC_URL，默认 "https://nas.example.com:10086"
	LogLevel  string        // KD_LOG_LEVEL，只允许 DEBUG/INFO/WARN/ERROR（统一大写）
	CertCheck time.Duration // KD_CERT_CHECK，默认 6h
	TestPages bool          // KD_TEST_PAGES，默认 false，只接受 ""/0/1
	TokenTTL  time.Duration // KD_TOKEN_TTL，默认 168h，须 ≥ 1m
	TZ        string        // TZ，默认 "Asia/Shanghai"
}

// 默认值集中定义，便于测试与文档对齐。
const (
	defaultRoot      = "/kd"
	defaultListen    = ":10086"
	defaultCertFile  = "/certs/fullchain.pem"
	defaultKeyFile   = "/certs/privkey.pem"
	defaultPublicURL = "https://nas.example.com:10086"
	defaultLogLevel  = "INFO"
	defaultCertCheck = 6 * time.Hour
	defaultTokenTTL  = 168 * time.Hour
	defaultTZ        = "Asia/Shanghai"
)

// 允许的日志级别。
var validLevels = map[string]bool{
	"DEBUG": true,
	"INFO":  true,
	"WARN":  true,
	"ERROR": true,
}

// Load 从 getenv 读取配置；getenv 可注入以便测试。
// 空字符串视为未设置，使用默认值；非法值返回错误，错误信息含变量名。
func Load(getenv func(string) string) (Config, error) {
	c := Config{
		Root:      defaultRoot,
		Listen:    defaultListen,
		CertFile:  defaultCertFile,
		KeyFile:   defaultKeyFile,
		PublicURL: defaultPublicURL,
		LogLevel:  defaultLogLevel,
		CertCheck: defaultCertCheck,
		TestPages: false,
		TokenTTL:  defaultTokenTTL,
		TZ:        defaultTZ,
	}

	if v := getenv("KD_ROOT"); v != "" {
		c.Root = v
	}
	if v := getenv("KD_LISTEN"); v != "" {
		c.Listen = v
	}
	if v := getenv("KD_CERT"); v != "" {
		c.CertFile = v
	}
	if v := getenv("KD_KEY"); v != "" {
		c.KeyFile = v
	}
	if v := getenv("KD_PUBLIC_URL"); v != "" {
		c.PublicURL = v
	}
	if v := getenv("KD_LOG_LEVEL"); v != "" {
		level := strings.ToUpper(strings.TrimSpace(v))
		if !validLevels[level] {
			return Config{}, fmt.Errorf("KD_LOG_LEVEL 非法: %q（只允许 DEBUG/INFO/WARN/ERROR）", v)
		}
		c.LogLevel = level
	}
	if v := getenv("KD_CERT_CHECK"); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil {
			return Config{}, fmt.Errorf("KD_CERT_CHECK 非法: %q: %v", v, err)
		}
		if d <= 0 {
			return Config{}, fmt.Errorf("KD_CERT_CHECK 非法: %q（必须大于 0）", v)
		}
		c.CertCheck = d
	}
	switch v := getenv("KD_TEST_PAGES"); v {
	case "", "0":
		c.TestPages = false
	case "1":
		c.TestPages = true
	default:
		return Config{}, fmt.Errorf("KD_TEST_PAGES 非法: %q（只允许空、0 或 1）", v)
	}
	if v := getenv("KD_TOKEN_TTL"); v != "" {
		d, err := time.ParseDuration(v)
		if err != nil {
			return Config{}, fmt.Errorf("KD_TOKEN_TTL 非法: %q: %v", v, err)
		}
		if d < time.Minute {
			return Config{}, fmt.Errorf("KD_TOKEN_TTL 非法: %q（必须不小于 1m）", v)
		}
		c.TokenTTL = d
	}
	if v := getenv("TZ"); v != "" {
		if _, err := time.LoadLocation(v); err != nil {
			return Config{}, fmt.Errorf("TZ 非法: %q: %v", v, err)
		}
		c.TZ = v
	}
	return c, nil
}

// DataDir 返回数据目录。
func (c Config) DataDir() string {
	return filepath.Join(c.Root, "data")
}

// DBPath 返回 SQLite 数据库文件路径。
func (c Config) DBPath() string {
	return filepath.Join(c.Root, "data", "keydock.db")
}
