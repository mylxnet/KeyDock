package backuppkg

// S2d-T01 SafeRel 路径校验（接口第 3 节全部规则 + 符号链接越界）。
// 只依据 stage2d_interfaces.md 第 3 节与 stage2d.md C2d-1，不看实现。

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"keydock/internal/backup"
)

// TestS2dT01SafeRelInvalid 覆盖接口第 3 节列出的全部非法写法。
func TestS2dT01SafeRelInvalid(t *testing.T) {
	root := filepath.Join(tempDir(t), "root")
	if err := os.MkdirAll(filepath.Join(root, "data"), 0o755); err != nil {
		t.Fatalf("建 root 失败: %v", err)
	}
	outside := tempDir(t)

	cases := []struct {
		name string
		rel  string
	}{
		{"上跳一级", ".."},
		{"上跳后回来", "a/../../x"},
		{"中间上跳越界", "backup/../../x"},
		{"绝对路径", "/etc"},
		{"根斜杠", "/"},
		{"反斜杠", `a\b`},
		{"纯反斜杠", `\`},
		{"冒号", "a:b"},
		{"Windows 盘符", "C:"},
		{"NUL 字节", "a\x00b"},
		{"data 目录本身", "data"},
		{"data 子目录", "data/x"},
		{"data 深层子目录", "data/a/b"},
		{"Clean 后为 data", "./data"},
		{"单段超长 65", strings.Repeat("a", 65)},
		{"总长超 255", strings.Repeat("a", 64) + "/" + strings.Repeat("b", 64) + "/" + strings.Repeat("c", 64) + "/" + strings.Repeat("d", 64)},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			abs, err := backup.SafeRel(root, c.rel)
			if err == nil {
				t.Fatalf("SafeRel(%q) = (%q,nil)，期望报错", c.rel, abs)
			}
			if abs != "" {
				t.Errorf("非法路径返回了 abs = %q，期望空", abs)
			}
		})
	}

	// 指向 root 外的符号链接（链接本身已存在）。
	if err := os.Symlink(outside, filepath.Join(root, "escape")); err != nil {
		t.Fatalf("创建越界符号链接失败: %v", err)
	}
	for _, rel := range []string{"escape", "escape/sub", "escape/../escape"} {
		if abs, err := backup.SafeRel(root, rel); err == nil {
			t.Errorf("SafeRel(%q) = (%q,nil)，期望因符号链接越界报错", rel, abs)
		}
	}

	// 指向 root 内目录的符号链接允许；不存在的尾部按 clean 结果判定。
	if err := os.MkdirAll(filepath.Join(root, "inner"), 0o755); err != nil {
		t.Fatalf("建 inner 失败: %v", err)
	}
	if err := os.Symlink(filepath.Join(root, "inner"), filepath.Join(root, "inlink")); err != nil {
		t.Fatalf("创建内部符号链接失败: %v", err)
	}
	if abs, err := backup.SafeRel(root, "inlink"); err != nil {
		t.Errorf("SafeRel(inlink) 内部链接应允许，实际 %v（abs=%q）", err, abs)
	}
}

// TestS2dT01SafeRelValid 合法相对路径：返回 root 内绝对路径。
func TestS2dT01SafeRelValid(t *testing.T) {
	root := filepath.Join(tempDir(t), "root")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatalf("建 root 失败: %v", err)
	}
	cleanRoot := filepath.Clean(root)

	cases := []struct {
		name string
		rel  string
		want string
	}{
		{"空表示根", "", cleanRoot},
		{"点表示根", ".", cleanRoot},
		{"单段", "backup", filepath.Join(cleanRoot, "backup")},
		{"多段", "a/b/c", filepath.Join(cleanRoot, "a", "b", "c")},
		{"含单点", "a/./b", filepath.Join(cleanRoot, "a", "b")},
		{"尾部斜杠", "a/b/", filepath.Join(cleanRoot, "a", "b")},
		{"64 字符单段", strings.Repeat("x", 64), filepath.Join(cleanRoot, strings.Repeat("x", 64))},
		{"总长 255", strings.Repeat("y", 63) + "/" + strings.Repeat("z", 63) + "/" + strings.Repeat("w", 63) + "/" + strings.Repeat("v", 63), filepath.Join(cleanRoot, strings.Repeat("y", 63), strings.Repeat("z", 63), strings.Repeat("w", 63), strings.Repeat("v", 63))},
		{"data 前缀但不同名", "database", filepath.Join(cleanRoot, "database")},
		{"backup 子目录", "backup/2026", filepath.Join(cleanRoot, "backup", "2026")},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			abs, err := backup.SafeRel(root, c.rel)
			if err != nil {
				t.Fatalf("SafeRel(%q) 报错: %v", c.rel, err)
			}
			if abs != c.want {
				t.Errorf("SafeRel(%q) = %q，期望 %q", c.rel, abs, c.want)
			}
			if !strings.HasPrefix(abs, cleanRoot) {
				t.Errorf("SafeRel(%q) = %q，不在 root %q 内", c.rel, abs, cleanRoot)
			}
		})
	}
}

// SafeRel 对不存在的深层路径也应正常返回（备份目录可尚未创建）。
func TestS2dT01SafeRelNotExist(t *testing.T) {
	root := filepath.Join(tempDir(t), "root")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatalf("建 root 失败: %v", err)
	}
	abs, err := backup.SafeRel(root, "nope/deeper")
	if err != nil {
		t.Fatalf("不存在的合法路径被拒: %v", err)
	}
	if abs != filepath.Join(root, "nope", "deeper") {
		t.Errorf("abs = %q", abs)
	}
}
