package blackbox

// 阶段 2d HTTP 接口黑盒测试公共辅助（S2d-T04 ～ S2d-T06）。
// 只依据 doc/tasks/stage2d_interfaces.md 第 1、3、4、5 节与 doc/PROJECT.md 第 5、6.5、6.6、14 节，
// 不查看 app/ 下实现与编码 Agent 的单元测试；全部经真实二进制 + 自签 HTTPS 调用。

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	_ "modernc.org/sqlite"
)

type s2dServer struct{ *s2cServer }

func s2dNewServer(t *testing.T) *s2dServer {
	t.Helper()
	return &s2dServer{s2cNewServer(t)}
}

// s2dSettings 对应接口第 1 节的 GET/PUT 响应体。
type s2dSettings struct {
	Freq      string `json:"freq"`
	Weekday   int    `json:"weekday"`
	Monthday  int    `json:"monthday"`
	Time      string `json:"time"`
	Keep      int    `json:"keep"`
	Dir       string `json:"dir"`
	LastAt    int64  `json:"lastAt"`
	LastError string `json:"lastError"`
	NextAt    int64  `json:"nextAt"`
}

// s2dBaseBody 默认设置（接口第 1 节默认值），用例在此基础上改字段。
func s2dBaseBody() map[string]any {
	return map[string]any{
		"freq":     "day",
		"weekday":  1,
		"monthday": 1,
		"time":     "03:00",
		"keep":     30,
		"dir":      "backup",
	}
}

func (s *s2dServer) getSettings(t *testing.T, sess s2cSession) (s2dSettings, s2bResp) {
	t.Helper()
	r := s.api(t, sess, http.MethodGet, "/api/v1/settings/backup", nil)
	var out s2dSettings
	if r.status == http.StatusOK {
		s2bDecode(t, r, &out)
	}
	return out, r
}

func (s *s2dServer) putSettings(t *testing.T, sess s2cSession, body any) s2bResp {
	t.Helper()
	return s.api(t, sess, http.MethodPut, "/api/v1/settings/backup", body)
}

// s2dPutOK 断言 PUT 成功并返回响应体。
func (s *s2dServer) putSettingsOK(t *testing.T, sess s2cSession, body any) s2dSettings {
	t.Helper()
	r := s.putSettings(t, sess, body)
	if r.status != http.StatusOK {
		t.Fatalf("PUT settings = %d，期望 200，体: %s", r.status, r.body)
	}
	var out s2dSettings
	s2bDecode(t, r, &out)
	return out
}

// s2dErrMessage 取错误信息（断言 400 时用于核对字段名）。
func s2dErrMessage(t *testing.T, r s2bResp) string {
	t.Helper()
	var e struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(r.body, &e); err != nil {
		return string(r.body)
	}
	return e.Error.Message
}

// s2dBackupEntry 对应 GET /backups 列表项。
type s2dBackupEntry struct {
	File      string `json:"file"`
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	Size      int64  `json:"size"`
	CreatedAt int64  `json:"createdAt"`
	Exists    bool   `json:"exists"`
}

func (s *s2dServer) listBackups(t *testing.T, sess s2cSession) []s2dBackupEntry {
	t.Helper()
	r := s.api(t, sess, http.MethodGet, "/api/v1/backups", nil)
	if r.status != http.StatusOK {
		t.Fatalf("GET /backups = %d，期望 200，体: %s", r.status, r.body)
	}
	var out []s2dBackupEntry
	s2bDecode(t, r, &out)
	return out
}

// s2dMakeBackup 立即备份并返回文件名。
func (s *s2dServer) makeBackup(t *testing.T, sess s2cSession) string {
	t.Helper()
	r := s.api(t, sess, http.MethodPost, "/api/v1/backups", nil)
	if r.status != http.StatusCreated {
		t.Fatalf("POST /backups = %d，期望 201，体: %s", r.status, r.body)
	}
	var out struct {
		File string `json:"file"`
	}
	s2bDecode(t, r, &out)
	if out.File == "" {
		t.Fatalf("POST /backups 未返回 file: %s", r.body)
	}
	return out.File
}

// s2dUploadRaw 以原始字节上传备份（POST /restore/upload）。
func (s *s2dServer) uploadBackup(t *testing.T, sess s2cSession, data []byte) s2bResp {
	t.Helper()
	headers := sess.headers()
	headers["Content-Type"] = "application/octet-stream"
	return s.callBytes(t, http.MethodPost, "/api/v1/restore/upload", data, headers)
}

// callBytes 发送原始字节体，不与 call 的 JSON 序列化混淆。
func (s *s2dServer) callBytes(t *testing.T, method, path string, body []byte, headers map[string]string) s2bResp {
	t.Helper()
	req, err := http.NewRequest(method, s.base+path, bytes.NewReader(body))
	if err != nil {
		t.Fatalf("构造请求失败: %v", err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		t.Fatalf("%s %s 请求失败: %v", method, path, err)
	}
	defer func() { _ = resp.Body.Close() }()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("读取响应失败: %v", err)
	}
	return s2bResp{status: resp.StatusCode, header: resp.Header, body: data}
}

// s2dDownload 带认证下载备份文件。
func (s *s2dServer) download(t *testing.T, sess s2cSession, name string) s2bResp {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, s.base+"/api/v1/backups/"+name+"/download", nil)
	if err != nil {
		t.Fatalf("构造下载请求失败: %v", err)
	}
	for k, v := range sess.headers() {
		req.Header.Set(k, v)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		t.Fatalf("下载 %s 失败: %v", name, err)
	}
	defer func() { _ = resp.Body.Close() }()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("读取下载响应失败: %v", err)
	}
	return s2bResp{status: resp.StatusCode, header: resp.Header, body: data}
}

// s2dCreateDirs 在 KD_ROOT 下建一组目录，返回 root。
func (s *s2dServer) mkdir(t *testing.T, sess s2cSession, path string) s2bResp {
	t.Helper()
	return s.api(t, sess, http.MethodPost, "/api/v1/fs/mkdir", map[string]string{"path": path})
}

type s2dDirEntry struct {
	Name     string `json:"name"`
	Path     string `json:"path"`
	Writable bool   `json:"writable"`
}

type s2dDirsResp struct {
	Path   string        `json:"path"`
	Parent string        `json:"parent"`
	Dirs   []s2dDirEntry `json:"dirs"`
}

func (s *s2dServer) listDirs(t *testing.T, sess s2cSession, path string) (s2dDirsResp, s2bResp) {
	t.Helper()
	p := "/api/v1/fs/dirs"
	if path != "" {
		p += "?path=" + path
	}
	r := s.api(t, sess, http.MethodGet, p, nil)
	var out s2dDirsResp
	if r.status == http.StatusOK {
		s2bDecode(t, r, &out)
	}
	return out, r
}

// s2dWaitForRestoreDone 等待恢复完成：恢复期间 /api/v1/* 返回 503，结束后回到正常（或 401）。
func s2dWaitForRestoreDone(t *testing.T, s *s2dServer, sess s2cSession, deadline time.Duration) {
	t.Helper()
	end := time.Now().Add(deadline)
	for time.Now().Before(end) {
		r := s.call(t, http.MethodGet, "/api/v1/backups", nil, sess.headers())
		if r.status != http.StatusServiceUnavailable {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("%v 内恢复未完成", deadline)
}

// s2dItemIDs 拉取全量同步结果中的 item id 集合（用于核对恢复后数据）。
func s2dItemIDs(t *testing.T, s *s2dServer, sess s2cSession) map[string]bool {
	t.Helper()
	resp, r := s.syncAt(t, sess, "since=0")
	if r.status != http.StatusOK {
		t.Fatalf("GET /sync = %d，期望 200，体: %s", r.status, r.body)
	}
	out := map[string]bool{}
	for _, it := range resp.Items {
		if !it.Deleted {
			out[it.ID] = true
		}
	}
	return out
}

// s2dInsertBackupRow 直接往 backups 表插入一条记录，用于制造 auto 备份（HTTP 接口只产生 manual）。
// 表结构来自 PROJECT.md 第 4 节；插入失败时重试短暂的 database is locked。
func s2dInsertBackupRow(t *testing.T, dbPath, file, kind string, size int64, createdAt int64) {
	t.Helper()
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("打开库失败: %v", err)
	}
	defer func() { _ = db.Close() }()
	var lastErr error
	for i := 0; i < 20; i++ {
		_, lastErr = db.Exec(`INSERT INTO backups(file, kind, size, created_at) VALUES (?,?,?,?)`,
			file, kind, size, createdAt)
		if lastErr == nil {
			return
		}
		if !strings.Contains(lastErr.Error(), "locked") && !strings.Contains(lastErr.Error(), "busy") {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("插入 backups 记录失败: %v", lastErr)
}

// s2dWriteSQLite 生成一个最小 SQLite 文件，stmts 依次执行。
func s2dWriteSQLite(t *testing.T, path string, stmts ...string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("建目录失败: %v", err)
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("创建 sqlite 文件失败: %v", err)
	}
	for _, stmt := range stmts {
		if _, err := db.Exec(stmt); err != nil {
			_ = db.Close()
			t.Fatalf("执行 %q 失败: %v", stmt, err)
		}
	}
	if err := db.Close(); err != nil {
		t.Fatalf("关闭 sqlite 文件失败: %v", err)
	}
}

// s2dReadFile 读取文件全部内容。
func s2dReadFile(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("读取 %s 失败: %v", path, err)
	}
	return data
}

// s2dVaultDDL 为构造「无 vault / schema 过高」的假备份提供表定义（PROJECT.md 第 4 节）。
const s2dVaultDDL = `CREATE TABLE vault(id INTEGER PRIMARY KEY CHECK(id=1), kdf_salt BLOB, kdf_iter INT,
	server_salt BLOB, auth_hash BLOB, wrapped_vk TEXT,
	rk_salt BLOB, rk_auth_hash BLOB, wrapped_vk_rk TEXT,
	vault_version INT, schema_version INT, created_at INT)`

// s2dNamePattern 校验接口第 4 节的文件名正则要求。
func s2dNamePattern(t *testing.T, name string) bool {
	t.Helper()
	ok, err := filepath.Match("keydock-*-*.db", name)
	if err != nil {
		t.Fatalf("匹配文件名失败: %v", err)
	}
	return ok && !strings.Contains(name, "/")
}

// s2dSummary 打印列表便于失败定位。
func s2dSummary(list []s2dBackupEntry) string {
	var sb strings.Builder
	for i, e := range list {
		if i > 0 {
			sb.WriteString(", ")
		}
		fmt.Fprintf(&sb, "%s(%s,exists=%v,at=%d)", e.Name, e.Kind, e.Exists, e.CreatedAt)
	}
	return sb.String()
}
