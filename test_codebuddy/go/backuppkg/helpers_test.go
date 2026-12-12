package backuppkg

// 阶段 2d 包级黑盒测试公共辅助（S2d-T01 ～ S2d-T03）。
// 只依据 doc/tasks/stage2d_interfaces.md 第 2、3 节与 doc/PROJECT.md 第 4、6.6、14 节，
// 不查看 app/ 下实现与编码 Agent 的单元测试。
// 这里只调用接口约定的导出函数：backup.New / Run / Prune / NextAt / Tick 与 SafeRel。

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"keydock/internal/store"
)

// tempDir 在 $HOME/build/keydock-test/tmp 下建临时目录，测试结束时删除。
func tempDir(t *testing.T) string {
	t.Helper()
	base := os.Getenv("KD_TEST_TMP")
	if base == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			home = os.TempDir()
		}
		base = filepath.Join(home, "build", "keydock-test", "tmp")
	}
	if err := os.MkdirAll(base, 0o755); err != nil {
		t.Fatalf("创建测试临时根目录失败: %v", err)
	}
	dir, err := os.MkdirTemp(base, "bk-")
	if err != nil {
		t.Fatalf("创建临时目录失败: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	return dir
}

// shanghai 返回 Asia/Shanghai 时区；容器缺少 tzdata 时退回固定 +08:00。
func shanghai(t *testing.T) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		t.Logf("LoadLocation(Asia/Shanghai) 失败（%v），改用固定 +08:00", err)
		return time.FixedZone("CST", 8*3600)
	}
	return loc
}

// openStore 在 dir/data/keydock.db 打开一个真实库，测试结束关闭。
func openStore(t *testing.T, dir string) (*store.Store, string) {
	t.Helper()
	path := filepath.Join(dir, "data", "keydock.db")
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("创建 data 目录失败: %v", err)
	}
	st, err := store.Open(path)
	if err != nil {
		t.Fatalf("store.Open 失败: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st, path
}

// setBackupSettings 按接口第 1 节的键名写入备份设置。
func setBackupSettings(t *testing.T, st *store.Store, kv map[string]string) {
	t.Helper()
	if err := st.SetSettings(kv); err != nil {
		t.Fatalf("写入备份设置失败: %v", err)
	}
}

// queryInt 直接查库取单个整数。
func queryInt(t *testing.T, path, q string, args ...any) int {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库失败: %v", err)
	}
	defer func() { _ = db.Close() }()
	var n int
	if err := db.QueryRow(q, args...).Scan(&n); err != nil {
		t.Fatalf("查询 %q 失败: %v", q, err)
	}
	return n
}

// queryString 直接查库取单个字符串。
func queryString(t *testing.T, path, q string, args ...any) string {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库失败: %v", err)
	}
	defer func() { _ = db.Close() }()
	var s string
	if err := db.QueryRow(q, args...).Scan(&s); err != nil {
		t.Fatalf("查询 %q 失败: %v", q, err)
	}
	return s
}

// getSetting 读设置，缺失返回 ok=false。
func getSetting(t *testing.T, st *store.Store, key string) (string, bool) {
	t.Helper()
	v, ok, err := st.GetSetting(key)
	if err != nil {
		t.Fatalf("读取设置 %s 失败: %v", key, err)
	}
	return v, ok
}

// mustOpen 打开一个只读用途的 sql.DB（测试进程直接查库）。
func mustOpen(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库失败: %v", err)
	}
	return db
}

// countFilePattern 统计目录下匹配后缀的文件数。
func countFiles(t *testing.T, dir, suffix string) int {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return 0
		}
		t.Fatalf("读取目录 %s 失败: %v", dir, err)
	}
	n := 0
	for _, e := range entries {
		if !e.IsDir() && filepath.Ext(e.Name()) == suffix {
			n++
		}
	}
	return n
}
