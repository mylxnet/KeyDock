package backup

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSafeRelTable(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()

	if err := os.MkdirAll(filepath.Join(root, "a"), 0o755); err != nil {
		t.Fatal(err)
	}
	// 指向根外部的符号链接，以及指向根内部的符号链接。
	if err := os.Symlink(outside, filepath.Join(root, "escape")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(root, "a"), filepath.Join(root, "inside")); err != nil {
		t.Fatal(err)
	}

	valid := []string{"", ".", "backup", "a", "a/b", "a-b_c", "inside/b", "中文目录"}
	for _, rel := range valid {
		abs, err := SafeRel(root, rel)
		if err != nil {
			t.Errorf("SafeRel(%q) 应通过，实际错误: %v", rel, err)
			continue
		}
		if !filepath.IsAbs(abs) {
			t.Errorf("SafeRel(%q) 返回非绝对路径 %q", rel, abs)
		}
	}

	invalid := []string{
		"..", "../x", "a/../../x",
		"/etc", "/",
		`a\b`, `\`,
		":", "a:b",
		"a\x00b",
		strings.Repeat("a", maxSegmentLen+1),
		strings.Repeat("a", maxSegmentLen) + "/" + strings.Repeat("b", maxSegmentLen+1),
		strings.Repeat("a/", 200) + "x", // Clean 前超长，Clean 后也超出 255
		"data", "data/x", "Data/x", "DATA",
		"escape", "escape/x", // 符号链接越界
		// 指向 data 的符号链接也禁止。
	}
	for _, rel := range invalid {
		_, err := SafeRel(root, rel)
		if !errors.Is(err, ErrPathDenied) {
			t.Errorf("SafeRel(%q) 应返回 ErrPathDenied，实际 %v", rel, err)
		}
	}

	// 指向 data 的符号链接必须被拒绝。
	if err := os.MkdirAll(filepath.Join(root, "data"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(root, "data"), filepath.Join(root, "datalink")); err != nil {
		t.Fatal(err)
	}
	if _, err := SafeRel(root, "datalink"); !errors.Is(err, ErrPathDenied) {
		t.Errorf("指向 data 的符号链接应返回 ErrPathDenied，实际 %v", err)
	}
}

func TestSafeRelNonExistingRoot(t *testing.T) {
	root := filepath.Join(t.TempDir(), "not-yet-created")
	abs, err := SafeRel(root, "backup")
	if err != nil {
		t.Fatalf("根目录尚未创建时应允许，实际 %v", err)
	}
	want := filepath.Join(root, "backup")
	if abs != want {
		t.Fatalf("SafeRel = %q, want %q", abs, want)
	}
}
