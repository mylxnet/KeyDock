package blackbox

// 阶段 2a 存储层黑盒测试（S2a-T01 ～ S2a-T04）。
// 只依据 doc/tasks/stage2a_interfaces.md 与 doc/PROJECT.md 第 4 节写断言，
// 不查看 app/ 下实现与编码 Agent 的单元测试。

import (
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	_ "modernc.org/sqlite"

	"keydock/internal/store"
)

// fakeClock 是可手动拨动的注入时钟，用于覆盖回拨、跨天与过期边界。
type fakeClock struct {
	t time.Time
}

func (c *fakeClock) Now() time.Time { return c.t }

func (c *fakeClock) Set(t time.Time) { c.t = t }

// openTestStore 在临时目录打开新库，测试结束自动关闭。
func openTestStore(t *testing.T, opt store.Options) *store.Store {
	t.Helper()
	path := filepath.Join(testTempDir(t), "keydock.db")
	s, err := store.OpenWith(path, opt)
	if err != nil {
		t.Fatalf("OpenWith 失败: %v", err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

// sqliteMasterNames 读取 sqlite_master 中指定类型的对象名。
func sqliteMasterNames(t *testing.T, dbPath, kind string) map[string]bool {
	t.Helper()
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("打开库文件失败: %v", err)
	}
	defer func() { _ = db.Close() }()

	rows, err := db.Query(`SELECT name FROM sqlite_master WHERE type = ?`, kind)
	if err != nil {
		t.Fatalf("查询 sqlite_master(%s) 失败: %v", kind, err)
	}
	defer func() { _ = rows.Close() }()

	names := make(map[string]bool)
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatalf("读取 sqlite_master 行失败: %v", err)
		}
		names[name] = true
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("遍历 sqlite_master 失败: %v", err)
	}
	return names
}

// tableColumns 返回 PRAGMA table_info 的列名集合。
func tableColumns(t *testing.T, db *sql.DB, table string) map[string]bool {
	t.Helper()
	rows, err := db.Query(`PRAGMA table_info(` + table + `)`)
	if err != nil {
		t.Fatalf("PRAGMA table_info(%s) 失败: %v", table, err)
	}
	defer func() { _ = rows.Close() }()

	cols := make(map[string]bool)
	for rows.Next() {
		var cid int
		var name, typ string
		var notNull int
		var dflt sql.NullString
		var pk int
		if err := rows.Scan(&cid, &name, &typ, &notNull, &dflt, &pk); err != nil {
			t.Fatalf("读取列信息失败: %v", err)
		}
		cols[name] = true
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("遍历列信息失败: %v", err)
	}
	return cols
}

// S2a-T01 新库：SchemaVersion=2，10 张表与 4 个索引齐全，字段与 PROJECT.md 第 4 节对应。
func TestS2aT01NewSchema(t *testing.T) {
	dir := testTempDir(t)
	path := filepath.Join(dir, "new.db")

	s, err := store.Open(path)
	if err != nil {
		t.Fatalf("Open 新库失败: %v", err)
	}
	ver, err := s.SchemaVersion()
	if err != nil {
		_ = s.Close()
		t.Fatalf("SchemaVersion 失败: %v", err)
	}
	if ver != 2 {
		_ = s.Close()
		t.Fatalf("新库 SchemaVersion=%d，期望 2", ver)
	}
	if err := s.Close(); err != nil {
		t.Fatalf("Close 失败: %v", err)
	}

	wantTables := []string{
		"vault", "items", "item_history", "groups", "never_save",
		"settings", "devices", "sessions", "unlock_log", "backups",
	}
	tables := sqliteMasterNames(t, path, "table")
	for _, name := range wantTables {
		if !tables[name] {
			t.Errorf("缺少表 %s", name)
		}
	}

	wantIndexes := []string{
		"idx_items_server_at", "idx_history_item", "idx_unlock_device", "idx_sessions_device",
	}
	indexes := sqliteMasterNames(t, path, "index")
	for _, name := range wantIndexes {
		if !indexes[name] {
			t.Errorf("缺少索引 %s", name)
		}
	}

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("打开库文件失败: %v", err)
	}
	defer func() { _ = db.Close() }()

	wantCols := map[string][]string{
		"vault": {"kdf_salt", "kdf_iter", "server_salt", "auth_hash", "wrapped_vk",
			"rk_salt", "rk_auth_hash", "wrapped_vk_rk", "vault_version", "schema_version", "created_at"},
		"items":        {"id", "cipher", "rev", "updated_at", "server_at", "deleted", "deleted_at"},
		"item_history": {"id", "item_id", "cipher", "rev", "updated_at", "replaced_at", "reason"},
		"groups":       {"id", "cipher", "sort", "updated_at", "server_at", "deleted"},
		"never_save":   {"id", "cipher", "server_at", "deleted"},
		"settings":     {"key", "value"},
		"devices":      {"id", "name", "kind", "first_at", "last_at", "last_ip"},
		"sessions":     {"token_hash", "device_id", "created_at", "expires_at"},
		"unlock_log":   {"id", "device_id", "at", "ip", "result"},
		"backups":      {"file", "kind", "size", "created_at"},
	}
	for table, cols := range wantCols {
		if !tables[table] {
			continue // 缺表已单独报错
		}
		got := tableColumns(t, db, table)
		for _, col := range cols {
			if !got[col] {
				t.Errorf("表 %s 缺少列 %s", table, col)
			}
		}
	}
}

// S2a-T01 schema 1 库：直接建阶段 1 的 vault/settings/schema_migrations 后 Open 应升级到 2 且数据保留。
func TestS2aT01MigrationFromSchema1(t *testing.T) {
	dir := testTempDir(t)
	path := filepath.Join(dir, "schema1.db")

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("创建 schema 1 库失败: %v", err)
	}
	stmts := []string{
		`CREATE TABLE vault(id INTEGER PRIMARY KEY CHECK(id=1), kdf_salt BLOB, kdf_iter INT,
			server_salt BLOB, auth_hash BLOB, wrapped_vk TEXT,
			rk_salt BLOB, rk_auth_hash BLOB, wrapped_vk_rk TEXT,
			vault_version INT, schema_version INT, created_at INT)`,
		`CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT)`,
		`CREATE TABLE schema_migrations(version INTEGER NOT NULL)`,
		`INSERT INTO schema_migrations(version) VALUES (1)`,
		`INSERT INTO settings(key, value) VALUES ('stage1_probe', 'kept')`,
	}
	for _, stmt := range stmts {
		if _, err := db.Exec(stmt); err != nil {
			_ = db.Close()
			t.Fatalf("构造 schema 1 库失败 (%s): %v", stmt, err)
		}
	}
	if err := db.Close(); err != nil {
		t.Fatalf("关闭 schema 1 库失败: %v", err)
	}

	s, err := store.Open(path)
	if err != nil {
		t.Fatalf("Open 升级 schema 1 库失败: %v", err)
	}
	ver, err := s.SchemaVersion()
	if err != nil {
		_ = s.Close()
		t.Fatalf("升级后 SchemaVersion 失败: %v", err)
	}
	if ver != 2 {
		_ = s.Close()
		t.Fatalf("升级后 SchemaVersion=%d，期望 2", ver)
	}
	val, ok, err := s.GetSetting("stage1_probe")
	if err != nil {
		_ = s.Close()
		t.Fatalf("读取升级前数据失败: %v", err)
	}
	if !ok || val != "kept" {
		_ = s.Close()
		t.Fatalf("升级后旧数据丢失: ok=%v value=%q", ok, val)
	}
	if err := s.Close(); err != nil {
		t.Fatalf("Close 失败: %v", err)
	}

	tables := sqliteMasterNames(t, path, "table")
	for _, name := range []string{"items", "item_history", "groups", "never_save", "devices", "sessions", "unlock_log", "backups"} {
		if !tables[name] {
			t.Errorf("升级后缺少表 %s", name)
		}
	}
}

// S2a-T01 重复 Open：版本恒为 2，已有数据保留。
func TestS2aT01ReopenIdempotent(t *testing.T) {
	path := filepath.Join(testTempDir(t), "idem.db")

	for i := 0; i < 3; i++ {
		s, err := store.Open(path)
		if err != nil {
			t.Fatalf("第 %d 次 Open 失败: %v", i+1, err)
		}
		if i == 0 {
			if err := s.SetSetting("probe", "v1"); err != nil {
				_ = s.Close()
				t.Fatalf("SetSetting 失败: %v", err)
			}
		}
		ver, err := s.SchemaVersion()
		if err != nil {
			_ = s.Close()
			t.Fatalf("第 %d 次 SchemaVersion 失败: %v", i+1, err)
		}
		if ver != 2 {
			_ = s.Close()
			t.Fatalf("第 %d 次 Open 后 SchemaVersion=%d，期望 2", i+1, ver)
		}
		if i > 0 {
			val, ok, err := s.GetSetting("probe")
			if err != nil || !ok || val != "v1" {
				_ = s.Close()
				t.Fatalf("第 %d 次 Open 后数据丢失: ok=%v val=%q err=%v", i+1, ok, val, err)
			}
		}
		if err := s.Close(); err != nil {
			t.Fatalf("第 %d 次 Close 失败: %v", i+1, err)
		}
	}
}

// S2a-T02 NextServerAt：时钟回拨、同毫秒连续 1000 次、重开库后都严格递增。
func TestS2aT02NextServerAt(t *testing.T) {
	path := filepath.Join(testTempDir(t), "cursor.db")
	base := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	clock := &fakeClock{t: base}

	s, err := store.OpenWith(path, store.Options{Now: clock.Now})
	if err != nil {
		t.Fatalf("OpenWith 失败: %v", err)
	}

	first, err := s.NextServerAt()
	if err != nil {
		_ = s.Close()
		t.Fatalf("首次 NextServerAt 失败: %v", err)
	}
	if want := base.UnixMilli(); first != want {
		_ = s.Close()
		t.Fatalf("首次 NextServerAt=%d，期望 %d", first, want)
	}

	// 时钟回拨一小时，游标仍应上次值 +1。
	clock.Set(base.Add(-time.Hour))
	second, err := s.NextServerAt()
	if err != nil {
		_ = s.Close()
		t.Fatalf("回拨后 NextServerAt 失败: %v", err)
	}
	if second != first+1 {
		_ = s.Close()
		t.Fatalf("时钟回拨后 NextServerAt=%d，期望 %d", second, first+1)
	}

	// 同一毫秒连续 1000 次，必须严格递增。
	prev := second
	for i := 0; i < 1000; i++ {
		v, err := s.NextServerAt()
		if err != nil {
			_ = s.Close()
			t.Fatalf("同毫秒第 %d 次 NextServerAt 失败: %v", i+1, err)
		}
		if v != prev+1 {
			_ = s.Close()
			t.Fatalf("同毫秒第 %d 次 NextServerAt=%d，期望 %d", i+1, v, prev+1)
		}
		prev = v
	}

	// 游标最后值应持久化在 settings 键 server_at_last。
	want := strconv.FormatInt(prev, 10)
	v, ok, err := s.GetSetting("server_at_last")
	if err != nil || !ok || v != want {
		t.Errorf("settings[server_at_last] = (%q,%v,%v)，期望 (%q,true,nil)", v, ok, err, want)
	}

	if err := s.Close(); err != nil {
		t.Fatalf("Close 失败: %v", err)
	}

	// 重新打开且时钟再次回拨，游标仍在上次值之后。
	clock.Set(base.Add(-2 * time.Hour))
	s2, err := store.OpenWith(path, store.Options{Now: clock.Now})
	if err != nil {
		t.Fatalf("重新 Open 失败: %v", err)
	}
	defer func() { _ = s2.Close() }()
	afterReopen, err := s2.NextServerAt()
	if err != nil {
		t.Fatalf("重开后 NextServerAt 失败: %v", err)
	}
	if afterReopen != prev+1 {
		t.Fatalf("重开后 NextServerAt=%d，期望 %d", afterReopen, prev+1)
	}
}

// S2a-T03 历史：首次写入无历史；连续 15 次只留最近 10 条；AddHistory 同样裁剪。
func TestS2aT03HistoryTrim(t *testing.T) {
	s := openTestStore(t, store.Options{})

	first, err := s.PutItemWithHistory(store.Item{ID: "i1", Cipher: "c0", Rev: 0}, nil, "edit")
	if err != nil {
		t.Fatalf("首次 PutItemWithHistory 失败: %v", err)
	}
	h, err := s.ListHistory("i1")
	if err != nil {
		t.Fatalf("首次 ListHistory 失败: %v", err)
	}
	if len(h) != 0 {
		t.Fatalf("首次写入应无历史，实际 %d 条", len(h))
	}

	cur := store.Item{ID: "i1", Cipher: "c0", Rev: 0, ServerAt: first}
	for rev := 1; rev <= 15; rev++ {
		old := cur
		next := store.Item{ID: "i1", Cipher: fmt.Sprintf("c%d", rev), Rev: int64(rev)}
		sat, err := s.PutItemWithHistory(next, &old, "edit")
		if err != nil {
			t.Fatalf("第 %d 次 PutItemWithHistory 失败: %v", rev, err)
		}
		next.ServerAt = sat
		cur = next
	}

	hist, err := s.ListHistory("i1")
	if err != nil {
		t.Fatalf("ListHistory 失败: %v", err)
	}
	if len(hist) != store.HistoryKeep {
		t.Fatalf("历史条数=%d，期望 %d", len(hist), store.HistoryKeep)
	}
	// 15 次写入产生 14 条旧版本，裁剪后应保留 rev 14..5，且 replaced_at 降序。
	for i, h := range hist {
		wantRev := int64(14 - i)
		if h.Rev != wantRev {
			t.Errorf("历史[%d].Rev=%d，期望 %d", i, h.Rev, wantRev)
		}
		if i > 0 && h.ReplacedAt > hist[i-1].ReplacedAt {
			t.Errorf("历史未按 replaced_at 降序: [%d]=%d > [%d]=%d", i, h.ReplacedAt, i-1, hist[i-1].ReplacedAt)
		}
		if h.ItemID != "i1" || h.Reason != "edit" {
			t.Errorf("历史[%d] item_id=%q reason=%q，期望 i1/edit", i, h.ItemID, h.Reason)
		}
	}

	// AddHistory 也裁剪到 10 条。
	if _, err := s.PutItemWithHistory(store.Item{ID: "h1", Cipher: "x", Rev: 1}, nil, "edit"); err != nil {
		t.Fatalf("创建 h1 失败: %v", err)
	}
	base := time.Date(2026, 12, 12, 12, 0, 0, 0, time.UTC)
	for i := 0; i < 12; i++ {
		err := s.AddHistory(store.HistoryEntry{
			ItemID:     "h1",
			Cipher:     fmt.Sprintf("hc%d", i),
			Rev:        int64(i),
			UpdatedAt:  base.UnixMilli() + int64(i),
			ReplacedAt: base.UnixMilli() + int64(i),
			Reason:     "import",
		})
		if err != nil {
			t.Fatalf("AddHistory 第 %d 条失败: %v", i, err)
		}
	}
	hh, err := s.ListHistory("h1")
	if err != nil {
		t.Fatalf("ListHistory(h1) 失败: %v", err)
	}
	if len(hh) != store.HistoryKeep {
		t.Fatalf("AddHistory 后条数=%d，期望 %d", len(hh), store.HistoryKeep)
	}
	if want := base.UnixMilli() + 11; hh[0].ReplacedAt != want {
		t.Errorf("保留的最新的 replaced_at=%d，期望 %d", hh[0].ReplacedAt, want)
	}
}

// S2a-T03 ItemsSince：server_at > since、升序、包含已删除；等于 since 不返回。
func TestS2aT03ItemsSince(t *testing.T) {
	s := openTestStore(t, store.Options{})

	satA, err := s.PutItemWithHistory(store.Item{ID: "a", Cipher: "ca", Rev: 1}, nil, "edit")
	if err != nil {
		t.Fatalf("写 a 失败: %v", err)
	}
	satB, err := s.PutItemWithHistory(store.Item{ID: "b", Cipher: "cb", Rev: 1}, nil, "edit")
	if err != nil {
		t.Fatalf("写 b 失败: %v", err)
	}
	satC, err := s.PutItemWithHistory(store.Item{ID: "c", Cipher: "cc", Rev: 1}, nil, "edit")
	if err != nil {
		t.Fatalf("写 c 失败: %v", err)
	}
	if !(satA < satB && satB < satC) {
		t.Fatalf("server_at 未严格递增: %d %d %d", satA, satB, satC)
	}

	// 等于 since 的条目不得返回；结果升序。
	got, err := s.ItemsSince(satA)
	if err != nil {
		t.Fatalf("ItemsSince(satA) 失败: %v", err)
	}
	if len(got) != 2 || got[0].ID != "b" || got[1].ID != "c" {
		t.Fatalf("ItemsSince(satA)=%v，期望 [b c]", ids(got))
	}
	got, err = s.ItemsSince(satC)
	if err != nil {
		t.Fatalf("ItemsSince(satC) 失败: %v", err)
	}
	if len(got) != 0 {
		t.Fatalf("ItemsSince(satC) 应为空，实际 %v", ids(got))
	}

	// 软删除 b 后，ItemsSince 仍应返回且标记 Deleted。
	oldB, err := s.GetItem("b")
	if err != nil {
		t.Fatalf("GetItem(b) 失败: %v", err)
	}
	delB := *oldB
	delB.Deleted = true
	delB.DeletedAt = time.Now().UnixMilli()
	if _, err := s.PutItemWithHistory(delB, oldB, "delete"); err != nil {
		t.Fatalf("删除 b 失败: %v", err)
	}
	got, err = s.ItemsSince(satA)
	if err != nil {
		t.Fatalf("删除后 ItemsSince 失败: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("删除后 ItemsSince 条数=%d，期望 2", len(got))
	}
	found := false
	for _, it := range got {
		if it.ID == "b" {
			found = true
			if !it.Deleted {
				t.Errorf("b 应为已删除状态")
			}
		}
	}
	if !found {
		t.Errorf("ItemsSince 未包含已删除条目 b: %v", ids(got))
	}
}

// S2a-T03 PurgeDeleted：89 天不删、90 天删除，并连带删除历史。
func TestS2aT03PurgeDeleted(t *testing.T) {
	base := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	clock := &fakeClock{t: base}
	s := openTestStore(t, store.Options{Now: clock.Now})

	if _, err := s.PutItemWithHistory(store.Item{ID: "alive", Cipher: "x", Rev: 1}, nil, "edit"); err != nil {
		t.Fatalf("写 alive 失败: %v", err)
	}

	mkDeleted := func(id string, deletedAt time.Time) {
		t.Helper()
		if _, err := s.PutItemWithHistory(store.Item{ID: id, Cipher: "v1", Rev: 1}, nil, "edit"); err != nil {
			t.Fatalf("写 %s 失败: %v", id, err)
		}
		old, err := s.GetItem(id)
		if err != nil {
			t.Fatalf("GetItem(%s) 失败: %v", id, err)
		}
		del := *old
		del.Deleted = true
		del.DeletedAt = deletedAt.UnixMilli()
		if _, err := s.PutItemWithHistory(del, old, "delete"); err != nil {
			t.Fatalf("删除 %s 失败: %v", id, err)
		}
	}

	mkDeleted("d89", base.Add(-89*24*time.Hour))
	mkDeleted("d90", base.Add(-90*24*time.Hour))

	n, err := s.PurgeDeleted(store.DeletedKeepDays)
	if err != nil {
		t.Fatalf("PurgeDeleted 失败: %v", err)
	}
	if n != 1 {
		t.Fatalf("PurgeDeleted 删除 %d 条，期望 1（仅 90 天那条）", n)
	}
	if _, err := s.GetItem("d90"); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("d90 应被彻底删除，GetItem err=%v", err)
	}
	if h, err := s.ListHistory("d90"); err != nil || len(h) != 0 {
		t.Errorf("d90 历史应被连带删除: len=%d err=%v", len(h), err)
	}
	if _, err := s.GetItem("d89"); err != nil {
		t.Errorf("d89（89 天）不应被删除: %v", err)
	}
	if _, err := s.GetItem("alive"); err != nil {
		t.Errorf("未删除条目不应受影响: %v", err)
	}

	// 再过一天，d89 满 90 天应被清除。
	clock.Set(base.Add(24 * time.Hour))
	n, err = s.PurgeDeleted(store.DeletedKeepDays)
	if err != nil {
		t.Fatalf("第二次 PurgeDeleted 失败: %v", err)
	}
	if n != 1 {
		t.Fatalf("第二次 PurgeDeleted 删除 %d 条，期望 1", n)
	}
	if _, err := s.GetItem("d89"); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("d89 满 90 天后应被删除，err=%v", err)
	}
}

// S2a-T03 错误语义：不会命中 ErrNotFound 与 ErrInvalid 混淆。
func TestS2aT03ItemErrors(t *testing.T) {
	s := openTestStore(t, store.Options{})

	if _, err := s.GetItem("missing"); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("GetItem(不存在) err=%v，期望 ErrNotFound", err)
	}
	if _, err := s.GetItem(""); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("GetItem(空 id) err=%v，期望 ErrInvalid", err)
	}
	if _, err := s.PutItemWithHistory(store.Item{ID: "", Cipher: "c", Rev: 1}, nil, "edit"); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("PutItemWithHistory(空 id) err=%v，期望 ErrInvalid", err)
	}
	if err := s.AddHistory(store.HistoryEntry{ItemID: "", Reason: "edit"}); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("AddHistory(空 item_id) err=%v，期望 ErrInvalid", err)
	}
	if err := s.AddHistory(store.HistoryEntry{ItemID: "x", Reason: ""}); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("AddHistory(空 reason) err=%v，期望 ErrInvalid", err)
	}
	if err := s.AddHistory(store.HistoryEntry{ItemID: "x", Reason: "bogus"}); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("AddHistory(非法 reason) err=%v，期望 ErrInvalid", err)
	}
}

func ids(items []store.Item) []string {
	out := make([]string, 0, len(items))
	for _, it := range items {
		out = append(out, it.ID)
	}
	return out
}

// S2a-T04 设备：TouchDevice 不覆盖名称、列表按 LastAt 降序、RenameDevice 校验。
func TestS2aT04Devices(t *testing.T) {
	base := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	s := openTestStore(t, store.Options{})

	if err := s.TouchDevice(store.Device{ID: "dev1", Name: "Alpha", Kind: "pc", LastIP: "10.0.0.1"}, base.UnixMilli()); err != nil {
		t.Fatalf("首次 TouchDevice 失败: %v", err)
	}
	d, err := s.GetDevice("dev1")
	if err != nil {
		t.Fatalf("GetDevice 失败: %v", err)
	}
	if d.Name != "Alpha" || d.FirstAt != base.UnixMilli() || d.LastAt != base.UnixMilli() {
		t.Fatalf("首次设备记录不符: %+v", d)
	}

	if err := s.TouchDevice(store.Device{ID: "dev1", Name: "Beta", Kind: "phone", LastIP: "10.0.0.2"}, base.UnixMilli()+5000); err != nil {
		t.Fatalf("再次 TouchDevice 失败: %v", err)
	}
	d, err = s.GetDevice("dev1")
	if err != nil {
		t.Fatalf("GetDevice 第二次失败: %v", err)
	}
	if d.Name != "Alpha" {
		t.Errorf("TouchDevice 覆盖了已有名称: %q，期望 Alpha", d.Name)
	}
	if d.LastAt != base.UnixMilli()+5000 {
		t.Errorf("LastAt=%d，期望 %d", d.LastAt, base.UnixMilli()+5000)
	}
	if d.LastIP != "10.0.0.2" {
		t.Errorf("LastIP=%q，期望 10.0.0.2", d.LastIP)
	}
	if d.FirstAt != base.UnixMilli() {
		t.Errorf("FirstAt 被修改: %d", d.FirstAt)
	}

	// 原 Name 为空时应补上。
	if err := s.TouchDevice(store.Device{ID: "dev2", Name: "", Kind: "pc"}, base.UnixMilli()); err != nil {
		t.Fatalf("dev2 首次 TouchDevice 失败: %v", err)
	}
	if err := s.TouchDevice(store.Device{ID: "dev2", Name: "Filled", Kind: "pc"}, base.UnixMilli()+1000); err != nil {
		t.Fatalf("dev2 第二次 TouchDevice 失败: %v", err)
	}
	d2, err := s.GetDevice("dev2")
	if err != nil {
		t.Fatalf("GetDevice(dev2) 失败: %v", err)
	}
	if d2.Name != "Filled" {
		t.Errorf("原 Name 为空时未更新: %q", d2.Name)
	}

	list, err := s.ListDevices()
	if err != nil {
		t.Fatalf("ListDevices 失败: %v", err)
	}
	if len(list) != 2 {
		t.Fatalf("设备数=%d，期望 2", len(list))
	}
	if list[0].ID != "dev1" || list[1].ID != "dev2" {
		t.Errorf("设备未按 LastAt 降序: %s,%s", list[0].ID, list[1].ID)
	}

	if _, err := s.GetDevice("nope"); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("GetDevice(不存在) err=%v，期望 ErrNotFound", err)
	}
	if err := s.RenameDevice("nope", "X"); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("RenameDevice(不存在) err=%v，期望 ErrNotFound", err)
	}
	if err := s.RenameDevice("dev1", ""); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("RenameDevice(空名) err=%v，期望 ErrInvalid", err)
	}
	if err := s.RenameDevice("dev1", strings.Repeat("a", 31)); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("RenameDevice(31 字符) err=%v，期望 ErrInvalid", err)
	}
	if err := s.RenameDevice("dev1", "   "); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("RenameDevice(纯空白) err=%v，期望 ErrInvalid", err)
	}
	if err := s.RenameDevice("dev1", "  Trimmed Name  "); err != nil {
		t.Fatalf("RenameDevice(正常) 失败: %v", err)
	}
	d, err = s.GetDevice("dev1")
	if err != nil {
		t.Fatalf("Rename 后 GetDevice 失败: %v", err)
	}
	if d.Name != "Trimmed Name" {
		t.Errorf("改名未去首尾空白: %q", d.Name)
	}
	if err := s.RenameDevice("dev1", strings.Repeat("b", 30)); err != nil {
		t.Errorf("RenameDevice(30 字符) 应成功: %v", err)
	}
}

// S2a-T04 解锁记录：120 条只留最近 100 条、按 at 降序、删除与非法参数。
func TestS2aT04Unlocks(t *testing.T) {
	base := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	s := openTestStore(t, store.Options{})

	for i := 0; i < 120; i++ {
		result := []string{"ok", "fail", "offline"}[i%3]
		if _, err := s.AddUnlock(store.UnlockLog{
			DeviceID: "dev1",
			At:       base.UnixMilli() + int64(i),
			IP:       fmt.Sprintf("10.0.0.%d", i%255),
			Result:   result,
		}); err != nil {
			t.Fatalf("AddUnlock 第 %d 条失败: %v", i, err)
		}
	}
	list, err := s.ListUnlocks("dev1")
	if err != nil {
		t.Fatalf("ListUnlocks 失败: %v", err)
	}
	if len(list) != store.UnlockKeep {
		t.Fatalf("解锁记录=%d，期望 %d", len(list), store.UnlockKeep)
	}
	if list[0].At != base.UnixMilli()+119 || list[len(list)-1].At != base.UnixMilli()+20 {
		t.Fatalf("裁剪结果不符: 首=%d 尾=%d", list[0].At, list[len(list)-1].At)
	}
	for i := 1; i < len(list); i++ {
		if list[i].At > list[i-1].At {
			t.Fatalf("ListUnlocks 未按 at 降序: [%d]=%d > [%d]=%d", i, list[i].At, i-1, list[i-1].At)
		}
	}

	if err := s.DeleteUnlock(list[0].ID); err != nil {
		t.Fatalf("DeleteUnlock 失败: %v", err)
	}
	list, err = s.ListUnlocks("dev1")
	if err != nil {
		t.Fatalf("删除后 ListUnlocks 失败: %v", err)
	}
	if len(list) != store.UnlockKeep-1 {
		t.Errorf("删除后条数=%d，期望 %d", len(list), store.UnlockKeep-1)
	}
	if err := s.DeleteUnlock(9999999); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("DeleteUnlock(不存在) err=%v，期望 ErrNotFound", err)
	}

	if _, err := s.AddUnlock(store.UnlockLog{DeviceID: "", At: base.UnixMilli(), Result: "ok"}); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("AddUnlock(空 device_id) err=%v，期望 ErrInvalid", err)
	}
	if _, err := s.AddUnlock(store.UnlockLog{DeviceID: "dev1", At: base.UnixMilli(), Result: "weird"}); !errors.Is(err, store.ErrInvalid) {
		t.Errorf("AddUnlock(非法 result) err=%v，期望 ErrInvalid", err)
	}
}

// S2a-T04 会话：过期判定、删除、按设备删除、全部删除、过期清理。
func TestS2aT04Sessions(t *testing.T) {
	base := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	clock := &fakeClock{t: base}
	s := openTestStore(t, store.Options{Now: clock.Now})

	valid := []byte("tok-valid")
	if err := s.PutSession(store.Session{TokenHash: valid, DeviceID: "dev1", CreatedAt: base.UnixMilli(), ExpiresAt: base.Add(time.Hour).UnixMilli()}); err != nil {
		t.Fatalf("PutSession(valid) 失败: %v", err)
	}
	got, err := s.GetSession(valid)
	if err != nil {
		t.Fatalf("GetSession(valid) 失败: %v", err)
	}
	if got.DeviceID != "dev1" || got.ExpiresAt != base.Add(time.Hour).UnixMilli() {
		t.Errorf("会话内容不符: %+v", got)
	}

	expired := []byte("tok-expired")
	if err := s.PutSession(store.Session{TokenHash: expired, DeviceID: "dev1", CreatedAt: base.UnixMilli(), ExpiresAt: base.UnixMilli()}); err != nil {
		t.Fatalf("PutSession(expired) 失败: %v", err)
	}
	if _, err := s.GetSession(expired); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("ExpiresAt=Now 应 ErrNotFound，err=%v", err)
	}

	// 时间推进到 valid 过期之后。
	clock.Set(base.Add(2 * time.Hour))
	if _, err := s.GetSession(valid); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("过期会话应 ErrNotFound，err=%v", err)
	}

	if err := s.DeleteSession(valid); err != nil {
		t.Fatalf("DeleteSession 失败: %v", err)
	}
	if _, err := s.GetSession(valid); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("删除后 GetSession err=%v，期望 ErrNotFound", err)
	}
	if _, err := s.GetSession([]byte("never")); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("不存在会话 err=%v，期望 ErrNotFound", err)
	}
}

// S2a-T04 按设备/全部删除会话与过期清理的返回值。
func TestS2aT04SessionBulkDelete(t *testing.T) {
	base := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	clock := &fakeClock{t: base}
	s := openTestStore(t, store.Options{Now: clock.Now})

	future := base.Add(time.Hour).UnixMilli()
	past := base.Add(-time.Hour).UnixMilli()
	put := func(name, dev string, exp int64) []byte {
		h := []byte(name)
		if err := s.PutSession(store.Session{TokenHash: h, DeviceID: dev, CreatedAt: base.UnixMilli(), ExpiresAt: exp}); err != nil {
			t.Fatalf("PutSession(%s) 失败: %v", name, err)
		}
		return h
	}

	put("a1", "dev1", future)
	put("a2", "dev1", future)
	put("b1", "dev2", future)
	put("exp1", "dev2", past)

	n, err := s.DeleteSessionsOfDevice("dev1")
	if err != nil {
		t.Fatalf("DeleteSessionsOfDevice 失败: %v", err)
	}
	if n != 2 {
		t.Errorf("DeleteSessionsOfDevice=%d，期望 2", n)
	}
	if _, err := s.GetSession([]byte("a1")); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("dev1 会话应被删除: %v", err)
	}
	if _, err := s.GetSession([]byte("b1")); err != nil {
		t.Errorf("dev2 会话不应被删除: %v", err)
	}

	n, err = s.PurgeExpiredSessions()
	if err != nil {
		t.Fatalf("PurgeExpiredSessions 失败: %v", err)
	}
	if n != 1 {
		t.Errorf("PurgeExpiredSessions=%d，期望 1", n)
	}
	if _, err := s.GetSession([]byte("b1")); err != nil {
		t.Errorf("未过期会话不应被清理: %v", err)
	}

	n, err = s.DeleteAllSessions()
	if err != nil {
		t.Fatalf("DeleteAllSessions 失败: %v", err)
	}
	if n != 1 {
		t.Errorf("DeleteAllSessions=%d，期望 1", n)
	}
	if _, err := s.GetSession([]byte("b1")); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("全部删除后仍可查到会话: %v", err)
	}
}

// S2a-T04 DeleteDevice：单事务删除设备、解锁记录与会话，不存在返回 ErrNotFound。
func TestS2aT04DeleteDevice(t *testing.T) {
	base := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	clock := &fakeClock{t: base}
	s := openTestStore(t, store.Options{Now: clock.Now})

	if err := s.TouchDevice(store.Device{ID: "dev1", Name: "Alpha", Kind: "pc"}, base.UnixMilli()); err != nil {
		t.Fatalf("TouchDevice 失败: %v", err)
	}
	for i := 0; i < 3; i++ {
		if _, err := s.AddUnlock(store.UnlockLog{DeviceID: "dev1", At: base.UnixMilli() + int64(i), Result: "ok"}); err != nil {
			t.Fatalf("AddUnlock 失败: %v", err)
		}
	}
	for i := 0; i < 2; i++ {
		h := []byte(fmt.Sprintf("sess-%d", i))
		if err := s.PutSession(store.Session{TokenHash: h, DeviceID: "dev1", CreatedAt: base.UnixMilli(), ExpiresAt: base.Add(time.Hour).UnixMilli()}); err != nil {
			t.Fatalf("PutSession 失败: %v", err)
		}
	}

	if err := s.DeleteDevice("dev1"); err != nil {
		t.Fatalf("DeleteDevice 失败: %v", err)
	}
	if _, err := s.GetDevice("dev1"); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("设备未删除: %v", err)
	}
	if list, err := s.ListUnlocks("dev1"); err != nil || len(list) != 0 {
		t.Errorf("解锁记录未连带删除: len=%d err=%v", len(list), err)
	}
	for i := 0; i < 2; i++ {
		h := []byte(fmt.Sprintf("sess-%d", i))
		if _, err := s.GetSession(h); !errors.Is(err, store.ErrNotFound) {
			t.Errorf("会话 sess-%d 未连带删除: %v", i, err)
		}
	}
	if err := s.DeleteDevice("dev1"); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("重复 DeleteDevice err=%v，期望 ErrNotFound", err)
	}
}
