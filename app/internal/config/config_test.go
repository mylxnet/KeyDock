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
