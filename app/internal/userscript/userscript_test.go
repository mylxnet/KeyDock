package userscript

import (
	"bytes"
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

// TestRawEmbedded 校验编译期打包的脚本：首行生成注释、三个占位符保留、
// vendor 加密库与共享模块确实拼接进来了。
func TestRawEmbedded(t *testing.T) {
	raw := Raw()
	if len(raw) == 0 {
		t.Fatal("Raw() 返回空，油猴脚本未打包")
	}
	const markerPrefix = "// 由 scripts/gen_userscript.sh 生成，勿手改；"
	if !strings.HasPrefix(firstLine(raw), markerPrefix) {
		t.Fatalf("打包脚本首行应为生成注释，实际: %q", firstLine(raw))
	}

	for _, ph := range []string{VersionPlaceholder, PublicURLPlaceholder, HostPlaceholder} {
		if !bytes.Contains(raw, []byte(ph)) {
			t.Fatalf("打包脚本应保留占位符 %s", ph)
		}
	}

	// 元数据块与脚本主体都在。
	for _, want := range []string{
		"// ==UserScript==",
		"// ==/UserScript==",
		"// @name         密钥坞 KeyDock",
		"// ==== 来源：userscript/vendor/noble/noble.bundle.js ====",
		"// ==== 来源：userscript/crypto-pure.js ====",
		"// ==== 来源：app/web/shared/api.js ====",
		"// ==== 来源：app/web/shared/psl.js ====",
		"// ==== 来源：app/web/js/vault.js ====",
	} {
		if !bytes.Contains(raw, []byte(want)) {
			t.Fatalf("打包脚本缺少内容: %s", want)
		}
	}

	if bytes.Contains(raw, []byte("// __KEYDOCK_BUNDLED_MODULES__")) {
		t.Fatal("拼接占位行应被替换，不应残留")
	}

	// 元数据块必须出现在正文之前，服务端据此生成 /keydock.meta.js。
	if bytes.Index(raw, []byte("// ==/UserScript==")) > bytes.Index(raw, []byte("// ==== 来源：")) {
		t.Fatal("元数据块应位于拼接模块之前")
	}
}

func firstLine(b []byte) string {
	if i := bytes.IndexByte(b, '\n'); i >= 0 {
		return strings.TrimSpace(string(b[:i]))
	}
	return string(b)
}
