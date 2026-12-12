package store

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// Tx 为一个存储事务的句柄。只应由 Store.Update 创建，事务内的方法
// 不会再次开启事务（数据库最大连接数为 1，嵌套事务会死锁）。
type Tx struct {
	st *Store
	tx *sql.Tx
}

// Update 在单个事务内执行 fn；fn 返回错误时整体回滚。
func (s *Store) Update(fn func(*Tx) error) error {
	if fn == nil {
		return fmt.Errorf("%w: 事务回调为 nil", ErrInvalid)
	}
	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: 开始事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if err := fn(&Tx{st: s, tx: tx}); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: 提交事务失败: %w", err)
	}
	return nil
}

// NextServerAt 在事务内分配严格递增的 server_at。
func (t *Tx) NextServerAt() (int64, error) {
	return t.st.nextServerAt(t.tx)
}

// GetItem 在事务内读取条目；不存在返回 ErrNotFound。
func (t *Tx) GetItem(id string) (*Item, error) {
	return getItem(t.tx, id)
}

// AddHistory 在事务内单独写入一条历史，并裁剪到最近 HistoryKeep 条。
func (t *Tx) AddHistory(h HistoryEntry) error {
	if err := validateID("item id", h.ItemID); err != nil {
		return err
	}
	if err := validateHistoryReason(h.Reason); err != nil {
		return err
	}
	if err := insertHistory(t.tx, h); err != nil {
		return err
	}
	return trimHistory(t.tx, h.ItemID)
}

// Group 为一个分组。
type Group struct {
	ID        string
	Cipher    string
	Sort      int64
	UpdatedAt int64
	ServerAt  int64
	Deleted   bool
}

// NeverSave 为一条「永不保存」记录。
type NeverSave struct {
	ID       string
	Cipher   string
	ServerAt int64
	Deleted  bool
}

// GetGroup 读取分组；不存在返回 ErrNotFound。
func (s *Store) GetGroup(id string) (*Group, error) {
	return getGroup(s.db, id)
}

// GetNeverSave 读取永不保存记录；不存在返回 ErrNotFound。
func (s *Store) GetNeverSave(id string) (*NeverSave, error) {
	return getNeverSave(s.db, id)
}

// GetGroup 在事务内读取分组。
func (t *Tx) GetGroup(id string) (*Group, error) {
	return getGroup(t.tx, id)
}

// GetNeverSave 在事务内读取永不保存记录。
func (t *Tx) GetNeverSave(id string) (*NeverSave, error) {
	return getNeverSave(t.tx, id)
}

// PutGroup 在事务内写入分组（server_at 由本方法分配）。
func (t *Tx) PutGroup(g Group) (int64, error) {
	if err := validateID("group id", g.ID); err != nil {
		return 0, err
	}
	serverAt, err := t.st.nextServerAt(t.tx)
	if err != nil {
		return 0, err
	}
	deleted := 0
	if g.Deleted {
		deleted = 1
	}
	if _, err := t.tx.Exec(
		`INSERT INTO groups(id, cipher, sort, updated_at, server_at, deleted)
		 VALUES(?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
		   cipher = excluded.cipher,
		   sort = excluded.sort,
		   updated_at = excluded.updated_at,
		   server_at = excluded.server_at,
		   deleted = excluded.deleted`,
		g.ID, g.Cipher, g.Sort, g.UpdatedAt, serverAt, deleted,
	); err != nil {
		return 0, fmt.Errorf("store: 写入分组 %q 失败: %w", g.ID, err)
	}
	return serverAt, nil
}

// PutNeverSave 在事务内写入永不保存记录（server_at 由本方法分配）。
func (t *Tx) PutNeverSave(n NeverSave) (int64, error) {
	if err := validateID("never_save id", n.ID); err != nil {
		return 0, err
	}
	serverAt, err := t.st.nextServerAt(t.tx)
	if err != nil {
		return 0, err
	}
	deleted := 0
	if n.Deleted {
		deleted = 1
	}
	if _, err := t.tx.Exec(
		`INSERT INTO never_save(id, cipher, server_at, deleted)
		 VALUES(?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
		   cipher = excluded.cipher,
		   server_at = excluded.server_at,
		   deleted = excluded.deleted`,
		n.ID, n.Cipher, serverAt, deleted,
	); err != nil {
		return 0, fmt.Errorf("store: 写入永不保存记录 %q 失败: %w", n.ID, err)
	}
	return serverAt, nil
}

// rowQueryer 兼容 *sql.DB 与 *sql.Tx 的单行查询。
type rowQueryer interface {
	QueryRow(query string, args ...any) *sql.Row
}

// getItem 读取条目。
func getItem(q rowQueryer, id string) (*Item, error) {
	if err := validateID("item id", id); err != nil {
		return nil, err
	}
	var it Item
	var deleted int
	err := q.QueryRow(
		`SELECT id, cipher, rev, updated_at, server_at, deleted, deleted_at
		   FROM items WHERE id = ?`, id,
	).Scan(&it.ID, &it.Cipher, &it.Rev, &it.UpdatedAt, &it.ServerAt, &deleted, &it.DeletedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("store: 读取条目 %q 失败: %w", id, err)
	}
	it.Deleted = deleted != 0
	return &it, nil
}

// getGroup 读取分组。
func getGroup(q rowQueryer, id string) (*Group, error) {
	if err := validateID("group id", id); err != nil {
		return nil, err
	}
	var g Group
	var deleted int
	err := q.QueryRow(
		`SELECT id, cipher, sort, updated_at, server_at, deleted FROM groups WHERE id = ?`, id,
	).Scan(&g.ID, &g.Cipher, &g.Sort, &g.UpdatedAt, &g.ServerAt, &deleted)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("store: 读取分组 %q 失败: %w", id, err)
	}
	g.Deleted = deleted != 0
	return &g, nil
}

// getNeverSave 读取永不保存记录。
func getNeverSave(q rowQueryer, id string) (*NeverSave, error) {
	if err := validateID("never_save id", id); err != nil {
		return nil, err
	}
	var n NeverSave
	var deleted int
	err := q.QueryRow(
		`SELECT id, cipher, server_at, deleted FROM never_save WHERE id = ?`, id,
	).Scan(&n.ID, &n.Cipher, &n.ServerAt, &deleted)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("store: 读取永不保存记录 %q 失败: %w", id, err)
	}
	n.Deleted = deleted != 0
	return &n, nil
}

// ListItems 返回全部条目（含已删除），按 id 升序。
func (s *Store) ListItems() ([]Item, error) {
	rows, err := s.db.Query(
		`SELECT id, cipher, rev, updated_at, server_at, deleted, deleted_at
		   FROM items ORDER BY id ASC`)
	if err != nil {
		return nil, fmt.Errorf("store: 查询全部条目失败: %w", err)
	}
	defer func() { _ = rows.Close() }()
	out, err := scanItems(rows)
	if err != nil {
		return nil, err
	}
	return out, nil
}

// ListAllHistory 返回全部历史版本，按 item_id、replaced_at 升序。
func (s *Store) ListAllHistory() ([]HistoryEntry, error) {
	rows, err := s.db.Query(
		`SELECT id, item_id, cipher, rev, updated_at, replaced_at, reason
		   FROM item_history ORDER BY item_id ASC, replaced_at ASC, id ASC`)
	if err != nil {
		return nil, fmt.Errorf("store: 查询全部历史失败: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []HistoryEntry
	for rows.Next() {
		var h HistoryEntry
		if err := rows.Scan(&h.ID, &h.ItemID, &h.Cipher, &h.Rev, &h.UpdatedAt, &h.ReplacedAt, &h.Reason); err != nil {
			return nil, fmt.Errorf("store: 扫描全部历史失败: %w", err)
		}
		out = append(out, h)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: 遍历全部历史失败: %w", err)
	}
	return out, nil
}

// ListGroups 返回全部分组（含已删除），按 id 升序。
func (s *Store) ListGroups() ([]Group, error) {
	rows, err := s.db.Query(
		`SELECT id, cipher, sort, updated_at, server_at, deleted FROM groups ORDER BY id ASC`)
	if err != nil {
		return nil, fmt.Errorf("store: 查询全部分组失败: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var out []Group
	for rows.Next() {
		var g Group
		var deleted int
		if err := rows.Scan(&g.ID, &g.Cipher, &g.Sort, &g.UpdatedAt, &g.ServerAt, &deleted); err != nil {
			return nil, fmt.Errorf("store: 扫描全部分组失败: %w", err)
		}
		g.Deleted = deleted != 0
		out = append(out, g)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: 遍历全部分组失败: %w", err)
	}
	return out, nil
}

// ListNeverSave 返回全部永不保存记录（含已删除），按 id 升序。
func (s *Store) ListNeverSave() ([]NeverSave, error) {
	rows, err := s.db.Query(
		`SELECT id, cipher, server_at, deleted FROM never_save ORDER BY id ASC`)
	if err != nil {
		return nil, fmt.Errorf("store: 查询全部永不保存记录失败: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var out []NeverSave
	for rows.Next() {
		var n NeverSave
		var deleted int
		if err := rows.Scan(&n.ID, &n.Cipher, &n.ServerAt, &deleted); err != nil {
			return nil, fmt.Errorf("store: 扫描全部永不保存记录失败: %w", err)
		}
		n.Deleted = deleted != 0
		out = append(out, n)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: 遍历全部永不保存记录失败: %w", err)
	}
	return out, nil
}

// GroupsSince 返回 server_at > since 的分组，按 server_at 升序，包含已删除。
func (s *Store) GroupsSince(since int64) ([]Group, error) {
	rows, err := s.db.Query(
		`SELECT id, cipher, sort, updated_at, server_at, deleted
		   FROM groups WHERE server_at > ? ORDER BY server_at ASC, id ASC`, since)
	if err != nil {
		return nil, fmt.Errorf("store: 查询增量分组失败: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var out []Group
	for rows.Next() {
		var g Group
		var deleted int
		if err := rows.Scan(&g.ID, &g.Cipher, &g.Sort, &g.UpdatedAt, &g.ServerAt, &deleted); err != nil {
			return nil, fmt.Errorf("store: 扫描增量分组失败: %w", err)
		}
		g.Deleted = deleted != 0
		out = append(out, g)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: 遍历增量分组失败: %w", err)
	}
	return out, nil
}

// NeverSaveSince 返回 server_at > since 的永不保存记录，按 server_at 升序，包含已删除。
func (s *Store) NeverSaveSince(since int64) ([]NeverSave, error) {
	rows, err := s.db.Query(
		`SELECT id, cipher, server_at, deleted
		   FROM never_save WHERE server_at > ? ORDER BY server_at ASC, id ASC`, since)
	if err != nil {
		return nil, fmt.Errorf("store: 查询增量永不保存记录失败: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var out []NeverSave
	for rows.Next() {
		var n NeverSave
		var deleted int
		if err := rows.Scan(&n.ID, &n.Cipher, &n.ServerAt, &deleted); err != nil {
			return nil, fmt.Errorf("store: 扫描增量永不保存记录失败: %w", err)
		}
		n.Deleted = deleted != 0
		out = append(out, n)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: 遍历增量永不保存记录失败: %w", err)
	}
	return out, nil
}

// scanItems 扫描条目查询结果。
func scanItems(rows *sql.Rows) ([]Item, error) {
	var out []Item
	for rows.Next() {
		var it Item
		var deleted int
		if err := rows.Scan(&it.ID, &it.Cipher, &it.Rev, &it.UpdatedAt, &it.ServerAt, &deleted, &it.DeletedAt); err != nil {
			return nil, fmt.Errorf("store: 扫描条目失败: %w", err)
		}
		it.Deleted = deleted != 0
		out = append(out, it)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: 遍历条目失败: %w", err)
	}
	return out, nil
}

// RekeyItemChange 为 rekey commit 中一条条目的新密文。
type RekeyItemChange struct {
	ID     string
	Cipher string
}

// RekeyHistoryChange 为 rekey commit 中一条历史的新密文。
type RekeyHistoryChange struct {
	ID     int64
	Cipher string
}

// RekeyGroupChange 为 rekey commit 中一个分组的新密文。
type RekeyGroupChange struct {
	ID     string
	Cipher string
}

// RekeyNeverSaveChange 为 rekey commit 中一条永不保存记录的新密文。
type RekeyNeverSaveChange struct {
	ID     string
	Cipher string
}

// RekeyChanges 为 rekey commit 需要一次性替换的全部数据。
type RekeyChanges struct {
	Items     []RekeyItemChange
	History   []RekeyHistoryChange
	Groups    []RekeyGroupChange
	NeverSave []RekeyNeverSaveChange
	// BackupFile 为 begin 生成的 pre_change 备份文件名（不含目录）；空串表示不写记录。
	BackupFile string
	BackupSize int64
	BackupAt   int64
}

// RekeyCommit 在单事务内完成修改主密码的数据替换：
// 替换 vault 全部字段、逐条替换密文（items/groups/neverSave 刷新 server_at）、
// 吊销全部令牌、写入新令牌，并记录 pre_change 备份。
func (s *Store) RekeyCommit(v *Vault, ch RekeyChanges, sess Session) error {
	if v == nil {
		return fmt.Errorf("%w: vault 为 nil", ErrInvalid)
	}
	if len(sess.TokenHash) == 0 || strings.TrimSpace(sess.DeviceID) == "" {
		return fmt.Errorf("%w: 令牌信息不完整", ErrInvalid)
	}

	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: 开始 rekey 事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(
		`INSERT INTO vault(id, kdf_salt, kdf_iter, server_salt, auth_hash, wrapped_vk,
		                   rk_salt, rk_auth_hash, wrapped_vk_rk, vault_version,
		                   schema_version, created_at)
		 VALUES(1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
		   kdf_salt = excluded.kdf_salt,
		   kdf_iter = excluded.kdf_iter,
		   server_salt = excluded.server_salt,
		   auth_hash = excluded.auth_hash,
		   wrapped_vk = excluded.wrapped_vk,
		   rk_salt = excluded.rk_salt,
		   rk_auth_hash = excluded.rk_auth_hash,
		   wrapped_vk_rk = excluded.wrapped_vk_rk,
		   vault_version = excluded.vault_version,
		   schema_version = excluded.schema_version,
		   created_at = excluded.created_at`,
		v.KdfSalt, v.KdfIter, v.ServerSalt, v.AuthHash, v.WrappedVK,
		v.RkSalt, v.RkAuthHash, v.WrappedVKRk, v.VaultVersion,
		schemaVersion, v.CreatedAt,
	); err != nil {
		return fmt.Errorf("store: rekey 替换 vault 失败: %w", err)
	}

	for _, it := range ch.Items {
		serverAt, err := s.nextServerAt(tx)
		if err != nil {
			return err
		}
		res, err := tx.Exec(`UPDATE items SET cipher = ?, server_at = ? WHERE id = ?`, it.Cipher, serverAt, it.ID)
		if err != nil {
			return fmt.Errorf("store: rekey 更新条目 %q 失败: %w", it.ID, err)
		}
		if err := expectOne(res, "条目", it.ID); err != nil {
			return err
		}
	}
	for _, h := range ch.History {
		res, err := tx.Exec(`UPDATE item_history SET cipher = ? WHERE id = ?`, h.Cipher, h.ID)
		if err != nil {
			return fmt.Errorf("store: rekey 更新历史 %d 失败: %w", h.ID, err)
		}
		if err := expectOne(res, "历史", h.ID); err != nil {
			return err
		}
	}
	for _, g := range ch.Groups {
		serverAt, err := s.nextServerAt(tx)
		if err != nil {
			return err
		}
		res, err := tx.Exec(`UPDATE groups SET cipher = ?, server_at = ? WHERE id = ?`, g.Cipher, serverAt, g.ID)
		if err != nil {
			return fmt.Errorf("store: rekey 更新分组 %q 失败: %w", g.ID, err)
		}
		if err := expectOne(res, "分组", g.ID); err != nil {
			return err
		}
	}
	for _, n := range ch.NeverSave {
		serverAt, err := s.nextServerAt(tx)
		if err != nil {
			return err
		}
		res, err := tx.Exec(`UPDATE never_save SET cipher = ?, server_at = ? WHERE id = ?`, n.Cipher, serverAt, n.ID)
		if err != nil {
			return fmt.Errorf("store: rekey 更新永不保存记录 %q 失败: %w", n.ID, err)
		}
		if err := expectOne(res, "永不保存记录", n.ID); err != nil {
			return err
		}
	}

	if _, err := tx.Exec(`DELETE FROM sessions`); err != nil {
		return fmt.Errorf("store: rekey 吊销全部令牌失败: %w", err)
	}
	if _, err := tx.Exec(
		`INSERT INTO sessions(token_hash, device_id, created_at, expires_at) VALUES(?, ?, ?, ?)`,
		sess.TokenHash, sess.DeviceID, sess.CreatedAt, sess.ExpiresAt,
	); err != nil {
		return fmt.Errorf("store: rekey 写入新令牌失败: %w", err)
	}
	if ch.BackupFile != "" {
		if _, err := tx.Exec(
			`INSERT INTO backups(file, kind, size, created_at) VALUES(?, ?, ?, ?)
			 ON CONFLICT(file) DO UPDATE SET
			   kind = excluded.kind, size = excluded.size, created_at = excluded.created_at`,
			ch.BackupFile, "pre_change", ch.BackupSize, ch.BackupAt,
		); err != nil {
			return fmt.Errorf("store: 写入备份记录失败: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: 提交 rekey 事务失败: %w", err)
	}
	return nil
}

// expectOne 要求更新语句恰好影响一行。
func expectOne(res sql.Result, kind string, id any) error {
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("store: 读取%s %v 更新行数失败: %w", kind, id, err)
	}
	if n != 1 {
		return fmt.Errorf("%w: %s %v 不存在（更新行数 %d）", ErrNotFound, kind, id, n)
	}
	return nil
}

// BackupTo 用 VACUUM INTO 在 path 生成数据库快照（目录不存在时创建）。
func (s *Store) BackupTo(path string) error {
	if strings.TrimSpace(path) == "" {
		return fmt.Errorf("%w: 备份路径为空", ErrInvalid)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return fmt.Errorf("store: 创建备份目录失败: %w", err)
	}
	if _, err := s.db.Exec(`VACUUM INTO ?`, path); err != nil {
		return fmt.Errorf("store: 生成备份失败: %w", err)
	}
	return nil
}

// AddBackup 写入一条备份记录。
func (s *Store) AddBackup(file, kind string, size, createdAt int64) error {
	if strings.TrimSpace(file) == "" || strings.TrimSpace(kind) == "" {
		return fmt.Errorf("%w: 备份文件名或类型为空", ErrInvalid)
	}
	if _, err := s.db.Exec(
		`INSERT INTO backups(file, kind, size, created_at) VALUES(?, ?, ?, ?)
		 ON CONFLICT(file) DO UPDATE SET kind = excluded.kind, size = excluded.size, created_at = excluded.created_at`,
		file, kind, size, createdAt,
	); err != nil {
		return fmt.Errorf("store: 写入备份记录失败: %w", err)
	}
	return nil
}
