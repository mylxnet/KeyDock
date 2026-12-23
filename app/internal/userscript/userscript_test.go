package userscript

import (
	"bytes"
	"strings"
	"testing"
)

func TestRender(t *testing.T) {
	tmpl := []byte("url=__KD_PUBLIC_URL__ host=__KD_HOST__ ver=__KD_VERSION__ " +
		"name=__KD_NAME__ ns=__KD_NS__ file=__KD_FILE__ lan=__KD_LAN_MODE__\n// __KD_META_MATCH__")
	out := string(Render(tmpl, Params{BaseURL: "https://nas.example.com:10086", Version: "1.2.3"}))
	want := "url=https://nas.example.com:10086 host=nas.example.com ver=1.2.3 " +
		"name=密钥坞 KeyDock ns=keydock file=keydock lan=false\n" +
		"// @match        *://*/*"
	if out != want {
		t.Fatalf("Render = %q, want %q", out, want)
	}
	// 公网版不再排除私网段，公司内网 IP 页面也应触发。
	if strings.Contains(out, "@exclude") || strings.Contains(out, "@include") {
		t.Fatalf("公网版应全站匹配，不应再有 @include/@exclude：\n%s", out)
	}
}

// TestRenderLAN 校验内网版元数据：全站匹配、独立名称与存储文件。
func TestRenderLAN(t *testing.T) {
	tmpl := []byte("url=__KD_PUBLIC_URL__ host=__KD_HOST__ ver=__KD_VERSION__ " +
		"name=__KD_NAME__ ns=__KD_NS__ file=__KD_FILE__ lan=__KD_LAN_MODE__\n// __KD_META_MATCH__")
	out := string(Render(tmpl, Params{
		BaseURL: "http://192.168.31.19:20000",
		Version: "1.1.1",
		LAN:     true,
	}))

	for _, want := range []string{
		"url=http://192.168.31.19:20000 host=192.168.31.19 ver=1.1.1",
		"name=密钥坞 KeyDock 内网版 ns=keydock.lan file=keydock.lan lan=true",
		"// @match        *://*/*",
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("内网版渲染缺少内容 %q，实际:\n%s", want, out)
		}
	}
	if strings.Contains(out, "@include") || strings.Contains(out, "@exclude") {
		t.Fatalf("内网版应全站匹配，不应再有 @include/@exclude：\n%s", out)
	}
}

func TestRenderInvalidURL(t *testing.T) {
	tmpl := []byte("host=__KD_HOST__")
	out := string(Render(tmpl, Params{BaseURL: "not a url", Version: "0"}))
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

	for _, ph := range []string{
		VersionPlaceholder, PublicURLPlaceholder, HostPlaceholder,
		NamePlaceholder, NamespacePlaceholder, FilePlaceholder,
		MetaMatchPlaceholder, LanModePlaceholder,
	} {
		if !bytes.Contains(raw, []byte(ph)) {
			t.Fatalf("打包脚本应保留占位符 %s", ph)
		}
	}

	// 元数据块与脚本主体都在。
	for _, want := range []string{
		"// ==UserScript==",
		"// ==/UserScript==",
		"// @name         __KD_NAME__",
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
