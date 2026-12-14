package config

import (
	"strings"
	"testing"
	"time"
)

// envMap 把 map 包装成 getenv。
func envMap(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestLoadDefaults(t *testing.T) {
	c, err := Load(envMap(nil))
	if err != nil {
		t.Fatalf("Load 默认值失败: %v", err)
	}
	if c.Root != "/kd" || c.Listen != ":10086" {
		t.Fatalf("默认 Root/Listen 不符: %+v", c)
	}
	if c.CertFile != "/certs/fullchain.pem" || c.KeyFile != "/certs/privkey.pem" {
		t.Fatalf("默认证书路径不符: %+v", c)
	}
	if c.PublicURL != "https://nas.example.com:10086" {
		t.Fatalf("默认 PublicURL 不符: %q", c.PublicURL)
	}
	if c.LogLevel != "INFO" {
		t.Fatalf("默认 LogLevel 不符: %q", c.LogLevel)
	}
	if c.CertCheck != 6*time.Hour {
		t.Fatalf("默认 CertCheck 不符: %v", c.CertCheck)
	}
	if c.TestPages {
		t.Fatal("默认 TestPages 应为 false")
	}
	if c.TokenTTL != 168*time.Hour {
		t.Fatalf("默认 TokenTTL 不符: %v", c.TokenTTL)
	}
	if c.TZ != "Asia/Shanghai" {
		t.Fatalf("默认 TZ 不符: %q", c.TZ)
	}
	if c.LanEnabled() {
		t.Fatal("默认不启用内网通道")
	}
	if c.LanTTL != 2160*time.Hour {
		t.Fatalf("默认 LanTTL 不符: %v", c.LanTTL)
	}
	if !c.LanDownloadOnlyPrivate {
		t.Fatal("内网版脚本默认只允许私网来源下载")
	}
	if len(c.LanMatch) != 0 {
		t.Fatalf("默认 LanMatch 应为空: %v", c.LanMatch)
	}
}

func TestLoadOverrides(t *testing.T) {
	env := envMap(map[string]string{
		"KD_ROOT":       "/tmp/kd",
		"KD_LISTEN":     "127.0.0.1:18086",
		"KD_CERT":       "/tmp/c.pem",
		"KD_KEY":        "/tmp/k.pem",
		"KD_PUBLIC_URL": "https://example.com:8443",
		"KD_LOG_LEVEL":  "debug",
		"KD_CERT_CHECK": "2s",
		"KD_TEST_PAGES": "1",
		"KD_TOKEN_TTL":  "2h",
		"TZ":            "UTC",
	})
	c, err := Load(env)
	if err != nil {
		t.Fatalf("Load 覆盖失败: %v", err)
	}
	if c.Root != "/tmp/kd" || c.Listen != "127.0.0.1:18086" {
		t.Fatalf("Root/Listen 覆盖不符: %+v", c)
	}
	if c.CertFile != "/tmp/c.pem" || c.KeyFile != "/tmp/k.pem" {
		t.Fatalf("证书路径覆盖不符: %+v", c)
	}
	if c.PublicURL != "https://example.com:8443" {
		t.Fatalf("PublicURL 覆盖不符: %q", c.PublicURL)
	}
	if c.LogLevel != "DEBUG" {
		t.Fatalf("LogLevel 应统一大写，实际 %q", c.LogLevel)
	}
	if c.CertCheck != 2*time.Second {
		t.Fatalf("CertCheck 覆盖不符: %v", c.CertCheck)
	}
	if !c.TestPages {
		t.Fatal("TestPages 覆盖未生效")
	}
	if c.TokenTTL != 2*time.Hour {
		t.Fatalf("TokenTTL 覆盖不符: %v", c.TokenTTL)
	}
	if c.TZ != "UTC" {
		t.Fatalf("TZ 覆盖不符: %q", c.TZ)
	}
}

func TestLoadTestPages(t *testing.T) {
	cases := map[string]bool{"": false, "0": false, "1": true}
	for v, want := range cases {
		c, err := Load(envMap(map[string]string{"KD_TEST_PAGES": v}))
		if err != nil {
			t.Fatalf("KD_TEST_PAGES=%q 不应报错: %v", v, err)
		}
		if c.TestPages != want {
			t.Fatalf("KD_TEST_PAGES=%q 得到 %v, want %v", v, c.TestPages, want)
		}
	}
	for _, v := range []string{"2", "true", "yes", " 1"} {
		_, err := Load(envMap(map[string]string{"KD_TEST_PAGES": v}))
		if err == nil {
			t.Fatalf("非法 KD_TEST_PAGES=%q 应报错", v)
		}
		if !strings.Contains(err.Error(), "KD_TEST_PAGES") {
			t.Fatalf("错误信息应含 KD_TEST_PAGES: %v", err)
		}
	}
}

func TestLoadTokenTTL(t *testing.T) {
	for _, v := range []string{"1m", "168h", "90s"} {
		c, err := Load(envMap(map[string]string{"KD_TOKEN_TTL": v}))
		if err != nil {
			t.Fatalf("KD_TOKEN_TTL=%q 不应报错: %v", v, err)
		}
		if c.TokenTTL <= 0 {
			t.Fatalf("KD_TOKEN_TTL=%q 结果非法: %v", v, c.TokenTTL)
		}
	}
	for _, v := range []string{"59s", "0s", "-5m", "abc"} {
		_, err := Load(envMap(map[string]string{"KD_TOKEN_TTL": v}))
		if err == nil {
			t.Fatalf("非法 KD_TOKEN_TTL=%q 应报错", v)
		}
		if !strings.Contains(err.Error(), "KD_TOKEN_TTL") {
			t.Fatalf("错误信息应含 KD_TOKEN_TTL: %v", err)
		}
	}
}

func TestLoadTZ(t *testing.T) {
	if _, err := Load(envMap(map[string]string{"TZ": "No/Such_Zone"})); err == nil {
		t.Fatal("非法 TZ 应报错")
	} else if !strings.Contains(err.Error(), "TZ") {
		t.Fatalf("错误信息应含 TZ: %v", err)
	}
}

func TestLoadInvalidLogLevel(t *testing.T) {
	_, err := Load(envMap(map[string]string{"KD_LOG_LEVEL": "TRACE"}))
	if err == nil {
		t.Fatal("非法 LogLevel 应返回错误")
	}
	if !strings.Contains(err.Error(), "KD_LOG_LEVEL") {
		t.Fatalf("错误信息应含变量名 KD_LOG_LEVEL: %v", err)
	}
}

func TestLoadInvalidCertCheck(t *testing.T) {
	for _, v := range []string{"abc", "-1s", "0s"} {
		_, err := Load(envMap(map[string]string{"KD_CERT_CHECK": v}))
		if err == nil {
			t.Fatalf("非法 CertCheck %q 应返回错误", v)
		}
		if !strings.Contains(err.Error(), "KD_CERT_CHECK") {
			t.Fatalf("错误信息应含变量名 KD_CERT_CHECK: %v", err)
		}
	}
}

func TestDataDirAndDBPath(t *testing.T) {
	c := Config{Root: "/x/y"}
	if got, want := c.DataDir(), "/x/y/data"; got != want {
		t.Fatalf("DataDir = %q, want %q", got, want)
	}
	if got, want := c.DBPath(), "/x/y/data/keydock.db"; got != want {
		t.Fatalf("DBPath = %q, want %q", got, want)
	}
}

// TestLoadLanOptions 校验内网通道配置项：监听、TTL、下载限制与附加域名。
func TestLoadLanOptions(t *testing.T) {
	c, err := Load(envMap(map[string]string{
		"KD_LAN_LISTEN":                ":10087",
		"KD_LAN_TTL":                   "720h",
		"KD_LAN_DOWNLOAD_ONLY_PRIVATE": "0",
		"KD_LAN_MATCH":                 "nas.lan, kd.home.lan ,",
	}))
	if err != nil {
		t.Fatalf("Load 内网配置失败: %v", err)
	}
	if !c.LanEnabled() || c.LanListen != ":10087" {
		t.Fatalf("LanListen 不符: %+v", c)
	}
	if c.LanTTL != 720*time.Hour {
		t.Fatalf("LanTTL = %v, want 720h", c.LanTTL)
	}
	if c.LanDownloadOnlyPrivate {
		t.Fatal("KD_LAN_DOWNLOAD_ONLY_PRIVATE=0 应关闭下载限制")
	}
	if len(c.LanMatch) != 2 || c.LanMatch[0] != "nas.lan" || c.LanMatch[1] != "kd.home.lan" {
		t.Fatalf("LanMatch = %v", c.LanMatch)
	}
}

func TestLoadInvalidLanOptions(t *testing.T) {
	cases := []struct{ key, val string }{
		{"KD_LAN_TTL", "abc"},
		{"KD_LAN_TTL", "0s"},
		{"KD_LAN_DOWNLOAD_ONLY_PRIVATE", "yes"},
	}
	for _, c := range cases {
		_, err := Load(envMap(map[string]string{c.key: c.val}))
		if err == nil {
			t.Fatalf("非法 %s=%q 应返回错误", c.key, c.val)
		}
		if !strings.Contains(err.Error(), c.key) {
			t.Fatalf("错误信息应含变量名 %s: %v", c.key, err)
		}
	}
}

// TestLoadLanSamePort 校验内网端口不能与 HTTPS 端口相同（同一端口无法同时承载两种协议）。
func TestLoadLanSamePort(t *testing.T) {
	_, err := Load(envMap(map[string]string{"KD_LAN_LISTEN": ":10086"}))
	if err == nil {
		t.Fatal("内网端口与 KD_LISTEN 相同时应返回错误")
	}
	if !strings.Contains(err.Error(), "KD_LAN_LISTEN") || !strings.Contains(err.Error(), "10086") {
		t.Fatalf("错误信息应说明端口冲突: %v", err)
	}

	c, err := Load(envMap(map[string]string{"KD_LAN_LISTEN": ":10087"}))
	if err != nil {
		t.Fatalf("不同端口应通过: %v", err)
	}
	if c.LanListen != ":10087" {
		t.Fatalf("LanListen = %q", c.LanListen)
	}

	// 自定义 HTTPS 端口时按端口比较，而不是按整串。
	_, err = Load(envMap(map[string]string{"KD_LISTEN": "0.0.0.0:18086", "KD_LAN_LISTEN": ":18086"}))
	if err == nil {
		t.Fatal("写法不同但端口相同时应返回错误")
	}
}
