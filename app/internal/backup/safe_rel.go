package backup

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"strings"
)

// ErrPathDenied 表示相对路径非法或解析后越出根目录。
var ErrPathDenied = errors.New("backup: path denied")

// 路径长度限制（stage2d_interfaces.md 第 3 节）。
const (
	maxRelLen     = 255
	maxSegmentLen = 64
)

// SafeRel 校验相对路径 rel 并返回 root 下的绝对路径。
//
// 规则：必须为相对路径；filepath.Clean 后不得以 .. 开头、不得为绝对路径；
// 不得含 \、:、NUL；单段不超过 64 字符；总长（Clean 后）不超过 255；
// 解析符号链接（对已存在的部分）后仍须位于 root 内；
// 禁止 data 目录及其子目录（数据库所在）。
func SafeRel(root, rel string) (string, error) {
	if strings.ContainsRune(rel, 0) {
		return "", fmt.Errorf("%w: 路径含 NUL", ErrPathDenied)
	}
	if strings.ContainsAny(rel, `\:`) {
		return "", fmt.Errorf("%w: 路径不得含反斜杠或冒号", ErrPathDenied)
	}
	if filepath.IsAbs(rel) {
		return "", fmt.Errorf("%w: 必须是相对路径", ErrPathDenied)
	}

	clean := filepath.Clean(rel)
	if clean == "." {
		clean = ""
	}
	if clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("%w: 不得越出根目录", ErrPathDenied)
	}
	if len(clean) > maxRelLen {
		return "", fmt.Errorf("%w: 路径超过 %d 字符", ErrPathDenied, maxRelLen)
	}
	for _, seg := range strings.Split(clean, string(filepath.Separator)) {
		if seg == "" || seg == "." {
			continue
		}
		if len(seg) > maxSegmentLen {
			return "", fmt.Errorf("%w: 单段名称超过 %d 字符", ErrPathDenied, maxSegmentLen)
		}
	}
	if isDataPath(clean) {
		return "", fmt.Errorf("%w: 禁止使用 data 目录", ErrPathDenied)
	}

	absRoot, err := filepath.Abs(root)
	if err != nil {
		return "", fmt.Errorf("%w: 根目录非法: %v", ErrPathDenied, err)
	}
	abs := filepath.Join(absRoot, clean)

	// 解析已存在部分的符号链接，非存在部分保持原样。
	resolvedRoot, err := evalExisting(absRoot)
	if err != nil {
		return "", fmt.Errorf("%w: 解析根目录失败: %v", ErrPathDenied, err)
	}
	resolved, err := evalExisting(abs)
	if err != nil {
		return "", fmt.Errorf("%w: 解析路径失败: %v", ErrPathDenied, err)
	}
	relToRoot, err := filepath.Rel(resolvedRoot, resolved)
	if err != nil || relToRoot == ".." ||
		strings.HasPrefix(relToRoot, ".."+string(filepath.Separator)) || filepath.IsAbs(relToRoot) {
		return "", fmt.Errorf("%w: 符号链接解析后越出根目录", ErrPathDenied)
	}
	if isDataPath(filepath.Clean(relToRoot)) {
		return "", fmt.Errorf("%w: 符号链接指向 data 目录", ErrPathDenied)
	}
	return abs, nil
}

// isDataPath 报告 clean 是否指向 data 目录或其子目录（首段不区分大小写）。
func isDataPath(clean string) bool {
	if clean == "" || clean == "." {
		return false
	}
	first := strings.Split(clean, string(filepath.Separator))[0]
	return strings.EqualFold(first, "data")
}

// evalExisting 对 p 中已存在的部分执行 EvalSymlinks，把不存在的尾部原样接回。
func evalExisting(p string) (string, error) {
	cur := p
	var tail []string
	for {
		resolved, err := filepath.EvalSymlinks(cur)
		if err == nil {
			if len(tail) == 0 {
				return resolved, nil
			}
			parts := append([]string{resolved}, tail...)
			return filepath.Join(parts...), nil
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return "", err
		}
		tail = append([]string{filepath.Base(cur)}, tail...)
		cur = parent
	}
}
