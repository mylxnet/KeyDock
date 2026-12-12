package blackbox

// S2d-T05 目录浏览、创建目录与备份列表/删除/下载（接口第 3、4 节）。
// 只依据 stage2d_interfaces.md 与 stage2d.md C2d-5/C2d-6。

import (
	"bytes"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"
)

func TestS2dT05DirsListing(t *testing.T) {
	srv := s2dNewServer(t)
	_, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(301), 0x31)

	for _, d := range []string{"alpha", "alpha/sub", "beta", "zeta", ".hidden"} {
		if err := os.MkdirAll(filepath.Join(srv.root, filepath.FromSlash(d)), 0o755); err != nil {
			t.Fatalf("建目录 %s 失败: %v", d, err)
		}
	}
	// 文件不得出现在列表里。
	if err := os.WriteFile(filepath.Join(srv.root, "file.txt"), []byte("x"), 0o644); err != nil {
		t.Fatalf("写文件失败: %v", err)
	}

	out, r := srv.listDirs(t, sess, "")
	if r.status != http.StatusOK {
		t.Fatalf("GET /fs/dirs = %d，期望 200，体: %s", r.status, r.body)
	}
	if out.Path != "" && out.Path != "/" && out.Path != "." {
		t.Errorf("根目录 path = %q，期望空或 /", out.Path)
	}

	names := make([]string, 0, len(out.Dirs))
	writable := map[string]bool{}
	for _, d := range out.Dirs {
		names = append(names, d.Name)
		writable[d.Name] = d.Writable
		if strings.HasPrefix(d.Name, ".") {
			t.Errorf("列出的目录含以 . 开头的 %q", d.Name)
		}
		if d.Name == "file.txt" {
			t.Errorf("目录列表包含普通文件 file.txt")
		}
		if d.Path == "" {
			t.Errorf("目录 %q 的 path 为空", d.Name)
		}
	}
	if !sort.StringsAreSorted(names) {
		t.Errorf("目录未按名称升序：%v", names)
	}
	for _, want := range []string{"alpha", "beta", "zeta", "data"} {
		if !containsStr(names, want) {
			t.Errorf("根目录列表缺少 %q，实际 %v", want, names)
		}
	}
	if w, ok := writable["data"]; ok && w {
		t.Errorf("data 目录 writable = true，期望 false（数据库所在）")
	}
	for _, name := range []string{"alpha", "beta"} {
		if w, ok := writable[name]; !ok || !w {
			t.Errorf("%s 目录 writable = %v（存在=%v），期望 true", name, w, ok)
		}
	}

	// 子目录：path 正确，parent 指回上一级。
	sub, r := srv.listDirs(t, sess, "alpha")
	if r.status != http.StatusOK {
		t.Fatalf("GET /fs/dirs?path=alpha = %d，期望 200，体: %s", r.status, r.body)
	}
	if sub.Path != "alpha" {
		t.Errorf("path = %q，期望 alpha", sub.Path)
	}
	if len(sub.Dirs) != 1 || sub.Dirs[0].Name != "sub" || sub.Dirs[0].Path != "alpha/sub" {
		t.Errorf("alpha 子目录列表 = %+v，期望唯一 sub（path=alpha/sub）", sub.Dirs)
	}
	if sub.Parent != "" && sub.Parent != "/" && sub.Parent != "." {
		t.Errorf("alpha 的 parent = %q，期望根", sub.Parent)
	}
}

func TestS2dT05DirsInvalidPath(t *testing.T) {
	srv := s2dNewServer(t)
	_, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(310), 0x32)

	outside := testTempDir(t)
	if err := os.Symlink(outside, filepath.Join(srv.root, "escape")); err != nil {
		t.Fatalf("创建越界符号链接失败: %v", err)
	}

	for _, p := range []string{"..", "../x", "a/../../x", "/etc", `a\b`, "a:b", "escape", "escape/sub", "data"} {
		_, r := srv.listDirs(t, sess, p)
		if r.status != http.StatusBadRequest {
			t.Errorf("path=%q: GET /fs/dirs = %d，期望 400，体: %s", p, r.status, r.body)
			continue
		}
		if code := s2bErrorCode(t, r); code != "PATH_DENIED" {
			t.Errorf("path=%q: code = %s，期望 PATH_DENIED", p, code)
		}
	}
}

func TestS2dT05Mkdir(t *testing.T) {
	srv := s2dNewServer(t)
	_, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(320), 0x33)

	r := srv.mkdir(t, sess, "newdir")
	if r.status != http.StatusOK {
		t.Fatalf("mkdir newdir = %d，期望 200，体: %s", r.status, r.body)
	}
	var out struct {
		Path string `json:"path"`
	}
	s2bDecode(t, r, &out)
	if out.Path != "newdir" {
		t.Errorf("mkdir 返回 path = %q，期望 newdir", out.Path)
	}
	if fi, err := os.Stat(filepath.Join(srv.root, "newdir")); err != nil || !fi.IsDir() {
		t.Errorf("newdir 未创建: %v", err)
	}

	// 多级创建。
	if r := srv.mkdir(t, sess, "n1/n2/n3"); r.status != http.StatusOK {
		t.Fatalf("mkdir 多级 = %d，期望 200，体: %s", r.status, r.body)
	}
	if fi, err := os.Stat(filepath.Join(srv.root, "n1", "n2", "n3")); err != nil || !fi.IsDir() {
		t.Errorf("多级目录未创建: %v", err)
	}

	// 已存在 → 409 EXISTS。
	r = srv.mkdir(t, sess, "newdir")
	if r.status != http.StatusConflict {
		t.Fatalf("mkdir 已存在 = %d，期望 409，体: %s", r.status, r.body)
	}
	if code := s2bErrorCode(t, r); code != "EXISTS" {
		t.Errorf("code = %s，期望 EXISTS", code)
	}

	// 非法路径 → 400 PATH_DENIED，且不得在 root 之外创建目录。
	for _, p := range []string{"..", "../evil", "/tmp/evil-kd", `a\b`, "a:b", "data/kd", ""} {
		r := srv.mkdir(t, sess, p)
		if r.status != http.StatusBadRequest {
			t.Errorf("mkdir %q = %d，期望 400，体: %s", p, r.status, r.body)
			continue
		}
		if code := s2bErrorCode(t, r); code != "PATH_DENIED" {
			t.Errorf("mkdir %q: code = %s，期望 PATH_DENIED", p, code)
		}
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(srv.root), "evil")); err == nil {
		t.Errorf("mkdir ../evil 在 root 外创建了目录")
	}
}

func TestS2dT05BackupsListAndDelete(t *testing.T) {
	srv := s2dNewServer(t)
	_, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(330), 0x34)

	first := srv.makeBackup(t, sess)
	if !s2dNamePattern(t, first) || !strings.HasPrefix(first, "keydock-manual-") {
		t.Errorf("手动备份文件名 = %q，不符合 keydock-manual-*.db", first)
	}
	time.Sleep(1100 * time.Millisecond) // 让 createdAt 可区分
	second := srv.makeBackup(t, sess)
	if second == first {
		t.Fatalf("两次手动备份文件名相同: %q", first)
	}

	list := srv.listBackups(t, sess)
	if len(list) != 2 {
		t.Fatalf("备份列表 = %d 条，期望 2：%s", len(list), s2dSummary(list))
	}
	for i := 1; i < len(list); i++ {
		if list[i-1].CreatedAt < list[i].CreatedAt {
			t.Errorf("列表未按 createdAt 降序：%s", s2dSummary(list))
			break
		}
	}
	// 不以变量名假定「谁更新」：只要求按 createdAt 降序、两条都在列表中。
	byName := map[string]s2dBackupEntry{}
	for _, e := range list {
		byName[e.Name] = e
	}
	if _, ok := byName[first]; !ok {
		t.Errorf("列表缺少 %q（%s）", first, s2dSummary(list))
	}
	if _, ok := byName[second]; !ok {
		t.Errorf("列表缺少 %q（%s）", second, s2dSummary(list))
	}
	for _, e := range list {
		if e.Kind != "manual" {
			t.Errorf("%s 的 kind = %q，期望 manual", e.Name, e.Kind)
		}
		if !e.Exists {
			t.Errorf("%s 的 exists = false，期望 true", e.Name)
		}
		if e.Size <= 0 {
			t.Errorf("%s 的 size = %d，期望 > 0", e.Name, e.Size)
		}
		if e.CreatedAt <= 0 {
			t.Errorf("%s 的 createdAt = %d，期望 > 0", e.Name, e.CreatedAt)
		}
	}

	// 文件真实存在于配置的 backup 目录。
	bp := filepath.Join(srv.root, "backup", first)
	if _, err := os.Stat(bp); err != nil {
		t.Errorf("备份文件不在 backup/ 下: %v", err)
	}

	// 下载：头部与内容。
	dr := srv.download(t, sess, first)
	if dr.status != http.StatusOK {
		t.Fatalf("下载 = %d，期望 200，体: %s", dr.status, dr.body)
	}
	if ct := dr.header.Get("Content-Type"); ct != "application/octet-stream" {
		t.Errorf("Content-Type = %q，期望 application/octet-stream", ct)
	}
	cd := dr.header.Get("Content-Disposition")
	if !strings.Contains(cd, "attachment") || !strings.Contains(cd, `filename="`+first+`"`) {
		t.Errorf("Content-Disposition = %q，期望 attachment; filename=%q", cd, first)
	}
	if !bytes.HasPrefix(dr.body, []byte("SQLite format 3\x00")) {
		t.Errorf("下载内容不是 SQLite 文件，前 16 字节: %q", dr.body[:minInt(len(dr.body), 16)])
	}
	if e := byName[first]; int64(len(dr.body)) != e.Size {
		t.Errorf("下载长度 = %d，与列表 size %d 不一致", len(dr.body), e.Size)
	}

	// 非法文件名 → 400。
	for _, bad := range []string{"bad.db", "keydock-manual-2026-01-01.db", "keydock-other-20260101-030000.db", "..%2Fx.db"} {
		if r := srv.api(t, sess, http.MethodDelete, "/api/v1/backups/"+bad, nil); r.status != http.StatusBadRequest {
			t.Errorf("DELETE %q = %d，期望 400，体: %s", bad, r.status, r.body)
		}
		if dr := srv.download(t, sess, bad); dr.status != http.StatusBadRequest {
			t.Errorf("下载 %q = %d，期望 400", bad, dr.status)
		}
	}

	// 合法但不存在 → 404。
	missing := "keydock-manual-20200101-030000.db"
	if r := srv.api(t, sess, http.MethodDelete, "/api/v1/backups/"+missing, nil); r.status != http.StatusNotFound {
		t.Errorf("DELETE 不存在 = %d，期望 404，体: %s", r.status, r.body)
	}
	if dr := srv.download(t, sess, missing); dr.status != http.StatusNotFound {
		t.Errorf("下载不存在 = %d，期望 404", dr.status)
	}

	// 删除手动备份：204，记录与文件一起消失。
	if r := srv.api(t, sess, http.MethodDelete, "/api/v1/backups/"+first, nil); r.status != http.StatusNoContent {
		t.Fatalf("DELETE manual = %d，期望 204，体: %s", r.status, r.body)
	}
	if _, err := os.Stat(bp); !os.IsNotExist(err) {
		t.Errorf("删除后文件仍存在: %v", err)
	}
	list = srv.listBackups(t, sess)
	if len(list) != 1 || list[0].Name != second {
		t.Errorf("删除后列表 = %s，期望仅 %q", s2dSummary(list), second)
	}

	// auto 备份不可删：直接写入一条 auto 记录（HTTP 只产生 manual）。
	autoFile := "backup/" + "keydock-auto-20260101-030000.db"
	if err := os.WriteFile(filepath.Join(srv.root, filepath.FromSlash(autoFile)), []byte("x"), 0o644); err != nil {
		t.Fatalf("写 auto 占位文件失败: %v", err)
	}
	s2dInsertBackupRow(t, srv.dbPath(), autoFile, "auto", 1, time.Now().UnixMilli())
	r := srv.api(t, sess, http.MethodDelete, "/api/v1/backups/keydock-auto-20260101-030000.db", nil)
	if r.status != http.StatusConflict {
		t.Fatalf("DELETE auto = %d，期望 409，体: %s", r.status, r.body)
	}
	if code := s2bErrorCode(t, r); code != "AUTO_PROTECTED" {
		t.Errorf("code = %s，期望 AUTO_PROTECTED", code)
	}
	if _, err := os.Stat(filepath.Join(srv.root, filepath.FromSlash(autoFile))); err != nil {
		t.Errorf("auto 文件被删除: %v", err)
	}

	// exists 反映磁盘实际状态：手工删掉文件后，列表该条仍存在但 exists=false。
	gone := srv.makeBackup(t, sess)
	if err := os.Remove(filepath.Join(srv.root, "backup", gone)); err != nil {
		t.Fatalf("删除备份文件失败: %v", err)
	}
	list = srv.listBackups(t, sess)
	var goneEntry *s2dBackupEntry
	for i := range list {
		if list[i].Name == gone {
			goneEntry = &list[i]
		}
	}
	if goneEntry == nil {
		t.Errorf("文件删除后记录从列表消失：%s", s2dSummary(list))
	} else if goneEntry.Exists {
		t.Errorf("%s 的文件已删除，exists = true，期望 false", gone)
	}
	if dr := srv.download(t, sess, gone); dr.status == http.StatusOK {
		t.Errorf("文件已删除，下载仍返回 200")
	}
}

func containsStr(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

// TestS2dT05BackupDirSwitch 改备份目录后：新备份写新目录，旧目录文件保留且仍在列表。
func TestS2dT05BackupDirSwitch(t *testing.T) {
	srv := s2dNewServer(t)
	_, sess := s2cInit(t, srv.s2cServer, s2bDeviceID(340), 0x35)

	oldFile := srv.makeBackup(t, sess)
	if err := os.MkdirAll(filepath.Join(srv.root, "bk2"), 0o755); err != nil {
		t.Fatalf("建 bk2 失败: %v", err)
	}
	body := s2dBaseBody()
	body["dir"] = "bk2"
	srv.putSettingsOK(t, sess, body)

	newFile := srv.makeBackup(t, sess)
	if _, err := os.Stat(filepath.Join(srv.root, "bk2", newFile)); err != nil {
		t.Errorf("新备份未落在 bk2: %v", err)
	}
	if _, err := os.Stat(filepath.Join(srv.root, "backup", oldFile)); err != nil {
		t.Errorf("改目录后旧备份文件被移除: %v", err)
	}
	list := srv.listBackups(t, sess)
	names := map[string]bool{}
	for _, e := range list {
		names[e.Name] = true
		if e.Name == oldFile && !e.Exists {
			t.Errorf("旧目录备份 %q exists=false，期望 true", oldFile)
		}
	}
	if !names[oldFile] || !names[newFile] {
		t.Errorf("改目录后列表 = %s，期望同时含 %q 与 %q", s2dSummary(list), oldFile, newFile)
	}
}
