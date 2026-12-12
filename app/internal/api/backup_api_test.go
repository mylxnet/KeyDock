package api

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"keydock/internal/store"
)

func newBackupEnv(t *testing.T) (*testEnv, string) {
	t.Helper()
	root := t.TempDir()
	clock := &testClock{t: time.Date(2026, 12, 12, 20, 0, 0, 0, time.UTC)}
	st, err := store.OpenWith(filepath.Join(root, "data", "keydock.db"), store.Options{Now: clock.Now})
	if err != nil {
		t.Fatalf("打开测试库失败: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	h := New(Deps{Version: "1.0.0", Store: st, Now: clock.Now, Root: root})
	return &testEnv{store: st, h: h, clock: clock}, root
}

func TestBackupSettingsValidationAndSave(t *testing.T) {
	e, root := newBackupEnv(t)
	token := e.initOK(t)
	hdr := e.authHeaders(token)

	rec := e.request(t, http.MethodGet, "/api/v1/settings/backup", nil, hdr)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET 设置 = %d %s", rec.Code, rec.Body.String())
	}
	var got backupSettingsResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Freq != "day" || got.Dir != "backup" || got.Keep != 30 || got.NextAt == 0 {
		t.Fatalf("默认设置不符: %+v", got)
	}

	cases := []struct {
		body map[string]any
		key  string
		code string
	}{
		{map[string]any{"freq": "bad"}, "backup.freq", "BAD_SETTING"},
		{map[string]any{"weekday": 0}, "backup.weekday", "BAD_SETTING"},
		{map[string]any{"monthday": 29}, "backup.monthday", "BAD_SETTING"},
		{map[string]any{"time": "24:00"}, "backup.time", "BAD_SETTING"},
		{map[string]any{"keep": 0}, "backup.keep", "BAD_SETTING"},
		{map[string]any{"keep": 366}, "backup.keep", "BAD_SETTING"},
		{map[string]any{"dir": "../x"}, "backup.dir", "PATH_DENIED"},
		{map[string]any{"dir": "data/x"}, "backup.dir", "PATH_DENIED"},
	}
	for _, tc := range cases {
		rec := e.request(t, http.MethodPut, "/api/v1/settings/backup", tc.body, hdr)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%v 状态码 = %d, want 400 (%s)", tc.body, rec.Code, rec.Body.String())
			continue
		}
		er := decodeErr(t, rec)
		if er.Error.Code != tc.code {
			t.Errorf("%v code = %s, want %s", tc.body, er.Error.Code, tc.code)
		}
		if !strings.Contains(er.Error.Message, tc.key) {
			t.Errorf("%v message 未含字段名 %s: %s", tc.body, tc.key, er.Error.Message)
		}
	}

	// 普通文件冒充目录 -> DIR_NOT_WRITABLE。
	if err := os.WriteFile(filepath.Join(root, "notdir"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	rec = e.request(t, http.MethodPut, "/api/v1/settings/backup", map[string]any{"dir": "notdir"}, hdr)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("不可写目录 = %d %s", rec.Code, rec.Body.String())
	}
	if er := decodeErr(t, rec); er.Error.Code != "DIR_NOT_WRITABLE" {
		t.Fatalf("不可写目录 code = %s", er.Error.Code)
	}

	// 合法保存（单事务）。
	body := map[string]any{"freq": "week", "weekday": 3, "monthday": 5, "time": "04:30", "keep": 7, "dir": "bk"}
	rec = e.request(t, http.MethodPut, "/api/v1/settings/backup", body, hdr)
	if rec.Code != http.StatusOK {
		t.Fatalf("保存设置 = %d %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Freq != "week" || got.Weekday != 3 || got.Monthday != 5 || got.Time != "04:30" || got.Keep != 7 || got.Dir != "bk" || got.NextAt == 0 {
		t.Fatalf("保存后的设置不符: %+v", got)
	}
	if fi, err := os.Stat(filepath.Join(root, "bk")); err != nil || !fi.IsDir() {
		t.Fatalf("保存 dir 时应创建目录: %v", err)
	}
}

func TestFSDirsAndMkdir(t *testing.T) {
	e, root := newBackupEnv(t)
	token := e.initOK(t)
	hdr := e.authHeaders(token)

	for _, d := range []string{"dirA", ".hidden", "data/x"} {
		if err := os.MkdirAll(filepath.Join(root, d), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, "file.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	rec := e.request(t, http.MethodGet, "/api/v1/fs/dirs", nil, hdr)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET dirs = %d %s", rec.Code, rec.Body.String())
	}
	var out fsDirsResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if out.Path != "" || out.Parent != "" {
		t.Fatalf("根目录 path/parent 不符: %+v", out)
	}
	names := map[string]fsDirEntry{}
	for _, d := range out.Dirs {
		names[d.Name] = d
	}
	if _, ok := names[".hidden"]; ok {
		t.Fatal("隐藏目录不应出现在列表")
	}
	if names["data"].Writable {
		t.Fatal("data 目录应显示 writable=false")
	}
	if !names["dirA"].Writable || names["dirA"].Path != "dirA" {
		t.Fatalf("dirA 条目不符: %+v", names["dirA"])
	}

	rec = e.request(t, http.MethodGet, "/api/v1/fs/dirs?path=../x", nil, hdr)
	if rec.Code != http.StatusBadRequest || decodeErr(t, rec).Error.Code != "PATH_DENIED" {
		t.Fatalf("越界 dirs = %d %s", rec.Code, rec.Body.String())
	}

	rec = e.request(t, http.MethodPost, "/api/v1/fs/mkdir", map[string]any{"path": "new/sub"}, hdr)
	if rec.Code != http.StatusOK {
		t.Fatalf("mkdir = %d %s", rec.Code, rec.Body.String())
	}
	rec = e.request(t, http.MethodPost, "/api/v1/fs/mkdir", map[string]any{"path": "new/sub"}, hdr)
	if rec.Code != http.StatusConflict || decodeErr(t, rec).Error.Code != "EXISTS" {
		t.Fatalf("重复 mkdir = %d %s", rec.Code, rec.Body.String())
	}
	rec = e.request(t, http.MethodPost, "/api/v1/fs/mkdir", map[string]any{"path": "data/new"}, hdr)
	if rec.Code != http.StatusBadRequest || decodeErr(t, rec).Error.Code != "PATH_DENIED" {
		t.Fatalf("data 下 mkdir = %d %s", rec.Code, rec.Body.String())
	}
}

func TestBackupsListManualDeleteDownload(t *testing.T) {
	e, root := newBackupEnv(t)
	token := e.initOK(t)
	hdr := e.authHeaders(token)

	rec := e.request(t, http.MethodPost, "/api/v1/backups", nil, hdr)
	if rec.Code != http.StatusCreated {
		t.Fatalf("手动备份 = %d %s", rec.Code, rec.Body.String())
	}
	var created struct {
		File string `json:"file"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	if !backupNamePattern.MatchString(created.File) {
		t.Fatalf("备份文件名非法: %q", created.File)
	}

	rec = e.request(t, http.MethodGet, "/api/v1/backups", nil, hdr)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET backups = %d %s", rec.Code, rec.Body.String())
	}
	var list []backupListItem
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].Name != created.File || list[0].Kind != "manual" || !list[0].Exists {
		t.Fatalf("备份列表不符: %+v", list)
	}

	rec = e.request(t, http.MethodGet, "/api/v1/backups/"+created.File+"/download", nil, hdr)
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "application/octet-stream" {
		t.Fatalf("下载 = %d %v", rec.Code, rec.Header())
	}
	if cd := rec.Header().Get("Content-Disposition"); !strings.Contains(cd, created.File) {
		t.Fatalf("Content-Disposition 不符: %q", cd)
	}

	// 文件名不合规。
	rec = e.request(t, http.MethodDelete, "/api/v1/backups/bad.db", nil, hdr)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("非法文件名删除 = %d", rec.Code)
	}
	// 不存在。
	rec = e.request(t, http.MethodDelete, "/api/v1/backups/keydock-manual-20200101-000000.db", nil, hdr)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("不存在备份删除 = %d", rec.Code)
	}

	// auto 不可删。
	autoName := "keydock-auto-20200101-000000.db"
	if err := os.WriteFile(filepath.Join(root, "backup", autoName), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := e.store.AddBackup("backup/"+autoName, "auto", 1, 1); err != nil {
		t.Fatal(err)
	}
	rec = e.request(t, http.MethodDelete, "/api/v1/backups/"+autoName, nil, hdr)
	if rec.Code != http.StatusConflict || decodeErr(t, rec).Error.Code != "AUTO_PROTECTED" {
		t.Fatalf("删除 auto = %d %s", rec.Code, rec.Body.String())
	}

	// 删除 manual 成功。
	rec = e.request(t, http.MethodDelete, "/api/v1/backups/"+created.File, nil, hdr)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("删除 manual = %d %s", rec.Code, rec.Body.String())
	}
	if _, err := os.Stat(filepath.Join(root, "backup", created.File)); !os.IsNotExist(err) {
		t.Fatalf("删除后文件仍存在: %v", err)
	}
}

func TestRestoreEndpoints(t *testing.T) {
	e, root := newBackupEnv(t)
	token := e.initOK(t)
	hdr := e.authHeaders(token)

	// 快照前 1 条，快照后新增 1 条。
	if _, err := e.store.PutItemWithHistory(store.Item{ID: "item_0001", Cipher: "c", Rev: 1, UpdatedAt: 1}, nil, "delete"); err != nil {
		t.Fatal(err)
	}
	name, err := e.h.(*handler).deps.Backup.Run("manual")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.store.PutItemWithHistory(store.Item{ID: "item_0002", Cipher: "c", Rev: 1, UpdatedAt: 1}, nil, "delete"); err != nil {
		t.Fatal(err)
	}
	backupPath := filepath.Join(root, "backup", name)

	// 恢复期间其他请求 503。
	hh := e.h.(*handler)
	hh.restoring.Store(true)
	rec := e.request(t, http.MethodGet, "/api/v1/devices", nil, hdr)
	hh.restoring.Store(false)
	if rec.Code != http.StatusServiceUnavailable || decodeErr(t, rec).Error.Code != "RESTORING" {
		t.Fatalf("恢复期间请求 = %d %s", rec.Code, rec.Body.String())
	}

	// rekey 进行中 -> 423。
	hh.rekeyMu.Lock()
	hh.rekey = &rekeyState{id: "x", expiresAt: e.clock.Now().Add(time.Hour).UnixMilli()}
	hh.rekeyMu.Unlock()
	rec = e.request(t, http.MethodPost, "/api/v1/backups/"+name+"/restore", nil, hdr)
	hh.rekeyMu.Lock()
	hh.rekey = nil
	hh.rekeyMu.Unlock()
	if rec.Code != http.StatusLocked || decodeErr(t, rec).Error.Code != "REKEY_IN_PROGRESS" {
		t.Fatalf("rekey 中恢复 = %d %s", rec.Code, rec.Body.String())
	}

	rec = e.request(t, http.MethodPost, "/api/v1/backups/"+name+"/restore", nil, hdr)
	if rec.Code != http.StatusOK {
		t.Fatalf("恢复 = %d %s", rec.Code, rec.Body.String())
	}
	var restored struct {
		RestoredFrom string `json:"restoredFrom"`
		PreRestore   string `json:"preRestore"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &restored); err != nil {
		t.Fatal(err)
	}
	if restored.RestoredFrom != name || !backupNamePattern.MatchString(restored.PreRestore) {
		t.Fatalf("恢复响应不符: %+v", restored)
	}
	if _, err := e.store.GetItem("item_0002"); err == nil {
		t.Fatal("恢复后 item_0002 应不存在")
	}
	if _, err := e.store.GetItem("item_0001"); err != nil {
		t.Fatalf("恢复后 item_0001 应存在: %v", err)
	}
	// 旧令牌失效。
	rec = e.request(t, http.MethodGet, "/api/v1/devices", nil, hdr)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("恢复后旧令牌 = %d, want 401", rec.Code)
	}
	// 列表包含 pre_restore。
	rec = e.request(t, http.MethodPost, "/api/v1/login",
		map[string]any{"authKey": b64(tAuthKey), "deviceName": "测试设备"},
		map[string]string{"X-KD-Device": tDeviceA})
	if rec.Code != http.StatusOK {
		t.Fatalf("恢复后登录 = %d %s", rec.Code, rec.Body.String())
	}
	var tr tokenResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &tr); err != nil {
		t.Fatal(err)
	}
	hdr = e.authHeaders(tr.Token)
	rec = e.request(t, http.MethodGet, "/api/v1/backups", nil, hdr)
	var list []backupListItem
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	foundPre := false
	for _, b := range list {
		if b.Kind == "pre_restore" && b.Name == restored.PreRestore {
			foundPre = true
		}
	}
	if !foundPre {
		t.Fatalf("恢复后列表应含 pre_restore: %+v", list)
	}

	// 上传随机字节 -> BAD_BACKUP，数据不变。
	rec = e.request(t, http.MethodPost, "/api/v1/restore/upload", []byte("not a backup"),
		map[string]string{"Authorization": "Bearer " + tr.Token, "X-KD-Device": tDeviceA, "Content-Type": "application/octet-stream"})
	if rec.Code != http.StatusBadRequest || decodeErr(t, rec).Error.Code != "BAD_BACKUP" {
		t.Fatalf("上传坏文件 = %d %s", rec.Code, rec.Body.String())
	}
	if _, err := e.store.GetItem("item_0001"); err != nil {
		t.Fatalf("上传坏文件后数据不应变化: %v", err)
	}

	// 上传合法备份 -> 200。
	data, err := os.ReadFile(backupPath)
	if err != nil {
		t.Fatal(err)
	}
	rec = e.request(t, http.MethodPost, "/api/v1/restore/upload", data,
		map[string]string{"Authorization": "Bearer " + tr.Token, "X-KD-Device": tDeviceA, "Content-Type": "application/octet-stream"})
	if rec.Code != http.StatusOK {
		t.Fatalf("上传合法备份 = %d %s", rec.Code, rec.Body.String())
	}
}
