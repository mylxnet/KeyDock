// Package userscript 负责探针脚本的查找与占位符注入。
package userscript

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

// 模板占位符。
const (
	PublicURLPlaceholder = "__KD_PUBLIC_URL__"
	HostPlaceholder      = "__KD_HOST__"
	VersionPlaceholder   = "__KD_VERSION__"
)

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

// Find 按候选路径查找探针模板，返回内容与命中的路径。
// 候选顺序：当前目录 userscript/probe.user.js、可执行文件同目录 probe.user.js、
// /usr/share/keydock/probe.user.js（容器内位置）。
func Find() ([]byte, string, error) {
	paths := candidatePaths()
	var tried []string
	for _, p := range paths {
		tried = append(tried, p)
		data, err := os.ReadFile(p)
		if err == nil {
			return data, p, nil
		}
	}
	return nil, "", fmt.Errorf("userscript: 未找到探针模板（尝试过 %s）", strings.Join(tried, ", "))
}

func candidatePaths() []string {
	paths := []string{filepath.Join("userscript", "probe.user.js")}
	if exe, err := os.Executable(); err == nil {
		paths = append(paths, filepath.Join(filepath.Dir(exe), "probe.user.js"))
	}
	paths = append(paths, filepath.Join(string(filepath.Separator), "usr", "share", "keydock", "probe.user.js"))
	return paths
}
