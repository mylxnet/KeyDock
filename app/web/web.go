// Package web 使用 go:embed 打包后台静态占位页。
package web

import "embed"

// FS 为后台静态文件集合。
//
//go:embed index.html app.css app.js icon.svg shared
var FS embed.FS
