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
)

// rawScript 为编译期打包的油猴脚本模板（含 vendor 加密库与共享模块）。
// 由 scripts/gen_userscript.sh 从 userscript/keydock.user.js 拼接生成（副本入库）。
//
//go:embed embed/keydock.user.js
var rawScript []byte

// Raw 返回打包进二进制的油猴脚本模板；未打包（文件为空）时返回空切片。
func Raw() []byte {
	return rawScript
}

// Render 将 PublicURL、主机名与版本号注入模板。
func Render(tmpl []byte, publicURL, version string) []byte {
	host := hostOf(publicURL)
	s := string(tmpl)
	s = strings.ReplaceAll(s, PublicURLPlaceholder, publicURL)
	s = strings.ReplaceAll(s, HostPlaceholder, host)
	s = strings.ReplaceAll(s, VersionPlaceholder, version)
	return []byte(s)
}

func hostOf(publicURL string) string {
	if u, err := url.Parse(publicURL); err == nil && u.Hostname() != "" {
		return u.Hostname()
	}
	return publicURL
}
