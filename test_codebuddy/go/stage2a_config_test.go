package blackbox

// 阶段 2a 配置黑盒测试（S2a-T05）：三个新变量的默认值与非法值。

import (
	"strings"
	"testing"
	"time"

	"keydock/internal/config"
)

// S2a-T05 TestPages 默认 false，只接受 "" / "0" / "1"。
func TestS2aT05ConfigTestPages(t *testing.T) {
	for _, tc := range []struct {
		val  string
		want bool
	}{
		{"", false},
		{"0", false},
		{"1", true},
	} {
		cfg, err := config.Load(getenvFrom(map[string]string{"KD_TEST_PAGES": tc.val}))
		if err != nil {
			t.Fatalf("KD_TEST_PAGES=%q Load 失败: %v", tc.val, err)
		}
		if cfg.TestPages != tc.want {
			t.Errorf("KD_TEST_PAGES=%q TestPages=%v，期望 %v", tc.val, cfg.TestPages, tc.want)
		}
	}
	for _, bad := range []string{"2", "true", "yes", "on"} {
		_, err := config.Load(getenvFrom(map[string]string{"KD_TEST_PAGES": bad}))
		if err == nil {
			t.Errorf("KD_TEST_PAGES=%q 应报错", bad)
			continue
		}
		if !strings.Contains(err.Error(), "KD_TEST_PAGES") {
			t.Errorf("KD_TEST_PAGES=%q 错误信息未含变量名: %v", bad, err)
		}
	}
}

// S2a-T05 TokenTTL 默认 168h，≥ 1m。
func TestS2aT05ConfigTokenTTL(t *testing.T) {
	cfg, err := config.Load(getenvFrom(map[string]string{}))
	if err != nil {
		t.Fatalf("默认 Load 失败: %v", err)
	}
	if cfg.TokenTTL != 168*time.Hour {
		t.Errorf("TokenTTL 默认=%v，期望 168h", cfg.TokenTTL)
	}

	cfg, err = config.Load(getenvFrom(map[string]string{"KD_TOKEN_TTL": "1m"}))
	if err != nil {
		t.Fatalf("KD_TOKEN_TTL=1m Load 失败: %v", err)
	}
	if cfg.TokenTTL != time.Minute {
		t.Errorf("TokenTTL=%v，期望 1m", cfg.TokenTTL)
	}

	cfg, err = config.Load(getenvFrom(map[string]string{"KD_TOKEN_TTL": "24h"}))
	if err != nil {
		t.Fatalf("KD_TOKEN_TTL=24h Load 失败: %v", err)
	}
	if cfg.TokenTTL != 24*time.Hour {
		t.Errorf("TokenTTL=%v，期望 24h", cfg.TokenTTL)
	}

	for _, bad := range []string{"59s", "0s", "-1h", "abc", ""} {
		// 空串表示未设置，应回落到默认值而非报错。
		if bad == "" {
			continue
		}
		_, err := config.Load(getenvFrom(map[string]string{"KD_TOKEN_TTL": bad}))
		if err == nil {
			t.Errorf("KD_TOKEN_TTL=%q 应报错", bad)
			continue
		}
		if !strings.Contains(err.Error(), "KD_TOKEN_TTL") {
			t.Errorf("KD_TOKEN_TTL=%q 错误信息未含变量名: %v", bad, err)
		}
	}
}

// S2a-T05 TZ 默认 Asia/Shanghai，必须可被 time.LoadLocation 加载。
func TestS2aT05ConfigTZ(t *testing.T) {
	cfg, err := config.Load(getenvFrom(map[string]string{}))
	if err != nil {
		t.Fatalf("默认 Load 失败: %v", err)
	}
	if cfg.TZ != "Asia/Shanghai" {
		t.Errorf("TZ 默认=%q，期望 Asia/Shanghai", cfg.TZ)
	}

	cfg, err = config.Load(getenvFrom(map[string]string{"TZ": "UTC"}))
	if err != nil {
		t.Fatalf("TZ=UTC Load 失败: %v", err)
	}
	if cfg.TZ != "UTC" {
		t.Errorf("TZ=%q，期望 UTC", cfg.TZ)
	}

	for _, bad := range []string{"No/Such_Zone_KD", "Mars/Olympus"} {
		_, err := config.Load(getenvFrom(map[string]string{"TZ": bad}))
		if err == nil {
			t.Errorf("TZ=%q 应报错", bad)
			continue
		}
		if !strings.Contains(err.Error(), "TZ") {
			t.Errorf("TZ=%q 错误信息未含变量名: %v", bad, err)
		}
	}
}
