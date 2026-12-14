// Package userscript 负责打包油猴脚本模板并注入占位符。
package userscript

import (
	_ "embed"
	"net/url"
	"strings"
)

// 模板占位符。
const (
	PublicURLPlaceholder = "__KD_PUBLIC_URL__"
	HostPlaceholder      = "__KD_HOST__"
	VersionPlaceholder   = "__KD_VERSION__"
	NamePlaceholder      = "__KD_NAME__"
	NamespacePlaceholder = "__KD_NS__"
	FilePlaceholder      = "__KD_FILE__"
	MetaMatchPlaceholder = "__KD_META_MATCH__"
	LanModePlaceholder   = "__KD_LAN_MODE__"
)

// rawScript 为编译期打包的油猴脚本模板（含 vendor 加密库与共享模块）。
// 由 scripts/gen_userscript.sh 从 userscript/keydock.user.js 拼接生成（副本入库）。
//
//go:embed embed/keydock.user.js
var rawScript []byte

// pureCrypto 为管理后台在 HTTP 页面（无 crypto.subtle）下使用的纯 JS 加密后端，
// 内容等于 vendor/noble 束 + userscript/crypto-pure.js，同样由生成脚本产出。
//
//go:embed embed/crypto-pure.js
var pureCrypto []byte

// Raw 返回打包进二进制的油猴脚本模板；未打包（文件为空）时返回空切片。
func Raw() []byte {
	return rawScript
}

// PureCrypto 返回纯 JS 加密后端代码（内网 HTTP 后台使用）；为空表示未打包。
func PureCrypto() []byte {
	return pureCrypto
}

// Params 为脚本渲染参数。
type Params struct {
	BaseURL string   // 脚本访问的服务端地址（API_BASE 与下载/更新地址前缀）
	Version string   // 版本号
	LAN     bool     // 是否内网版（DESIGN 17.3）
	Match   []string // 内网版额外域名（KD_LAN_MATCH），仅 LAN 为真时生效
}

// 私网地址匹配正则：192.168/16、10/8、172.16/12 与回环。
// 公网版用它作 @exclude，内网版用它作 @include，两份脚本互不重叠。
const privateHostRegex = `(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|localhost|127\.0\.0\.1)`

// privateURLRegex 为私网地址的完整 URL 正则（含可选端口）。
const privateURLRegex = `/^https?:\/\/` + privateHostRegex + `(?::\d+)?\//`

// Render 将服务端地址、版本号与形态参数注入模板。
func Render(tmpl []byte, p Params) []byte {
	host := hostOf(p.BaseURL)
	s := string(tmpl)
	s = strings.ReplaceAll(s, PublicURLPlaceholder, p.BaseURL)
	s = strings.ReplaceAll(s, HostPlaceholder, host)
	s = strings.ReplaceAll(s, VersionPlaceholder, p.Version)
	s = strings.ReplaceAll(s, NamePlaceholder, scriptName(p.LAN))
	s = strings.ReplaceAll(s, NamespacePlaceholder, namespace(p.LAN))
	s = strings.ReplaceAll(s, FilePlaceholder, fileName(p.LAN))
	s = strings.ReplaceAll(s, MetaMatchPlaceholder, metaMatch(p))
	s = strings.ReplaceAll(s, LanModePlaceholder, boolLiteral(p.LAN))
	return []byte(s)
}

func scriptName(lan bool) string {
	if lan {
		return "密钥坞 KeyDock 内网版"
	}
	return "密钥坞 KeyDock"
}

func namespace(lan bool) string {
	if lan {
		return "keydock.lan"
	}
	return "keydock"
}

func fileName(lan bool) string {
	if lan {
		return "keydock.lan"
	}
	return "keydock"
}

func boolLiteral(v bool) string {
	if v {
		return "true"
	}
	return "false"
}

// metaMatch 生成元数据里的匹配规则行（每行自带 "// " 前缀，可直接替换占位行）。
func metaMatch(p Params) string {
	if !p.LAN {
		return "@match        *://*/*\n" +
			"// @exclude      " + privateURLRegex
	}

	lines := []string{
		"@include      " + privateURLRegex,
	}
	for _, m := range p.Match {
		m = strings.TrimSpace(m)
		if m == "" {
			continue
		}
		if !strings.Contains(m, "://") {
			m = "http://" + m
		}
		lines = append(lines, "// @include      "+strings.TrimSuffix(m, "/")+"/*")
	}
	return strings.Join(lines, "\n")
}

func hostOf(publicURL string) string {
	if u, err := url.Parse(publicURL); err == nil && u.Hostname() != "" {
		return u.Hostname()
	}
	return publicURL
}
