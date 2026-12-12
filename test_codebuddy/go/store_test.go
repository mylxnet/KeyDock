package blackbox

import (
	"crypto/rand"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"keydock/internal/store"
)

// S0-T02 新建文件与目录：不存在的多级目录应被创建，库文件落地。
// 阶段 2a 起新库自动迁移到 schema 2，版本断言随之更新（S2a-T01 已专项覆盖）。
func TestStoreOpenCreatesFileAndDirs(t *testing.T) {
	dir := testTempDir(t)
	path := filepath.Join(dir, "nested", "deeper", "keydock.db")

	s, err := store.Open(path)
	if err != nil {
		t.Fatalf("Open 新建库失败: %v", err)
	}
	defer func() { _ = s.Close() }()

	if _, err := os.Stat(path); err != nil {
		t.Fatalf("库文件未创建: %v", err)
	}
	if fi, err := os.Stat(filepath.Dir(path)); err != nil || !fi.IsDir() {
		t.Fatalf("父目录未创建: stat=%v err=%v", fi, err)
	}
	if err := s.Ping(); err != nil {
		t.Errorf("Ping 失败: %v", err)
	}
	ver, err := s.SchemaVersion()
	if err != nil {
		t.Fatalf("SchemaVersion 失败: %v", err)
	}
	if ver != 2 {
		t.Errorf("SchemaVersion = %d，期望 2", ver)
	}
}

// S0-T02 重复 Open 幂等：关闭后再次打开仍是同一个库，版本不变。
func TestStoreOpenIdempotent(t *testing.T) {
	dir := testTempDir(t)
	path := filepath.Join(dir, "data", "keydock.db")

	for i := 0; i < 3; i++ {
		s, err := store.Open(path)
		if err != nil {
			t.Fatalf("第 %d 次 Open 失败: %v", i+1, err)
		}
		ver, err := s.SchemaVersion()
		if err != nil {
			_ = s.Close()
			t.Fatalf("第 %d 次 SchemaVersion 失败: %v", i+1, err)
		}
		if ver != 2 {
			_ = s.Close()
			t.Fatalf("第 %d 次 SchemaVersion = %d，期望 2", i+1, ver)
		}
		if err := s.Ping(); err != nil {
			_ = s.Close()
			t.Fatalf("第 %d 次 Ping 失败: %v", i+1, err)
		}
		if err := s.Close(); err != nil {
			t.Fatalf("第 %d 次 Close 失败: %v", i+1, err)
		}
	}
}

// S0-T02 阶段 0 表结构：必须建出 schema_migrations、vault、settings，
// 且 vault/settings 的字段与 PROJECT.md 第 4 节一致。黑盒条件下用 sqlite3 只读查询库文件。
func TestStoreSchemaTables(t *testing.T) {
	if _, err := exec.LookPath("sqlite3"); err != nil {
		t.Skipf("环境缺少 sqlite3 命令，无法核对表结构: %v", err)
	}

	dir := testTempDir(t)
	path := filepath.Join(dir, "data", "keydock.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatalf("Open 失败: %v", err)
	}
	defer func() { _ = s.Close() }()

	tables := sqliteQuery(t, path, "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;")
	for _, want := range []string{"schema_migrations", "vault", "settings"} {
		if !containsLine(tables, want) {
			t.Errorf("缺少表 %q，实际表: %v", want, strings.Fields(tables))
		}
	}

	wantVault := []string{
		"id", "kdf_salt", "kdf_iter", "server_salt", "auth_hash", "wrapped_vk",
		"rk_salt", "rk_auth_hash", "wrapped_vk_rk", "vault_version", "schema_version", "created_at",
	}
	gotVault := sqliteQuery(t, path, "SELECT name FROM pragma_table_info('vault');")
	for _, want := range wantVault {
		if !containsLine(gotVault, want) {
			t.Errorf("vault 表缺少字段 %q，实际字段: %v", want, strings.Fields(gotVault))
		}
	}

	gotSettings := sqliteQuery(t, path, "SELECT name FROM pragma_table_info('settings');")
	for _, want := range []string{"key", "value"} {
		if !containsLine(gotSettings, want) {
			t.Errorf("settings 表缺少字段 %q，实际字段: %v", want, strings.Fields(gotSettings))
		}
	}

	// 接口第 2 节要求启用 WAL；journal_mode 写入库头，可被新连接读到。
	if mode := strings.TrimSpace(sqliteQuery(t, path, "PRAGMA journal_mode;")); !strings.EqualFold(mode, "wal") {
		t.Errorf("journal_mode = %q，期望 wal", mode)
	}
}

// sqliteQuery 以只读方式执行查询并返回按行拼接的结果。
func sqliteQuery(t *testing.T, dbPath, query string) string {
	t.Helper()
	out, err := exec.Command("sqlite3", dbPath, query).CombinedOutput()
	if err != nil {
		t.Fatalf("sqlite3 查询失败: %v，输出: %s", err, out)
	}
	return string(out)
}

func containsLine(output, want string) bool {
	for _, line := range strings.Split(output, "\n") {
		if strings.TrimSpace(line) == want {
			return true
		}
	}
	return false
}
func TestStoreOpenCorruptFile(t *testing.T) {
	dir := testTempDir(t)
	path := filepath.Join(dir, "corrupt.db")

	junk := make([]byte, 8192)
	if _, err := rand.Read(junk); err != nil {
		t.Fatalf("生成随机字节失败: %v", err)
	}
	writeFile(t, path, junk)

	s, err := store.Open(path)
	if err == nil {
		_ = s.Close()
		t.Fatal("损坏库文件 Open 应返回错误，实际为 nil")
	}
	if !errors.Is(err, store.ErrCorrupt) {
		t.Errorf("Open 错误应为 ErrCorrupt，实际: %v（errors.Is 不成立）", err)
	}
}
