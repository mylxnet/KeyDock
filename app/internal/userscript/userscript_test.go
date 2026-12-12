package userscript

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRender(t *testing.T) {
	tmpl := []byte("url=__KD_PUBLIC_URL__ host=__KD_HOST__ ver=__KD_VERSION__")
	out := string(Render(tmpl, "https://nas.example.com:10086", "1.2.3"))
	want := "url=https://nas.example.com:10086 host=nas.example.com ver=1.2.3"
	if out != want {
		t.Fatalf("Render = %q, want %q", out, want)
	}
}

func TestRenderInvalidURL(t *testing.T) {
	tmpl := []byte("host=__KD_HOST__")
	out := string(Render(tmpl, "not a url", "0"))
	if out != "host=not a url" {
		t.Fatalf("非法 URL 时应回退原值，实际 %q", out)
	}
}

// withTempCWD 切换工作目录并在测试结束后恢复。
func withTempCWD(t *testing.T) {
	t.Helper()
	old, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(old) })
}

func TestFindInCWD(t *testing.T) {
	withTempCWD(t)
	if err := os.MkdirAll("userscript", 0o755); err != nil {
		t.Fatal(err)
	}
	want := []byte("// probe")
	if err := os.WriteFile(filepath.Join("userscript", "probe.user.js"), want, 0o644); err != nil {
		t.Fatal(err)
	}
	data, path, err := Find()
	if err != nil {
		t.Fatalf("Find 失败: %v", err)
	}
	if string(data) != string(want) {
		t.Fatalf("Find 内容不符: %q", string(data))
	}
	if !strings.HasSuffix(path, filepath.Join("userscript", "probe.user.js")) {
		t.Fatalf("Find 路径不符: %q", path)
	}
}
