package blackbox

// S3-T02 /test-assist.js 路由（stage3_interfaces.md 第 4 节）：
// KD_TEST_PAGES=1 时返回 app/web/test-assist.js 内容；否则返回空内容（200、application/javascript、长度 0）。
// 经真实二进制 + 自签 HTTPS 验证，不看 app/web 下的脚本实现。

import (
	"io"
	"net/http"
	"strings"
	"testing"
)

// s3StartPagesServer 启动一台带 KD_TEST_PAGES 开关的服务器。
func s3StartPagesServer(t *testing.T, pages bool) *s2bServer {
	t.Helper()
	bin := buildKeydock(t, testVersion)
	root := testTempDir(t)
	override := map[string]string{"KD_ROOT": root, "KD_LOG_LEVEL": "WARN"}
	unset := []string{}
	if pages {
		override["KD_TEST_PAGES"] = "1"
	} else {
		unset = append(unset, "KD_TEST_PAGES")
	}
	base, client := startKeydockInDir(t, bin, "", override, unset...)
	return &s2bServer{base: base, client: client, root: root}
}

// getRaw 直接 GET，不附加 JSON 头与认证。
func (s *s2bServer) getRaw(t *testing.T, path string) s2bResp {
	t.Helper()
	resp, err := s.client.Get(s.base + path)
	if err != nil {
		t.Fatalf("GET %s 失败: %v", path, err)
	}
	defer func() { _ = resp.Body.Close() }()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("读取 %s 响应失败: %v", path, err)
	}
	return s2bResp{status: resp.StatusCode, header: resp.Header, body: data}
}

// TestS3T02TestAssistEnabled 开启时返回脚本内容，定义 window.KD_TEST 的三个测试密码。
func TestS3T02TestAssistEnabled(t *testing.T) {
	srv := s3StartPagesServer(t, true)

	r := srv.getRaw(t, "/test-assist.js")
	if r.status != http.StatusOK {
		t.Fatalf("KD_TEST_PAGES=1 时 GET /test-assist.js = %d，期望 200，体: %s", r.status, r.body)
	}
	ct := r.header.Get("Content-Type")
	if ct != "application/javascript" && ct != "application/javascript; charset=utf-8" {
		t.Errorf("Content-Type = %q，期望 application/javascript（可带 charset）", ct)
	}
	if len(r.body) == 0 {
		t.Fatalf("开启测试辅助时脚本长度应为正，实际为 0")
	}
	body := string(r.body)
	for _, marker := range []string{"window.KD_TEST", "KeyDock-Test-2026", "KeyDock-New-2026", "wrong-pass-0000"} {
		if !strings.Contains(body, marker) {
			t.Errorf("脚本内容缺少 %q，实际内容: %s", marker, body)
		}
	}
}

// TestS3T02TestAssistDisabled 关闭时（未设置 KD_TEST_PAGES）返回 200 + 空内容 + javascript 类型。
func TestS3T02TestAssistDisabled(t *testing.T) {
	srv := s3StartPagesServer(t, false)

	r := srv.getRaw(t, "/test-assist.js")
	if r.status != http.StatusOK {
		t.Fatalf("关闭测试辅助时 GET /test-assist.js = %d，期望 200（路由存在但空内容），体: %s", r.status, r.body)
	}
	ct := r.header.Get("Content-Type")
	if ct != "application/javascript" && ct != "application/javascript; charset=utf-8" {
		t.Errorf("关闭时 Content-Type = %q，期望 application/javascript（可带 charset）", ct)
	}
	if len(r.body) != 0 {
		t.Errorf("关闭时脚本长度 = %d，期望 0，内容: %q", len(r.body), string(r.body))
	}
	if cl := r.header.Get("Content-Length"); cl != "" && cl != "0" {
		t.Errorf("关闭时 Content-Length = %q，期望 0 或空", cl)
	}
}
