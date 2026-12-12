package userscript

import (
	"bytes"
	"os"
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

// TestRawEmbedded 校验编译期打包的脚本非空，且与源脚本一致（仅多一行生成标记）。
func TestRawEmbedded(t *testing.T) {
	raw := Raw()
	if len(raw) == 0 {
		t.Fatal("Raw() 返回空，油猴脚本未打包")
	}
	if !bytes.HasPrefix(raw, []byte("// ==UserScript==")) {
		t.Fatalf("打包脚本首行应为油猴元数据块，实际: %q", firstLine(raw))
	}
	if !bytes.Contains(raw, []byte(VersionPlaceholder)) {
		t.Fatal("打包脚本应保留版本占位符")
	}

	src, err := os.ReadFile("../../../userscript/probe.user.js")
	if err != nil {
		t.Fatalf("读取源脚本失败: %v", err)
	}
	// 生成标记只允许出现一次，且去掉该行后须与源文件完全相同。
	const marker = "// 由 gen_userscript.sh 生成，勿手改"
	if n := bytes.Count(raw, []byte(marker)); n != 1 {
		t.Fatalf("生成标记出现 %d 次，want 1", n)
	}
	stripped := bytes.Replace(raw, []byte(marker+"\n"), nil, 1)
	if !bytes.Equal(stripped, src) {
		t.Fatalf("打包脚本与源脚本内容不一致（去掉生成标记后）: len=%d vs %d", len(stripped), len(src))
	}
}

func firstLine(b []byte) string {
	if i := bytes.IndexByte(b, '\n'); i >= 0 {
		return strings.TrimSpace(string(b[:i]))
	}
	return string(b)
}
