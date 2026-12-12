package blackbox

// 阶段 2a 启动清理黑盒测试（C2a-8 / 接口第 3 节）：
// 用测试构造的库预置过期令牌与 91 天前软删除的条目，启动二进制后应被清除并写 INFO 日志。

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"keydock/internal/store"
)

// S2a-T08 启动清理：过期会话与满 90 天的已删除条目被清除，历史连带删除，日志有 INFO 记录。
func TestS2aT08StartupCleanup(t *testing.T) {
	bin := buildKeydock(t, "9.9.9-test")
	root := testTempDir(t)
	dataDir := filepath.Join(root, "data")
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		t.Fatalf("创建数据目录失败: %v", err)
	}
	dbPath := filepath.Join(dataDir, "keydock.db")

	now := time.Now()
	s, err := store.Open(dbPath)
	if err != nil {
		t.Fatalf("预置库 Open 失败: %v", err)
	}

	// 一个已过期、一个仍有效的会话。
	if err := s.PutSession(store.Session{
		TokenHash: []byte("expired-token"), DeviceID: "dev1",
		CreatedAt: now.Add(-48 * time.Hour).UnixMilli(),
		ExpiresAt: now.Add(-time.Hour).UnixMilli(),
	}); err != nil {
		t.Fatalf("写入过期会话失败: %v", err)
	}
	if err := s.PutSession(store.Session{
		TokenHash: []byte("valid-token"), DeviceID: "dev1",
		CreatedAt: now.UnixMilli(),
		ExpiresAt: now.Add(time.Hour).UnixMilli(),
	}); err != nil {
		t.Fatalf("写入有效会话失败: %v", err)
	}

	// 一个 91 天前软删除的条目（带历史），一个正常条目。
	if _, err := s.PutItemWithHistory(store.Item{ID: "old", Cipher: "c1", Rev: 1, UpdatedAt: now.UnixMilli()}, nil, "edit"); err != nil {
		t.Fatalf("写入 old 失败: %v", err)
	}
	prev, err := s.GetItem("old")
	if err != nil {
		t.Fatalf("GetItem(old) 失败: %v", err)
	}
	del := *prev
	del.Deleted = true
	del.DeletedAt = now.Add(-91 * 24 * time.Hour).UnixMilli()
	if _, err := s.PutItemWithHistory(del, prev, "delete"); err != nil {
		t.Fatalf("软删除 old 失败: %v", err)
	}
	if _, err := s.PutItemWithHistory(store.Item{ID: "fresh", Cipher: "c2", Rev: 1, UpdatedAt: now.UnixMilli()}, nil, "edit"); err != nil {
		t.Fatalf("写入 fresh 失败: %v", err)
	}
	if err := s.Close(); err != nil {
		t.Fatalf("关闭预置库失败: %v", err)
	}

	startKeydockInDir(t, bin, "", map[string]string{
		"KD_ROOT":      root,
		"KD_LOG_LEVEL": "INFO",
	})

	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("打开库文件失败: %v", err)
	}
	defer func() { _ = db.Close() }()

	var expiredCount, validCount int
	if err := db.QueryRow(`SELECT COUNT(*) FROM sessions WHERE expires_at <= ?`, now.UnixMilli()).Scan(&expiredCount); err != nil {
		t.Fatalf("统计过期会话失败: %v", err)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM sessions WHERE expires_at > ?`, now.UnixMilli()).Scan(&validCount); err != nil {
		t.Fatalf("统计有效会话失败: %v", err)
	}
	if expiredCount != 0 {
		t.Errorf("启动后仍有过期会话 %d 条，期望 0", expiredCount)
	}
	if validCount != 1 {
		t.Errorf("启动后有效会话=%d 条，期望 1（不应误删）", validCount)
	}

	var oldItems, freshItems, oldHistory int
	if err := db.QueryRow(`SELECT COUNT(*) FROM items WHERE id = 'old'`).Scan(&oldItems); err != nil {
		t.Fatalf("统计 old 条目失败: %v", err)
	}
	if oldItems != 0 {
		t.Errorf("满 90 天的已删除条目仍存在（%d 条），期望 0", oldItems)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM items WHERE id = 'fresh'`).Scan(&freshItems); err != nil {
		t.Fatalf("统计 fresh 条目失败: %v", err)
	}
	if freshItems != 1 {
		t.Errorf("正常条目 fresh 被误删，实际 %d 条，期望 1", freshItems)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM item_history WHERE item_id = 'old'`).Scan(&oldHistory); err != nil {
		t.Fatalf("统计 old 历史失败: %v", err)
	}
	if oldHistory != 0 {
		t.Errorf("old 的历史未连带删除，仍有 %d 条", oldHistory)
	}

	// 启动清理应留下 INFO 日志。
	logDir := filepath.Join(dataDir, "logs")
	entries, err := os.ReadDir(logDir)
	if err != nil {
		t.Fatalf("读取日志目录失败: %v", err)
	}
	combined := ""
	for _, e := range entries {
		if e.IsDir() || !strings.HasPrefix(e.Name(), "keydock-") || !strings.HasSuffix(e.Name(), ".log") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(logDir, e.Name()))
		if err != nil {
			t.Fatalf("读取日志 %s 失败: %v", e.Name(), err)
		}
		combined += string(data)
	}
	if !strings.Contains(combined, "启动清理") {
		t.Errorf("日志中未出现启动清理记录，实际内容: %s", combined)
	}
	if !strings.Contains(combined, "INFO") {
		t.Errorf("启动清理未以 INFO 级别记录，实际内容: %s", combined)
	}
}
