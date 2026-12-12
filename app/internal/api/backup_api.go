package api

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"keydock/internal/backup"
	"keydock/internal/store"
)

// backupNamePattern 为备份文件名的格式约束。
var backupNamePattern = regexp.MustCompile(`^keydock-(auto|manual|pre_restore|pre_change)-\d{8}-\d{6}(-\d+)?\.db$`)

// maxRestoreUpload 为上传恢复文件的字节上限（20 MB）。
const maxRestoreUpload = 20 << 20

// ---------- 备份设置 ----------

type backupSettingsInput struct {
	Freq      *string `json:"freq"`
	Weekday   *int    `json:"weekday"`
	Monthday  *int    `json:"monthday"`
	Time      *string `json:"time"`
	Keep      *int    `json:"keep"`
	Dir       *string `json:"dir"`
	LastAt    *int64  `json:"lastAt"`    // 只读，忽略
	LastError *string `json:"lastError"` // 只读，忽略
}

type backupSettingsResponse struct {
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

func (h *handler) backupSettings(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	if h.deps.Store == nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "服务未就绪")
		return
	}
	cfg, err := backup.LoadSettings(h.deps.Store)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取备份设置失败")
		return
	}

	switch r.Method {
	case http.MethodGet:
		h.writeBackupSettings(w, cfg)
	case http.MethodPut:
		var in backupSettingsInput
		if !h.decodeJSON(w, r, &in) {
			return
		}
		if in.Freq != nil {
			cfg.Freq = strings.TrimSpace(*in.Freq)
		}
		if in.Weekday != nil {
			cfg.Weekday = *in.Weekday
		}
		if in.Monthday != nil {
			cfg.Monthday = *in.Monthday
		}
		if in.Time != nil {
			cfg.Time = strings.TrimSpace(*in.Time)
		}
		if in.Keep != nil {
			cfg.Keep = *in.Keep
		}
		if in.Dir != nil {
			cfg.Dir = strings.TrimSpace(*in.Dir)
		}
		if err := cfg.Validate(); err != nil {
			writeError(w, http.StatusBadRequest, "BAD_SETTING", err.Error())
			return
		}
		if cfg.Dir == "" || cfg.Dir == "." {
			writeError(w, http.StatusBadRequest, "PATH_DENIED", "字段 backup.dir 必须是根目录下的子目录")
			return
		}
		dir, err := backup.SafeRel(h.deps.Root, cfg.Dir)
		if err != nil {
			writeError(w, http.StatusBadRequest, "PATH_DENIED", "字段 backup.dir 非法: "+err.Error())
			return
		}
		if err := os.MkdirAll(dir, 0o755); err != nil {
			writeError(w, http.StatusBadRequest, "DIR_NOT_WRITABLE", "字段 backup.dir 不可写: "+err.Error())
			return
		}
		if err := store.CheckWritable(dir); err != nil {
			writeError(w, http.StatusBadRequest, "DIR_NOT_WRITABLE", "字段 backup.dir 不可写: "+err.Error())
			return
		}
		if err := h.deps.Store.SetSettings(cfg.Map()); err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL", "保存备份设置失败")
			return
		}
		// 重新读取，确保返回的是落库后的值（含 lastAt/lastError）。
		saved, err := backup.LoadSettings(h.deps.Store)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL", "读取备份设置失败")
			return
		}
		h.writeBackupSettings(w, saved)
	default:
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET/PUT")
	}
}

func (h *handler) writeBackupSettings(w http.ResponseWriter, cfg backup.Settings) {
	next := int64(0)
	loc := h.deps.Backup.Location()
	if t := backup.NextAt(cfg.Freq, cfg.Weekday, cfg.Monthday, cfg.Time, h.deps.Now(), loc); !t.IsZero() {
		next = t.UnixMilli()
	}
	writeJSON(w, http.StatusOK, backupSettingsResponse{
		Freq: cfg.Freq, Weekday: cfg.Weekday, Monthday: cfg.Monthday, Time: cfg.Time,
		Keep: cfg.Keep, Dir: cfg.Dir, LastAt: cfg.LastAt, LastError: cfg.LastError,
		NextAt: next,
	})
}

// ---------- 目录浏览 ----------

type fsDirEntry struct {
	Name     string `json:"name"`
	Path     string `json:"path"`
	Writable bool   `json:"writable"`
}

type fsDirsResponse struct {
	Path   string       `json:"path"`
	Parent string       `json:"parent"`
	Dirs   []fsDirEntry `json:"dirs"`
}

func (h *handler) fsDirs(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	rel := r.URL.Query().Get("path")
	abs, err := backup.SafeRel(h.deps.Root, rel)
	if err != nil {
		writeError(w, http.StatusBadRequest, "PATH_DENIED", "目录路径非法: "+err.Error())
		return
	}
	fi, err := os.Stat(abs)
	if err != nil || !fi.IsDir() {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "目录不存在")
		return
	}

	cleanRel := filepath.Clean(rel)
	if cleanRel == "." {
		cleanRel = ""
	}
	entries, err := os.ReadDir(abs)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取目录失败")
		return
	}
	dirs := make([]fsDirEntry, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		name := e.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		childRel := filepath.Join(cleanRel, name)
		writable := true
		if strings.EqualFold(childRel, "data") {
			// 数据库目录不可作为备份目录。
			writable = false
		} else if err := store.CheckWritable(filepath.Join(abs, name)); err != nil {
			writable = false
		}
		dirs = append(dirs, fsDirEntry{
			Name:     name,
			Path:     filepath.ToSlash(childRel),
			Writable: writable,
		})
	}
	sort.Slice(dirs, func(i, j int) bool { return dirs[i].Name < dirs[j].Name })

	parent := ""
	if cleanRel != "" {
		p := filepath.Dir(cleanRel)
		if p != "." {
			parent = filepath.ToSlash(p)
		}
	}
	writeJSON(w, http.StatusOK, fsDirsResponse{
		Path:   filepath.ToSlash(cleanRel),
		Parent: parent,
		Dirs:   dirs,
	})
}

type mkdirRequest struct {
	Path string `json:"path"`
}

func (h *handler) fsMkdir(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	var req mkdirRequest
	if !h.decodeJSON(w, r, &req) {
		return
	}
	rel := strings.TrimSpace(req.Path)
	if rel == "" || filepath.Clean(rel) == "." {
		writeError(w, http.StatusBadRequest, "PATH_DENIED", "目录路径非法: 不能为空或根目录")
		return
	}
	abs, err := backup.SafeRel(h.deps.Root, rel)
	if err != nil {
		writeError(w, http.StatusBadRequest, "PATH_DENIED", "目录路径非法: "+err.Error())
		return
	}
	if _, err := os.Stat(abs); err == nil {
		writeError(w, http.StatusConflict, "EXISTS", "目录已存在")
		return
	} else if !os.IsNotExist(err) {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "检查目录失败")
		return
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "创建目录失败: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"path": filepath.ToSlash(filepath.Clean(rel))})
}

// ---------- 备份列表 / 手动 / 删除 / 下载 ----------

type backupListItem struct {
	File      string `json:"file"`
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	Size      int64  `json:"size"`
	CreatedAt int64  `json:"createdAt"`
	Exists    bool   `json:"exists"`
}

func (h *handler) backups(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		list, err := h.deps.Store.ListBackups()
		if err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL", "读取备份列表失败")
			return
		}
		out := make([]backupListItem, 0, len(list))
		for _, b := range list {
			_, statErr := os.Stat(h.deps.Backup.PathFor(b.File))
			out = append(out, backupListItem{
				File: b.File, Name: filepath.Base(filepath.FromSlash(b.File)), Kind: b.Kind,
				Size: b.Size, CreatedAt: b.CreatedAt, Exists: statErr == nil,
			})
		}
		writeJSON(w, http.StatusOK, out)
	case http.MethodPost:
		name, err := h.deps.Backup.Run(backup.KindManual)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "INTERNAL", "生成备份失败: "+err.Error())
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"file": name})
	default:
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET/POST")
	}
}

// backupSubroute 分发 /api/v1/backups/... 的子路径；非法层级统一 400。
func (h *handler) backupSubroute(w http.ResponseWriter, r *http.Request, parts []string) {
	switch {
	case len(parts) == 1:
		h.backupItem(w, r, parts[0])
	case len(parts) == 2 && parts[1] == "download":
		h.backupDownload(w, r, parts[0])
	case len(parts) == 2 && parts[1] == "restore":
		h.backupRestore(w, r, parts[0])
	default:
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "备份文件名非法")
	}
}

// findBackup 按文件名查找备份记录与磁盘路径。
func (h *handler) findBackup(name string) (*store.Backup, string, error) {
	list, err := h.deps.Store.ListBackups()
	if err != nil {
		return nil, "", err
	}
	for i := range list {
		if filepath.Base(filepath.FromSlash(list[i].File)) == name {
			return &list[i], h.deps.Backup.PathFor(list[i].File), nil
		}
	}
	return nil, "", store.ErrNotFound
}

func (h *handler) backupItem(w http.ResponseWriter, r *http.Request, name string) {
	if r.Method != http.MethodDelete {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 DELETE")
		return
	}
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	if !backupNamePattern.MatchString(name) {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "备份文件名非法")
		return
	}
	rec, path, err := h.findBackup(name)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "备份不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取备份失败")
		return
	}
	if rec.Kind == string(backup.KindAuto) {
		writeError(w, http.StatusConflict, "AUTO_PROTECTED", "自动备份不可删除")
		return
	}
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "删除备份文件失败")
		return
	}
	if err := h.deps.Store.DeleteBackup(rec.File); err != nil && !errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "删除备份记录失败")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *handler) backupDownload(w http.ResponseWriter, r *http.Request, name string) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 GET")
		return
	}
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	if !backupNamePattern.MatchString(name) {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "备份文件名非法")
		return
	}
	_, path, err := h.findBackup(name)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "备份不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取备份失败")
		return
	}
	f, err := os.Open(path)
	if err != nil {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "备份文件不存在")
		return
	}
	defer func() { _ = f.Close() }()
	fi, err := f.Stat()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取备份文件失败")
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", name))
	w.Header().Set("Content-Length", fmt.Sprintf("%d", fi.Size()))
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, f)
}

// ---------- 恢复 ----------

func (h *handler) backupRestore(w http.ResponseWriter, r *http.Request, name string) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	if h.rekeyActive() {
		writeError(w, http.StatusLocked, "REKEY_IN_PROGRESS", "修改主密码进行中，暂不能恢复")
		return
	}
	if !backupNamePattern.MatchString(name) {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "备份文件名非法")
		return
	}
	if !h.restoring.CompareAndSwap(false, true) {
		writeError(w, http.StatusServiceUnavailable, "RESTORING", "正在恢复数据，请稍候")
		return
	}
	defer h.restoring.Store(false)

	_, path, err := h.findBackup(name)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "NOT_FOUND", "备份不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "读取备份失败")
		return
	}
	restoreErr := h.deps.Backup.Restore(path)
	if restoreErr != nil {
		h.writeRestoreError(w, restoreErr)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"restoredFrom": name,
		"preRestore":   h.deps.Backup.LastPreRestore(),
	})
}

func (h *handler) restoreUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "只支持 POST")
		return
	}
	if _, ok := h.authenticateWithDevice(w, r); !ok {
		return
	}
	if h.rekeyActive() {
		writeError(w, http.StatusLocked, "REKEY_IN_PROGRESS", "修改主密码进行中，暂不能恢复")
		return
	}
	if !h.restoring.CompareAndSwap(false, true) {
		writeError(w, http.StatusServiceUnavailable, "RESTORING", "正在恢复数据，请稍候")
		return
	}
	defer h.restoring.Store(false)

	tempDir := h.deps.Root
	if strings.TrimSpace(tempDir) != "" {
		tempDir = filepath.Join(tempDir, "data")
	} else {
		tempDir = os.TempDir()
	}
	f, err := os.CreateTemp(tempDir, ".restore-upload-*.db")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "创建临时文件失败")
		return
	}
	tempPath := f.Name()
	defer func() { _ = os.Remove(tempPath) }()

	r.Body = http.MaxBytesReader(w, r.Body, maxRestoreUpload)
	if _, err := io.Copy(f, r.Body); err != nil {
		_ = f.Close()
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			writeError(w, http.StatusRequestEntityTooLarge, "TOO_LARGE", "上传文件超过 20 MB")
			return
		}
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "读取上传内容失败")
		return
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		writeError(w, http.StatusInternalServerError, "INTERNAL", "写入临时文件失败")
		return
	}
	if err := f.Close(); err != nil {
		writeError(w, http.StatusInternalServerError, "INTERNAL", "写入临时文件失败")
		return
	}

	if err := h.deps.Backup.Restore(tempPath); err != nil {
		h.writeRestoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"restoredFrom": "upload",
		"preRestore":   h.deps.Backup.LastPreRestore(),
	})
}

// writeRestoreError 把备份恢复错误映射为统一错误响应。
func (h *handler) writeRestoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, backup.ErrBadBackup):
		writeError(w, http.StatusBadRequest, "BAD_BACKUP", err.Error())
	case errors.Is(err, backup.ErrRestoreFailed):
		writeError(w, http.StatusInternalServerError, "RESTORE_FAILED", err.Error())
	default:
		writeError(w, http.StatusInternalServerError, "RESTORE_FAILED", "恢复失败: "+err.Error())
	}
}
