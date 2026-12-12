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

// TestRawEmbedded 校验编译期打包的脚本非空，且首行生成注释之后与源脚本逐字节一致。
func TestRawEmbedded(t *testing.T) {
	raw := Raw()
	if len(raw) == 0 {
		t.Fatal("Raw() 返回空，油猴脚本未打包")
	}
	const marker = "// 由 scripts/gen_userscript.sh 生成，勿手改；源文件 userscript/probe.user.js"
	if firstLine(raw) != marker {
		t.Fatalf("打包脚本首行应为生成注释，实际: %q", firstLine(raw))
	}
	if !bytes.Contains(raw, []byte(VersionPlaceholder)) {
		t.Fatal("打包脚本应保留版本占位符")
	}

	src, err := os.ReadFile("../../../userscript/probe.user.js")
	if err != nil {
		t.Fatalf("读取源脚本失败: %v", err)
	}
	// 去掉首行生成注释（含换行）后须与源文件完全相同。
	stripped := bytes.TrimPrefix(raw, []byte(marker+"\n"))
	if !bytes.Equal(stripped, src) {
		t.Fatalf("打包脚本与源脚本内容不一致（去掉首行注释后）: len=%d vs %d", len(stripped), len(src))
	}
}

func firstLine(b []byte) string {
	if i := bytes.IndexByte(b, '\n'); i >= 0 {
		return strings.TrimSpace(string(b[:i]))
	}
	return string(b)
}
