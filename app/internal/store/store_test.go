package store

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestOpenCreatesFileAndSchema(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "nested", "deeper", "keydock.db")

	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open 失败: %v", err)
	}
	defer s.Close()

	if _, err := os.Stat(path); err != nil {
		t.Fatalf("数据库文件未创建: %v", err)
	}
	if v, err := s.SchemaVersion(); err != nil || v != 1 {
		t.Fatalf("SchemaVersion = %d, err=%v, want 1", v, err)
	}
	if err := s.Ping(); err != nil {
		t.Fatalf("Ping 失败: %v", err)
	}
	inited, err := s.Inited()
	if err != nil {
		t.Fatalf("Inited 失败: %v", err)
	}
	if inited {
		t.Fatal("新库不应为已初始化")
	}

	// 三张表都应存在。
	for _, name := range []string{"schema_migrations", "vault", "settings"} {
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?`, name).Scan(&n); err != nil {
			t.Fatalf("查询表 %s 失败: %v", name, err)
		}
		if n != 1 {
			t.Fatalf("表 %s 不存在", name)
		}
	}
}

func TestOpenIdempotent(t *testing.T) {
	path := filepath.Join(t.TempDir(), "keydock.db")

	s1, err := Open(path)
	if err != nil {
		t.Fatalf("第一次 Open 失败: %v", err)
	}
	if err := s1.Close(); err != nil {
		t.Fatalf("Close 失败: %v", err)
	}

	s2, err := Open(path)
	if err != nil {
		t.Fatalf("第二次 Open 失败: %v", err)
	}
	defer s2.Close()
	if v, err := s2.SchemaVersion(); err != nil || v != 1 {
		t.Fatalf("重复打开后 SchemaVersion = %d, err=%v", v, err)
	}
}

func TestOpenCorrupt(t *testing.T) {
	path := filepath.Join(t.TempDir(), "corrupt.db")
	if err := os.WriteFile(path, []byte("this is definitely not a sqlite database file, just random bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := Open(path)
	if err == nil {
		t.Fatal("损坏文件应返回错误")
	}
	if !errors.Is(err, ErrCorrupt) {
		t.Fatalf("错误应为 ErrCorrupt，实际: %v", err)
	}
}
