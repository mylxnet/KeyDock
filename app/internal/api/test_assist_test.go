package api

import (
	"net/http"
	"strings"
	"testing"
	"testing/fstest"
)

// TestTestAssistSwitch 覆盖 C3-1：/test-assist.js 仅在 KD_TEST_PAGES=1 时返回内容。
func TestTestAssistSwitch(t *testing.T) {
	web := fstest.MapFS{
		"test-assist.js": &fstest.MapFile{Data: []byte("window.KD_TEST={password:'x'};")},
	}
	on := New(Deps{Version: "1.0.0", Web: web, TestPages: true})
	off := New(Deps{Version: "1.0.0", Web: web, TestPages: false})

	rec := do(t, on, http.MethodGet, "/test-assist.js", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("开启时状态码 = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/javascript") {
		t.Fatalf("开启时 Content-Type = %q", ct)
	}
	if body := rec.Body.String(); !strings.Contains(body, "KD_TEST") {
		t.Fatalf("开启时应返回脚本内容，实际 %q", body)
	}

	rec = do(t, off, http.MethodGet, "/test-assist.js", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("关闭时状态码 = %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/javascript") {
		t.Fatalf("关闭时 Content-Type = %q", ct)
	}
	if rec.Body.Len() != 0 {
		t.Fatalf("关闭时应返回空内容，实际长度 %d", rec.Body.Len())
	}
}
