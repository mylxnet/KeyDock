package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// 历史与删除保留策略常量。
const (
	// HistoryKeep 为每个条目保留的历史版本数。
	HistoryKeep = 10
	// DeletedKeepDays 为软删除条目在彻底清除前的保留天数。
	DeletedKeepDays = 90
)

// 历史原因允许的取值。
var validHistoryReasons = map[string]bool{
	"edit":     true,
	"conflict": true,
	"import":   true,
	"restore":  true,
	"delete":   true,
}

// Item 为一条加密条目。
type Item struct {
	ID        string
	Cipher    string
	Rev       int64
	UpdatedAt int64
	ServerAt  int64
	Deleted   bool
	DeletedAt int64 // 未删除为 0
}

// HistoryEntry 为一条历史版本。
type HistoryEntry struct {
	ID         int64
	ItemID     string
	Cipher     string
	Rev        int64
	UpdatedAt  int64
	ReplacedAt int64
	Reason     string // edit / conflict / import / restore / delete
}

// GetItem 读取条目；不存在返回 ErrNotFound。
func (s *Store) GetItem(id string) (*Item, error) {
	if err := validateID("item id", id); err != nil {
		return nil, err
	}
	var it Item
	var deleted int
	err := s.db.QueryRow(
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

// PutItemWithHistory 单事务写入条目：若 old 非 nil，先把 old 写入历史（reason），
// 再 upsert item，并裁剪该条目的历史到最近 HistoryKeep 条。
// item.ServerAt 由本函数分配（调用方传入值被忽略），返回写入后的 server_at。
func (s *Store) PutItemWithHistory(item Item, old *Item, reason string) (int64, error) {
	var serverAt int64
	err := s.Update(func(tx *Tx) error {
		var err error
		serverAt, err = tx.PutItemWithHistory(item, old, reason)
		return err
	})
	return serverAt, err
}

// PutItemWithHistory 在事务内写入条目（与 Store.PutItemWithHistory 语义一致）。
func (t *Tx) PutItemWithHistory(item Item, old *Item, reason string) (int64, error) {
	return putItemWithHistoryTx(t.st, t.tx, item, old, reason)
}

// putItemWithHistoryTx 在给定事务内写入条目并裁剪历史。
func putItemWithHistoryTx(s *Store, tx *sql.Tx, item Item, old *Item, reason string) (int64, error) {
	if err := validateID("item id", item.ID); err != nil {
		return 0, err
	}
	if old != nil {
		if err := validateID("item id", old.ID); err != nil {
			return 0, err
		}
	}
	if err := validateHistoryReason(reason); err != nil {
		return 0, err
	}

	serverAt, err := s.nextServerAt(tx)
	if err != nil {
		return 0, err
	}

	if old != nil {
		if err := insertHistory(tx, HistoryEntry{
			ItemID:     old.ID,
			Cipher:     old.Cipher,
			Rev:        old.Rev,
			UpdatedAt:  old.UpdatedAt,
			ReplacedAt: serverAt,
			Reason:     reason,
		}); err != nil {
			return 0, err
		}
	}

	deleted := 0
	if item.Deleted {
		deleted = 1
	}
	deletedAt := item.DeletedAt
	if !item.Deleted {
		deletedAt = 0
	}
	if _, err := tx.Exec(
		`INSERT INTO items(id, cipher, rev, updated_at, server_at, deleted, deleted_at)
		 VALUES(?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET
		   cipher = excluded.cipher,
		   rev = excluded.rev,
		   updated_at = excluded.updated_at,
		   server_at = excluded.server_at,
		   deleted = excluded.deleted,
		   deleted_at = excluded.deleted_at`,
		item.ID, item.Cipher, item.Rev, item.UpdatedAt, serverAt, deleted, deletedAt,
	); err != nil {
		return 0, fmt.Errorf("store: 写入条目 %q 失败: %w", item.ID, err)
	}

	if err := trimHistory(tx, item.ID); err != nil {
		return 0, err
	}
	return serverAt, nil
}

// AddHistory 单独写入一条历史（例如「来稿较旧」时保存来稿），并裁剪到最近 HistoryKeep 条。
func (s *Store) AddHistory(h HistoryEntry) error {
	if err := validateID("item id", h.ItemID); err != nil {
		return err
	}
	if err := validateHistoryReason(h.Reason); err != nil {
		return err
	}

	tx, err := s.db.Begin()
	if err != nil {
		return fmt.Errorf("store: 开始历史事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if err := insertHistory(tx, h); err != nil {
		return err
	}
	if err := trimHistory(tx, h.ItemID); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("store: 提交历史事务失败: %w", err)
	}
	return nil
}

// ListHistory 按 replaced_at 降序返回某条目的历史。
func (s *Store) ListHistory(itemID string) ([]HistoryEntry, error) {
	if err := validateID("item id", itemID); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(
		`SELECT id, item_id, cipher, rev, updated_at, replaced_at, reason
		   FROM item_history WHERE item_id = ?
		  ORDER BY replaced_at DESC, id DESC`, itemID,
	)
	if err != nil {
		return nil, fmt.Errorf("store: 查询历史失败: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []HistoryEntry
	for rows.Next() {
		var h HistoryEntry
		if err := rows.Scan(&h.ID, &h.ItemID, &h.Cipher, &h.Rev, &h.UpdatedAt, &h.ReplacedAt, &h.Reason); err != nil {
			return nil, fmt.Errorf("store: 扫描历史失败: %w", err)
		}
		out = append(out, h)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: 遍历历史失败: %w", err)
	}
	return out, nil
}

// ItemsSince 返回 server_at > since 的条目，按 server_at 升序，包含已删除条目。
func (s *Store) ItemsSince(since int64) ([]Item, error) {
	rows, err := s.db.Query(
		`SELECT id, cipher, rev, updated_at, server_at, deleted, deleted_at
		   FROM items WHERE server_at > ?
		  ORDER BY server_at ASC, id ASC`, since,
	)
	if err != nil {
		return nil, fmt.Errorf("store: 查询增量条目失败: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var out []Item
	for rows.Next() {
		var it Item
		var deleted int
		if err := rows.Scan(&it.ID, &it.Cipher, &it.Rev, &it.UpdatedAt, &it.ServerAt, &deleted, &it.DeletedAt); err != nil {
			return nil, fmt.Errorf("store: 扫描增量条目失败: %w", err)
		}
		it.Deleted = deleted != 0
		out = append(out, it)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: 遍历增量条目失败: %w", err)
	}
	return out, nil
}

// PurgeDeleted 彻底删除 deleted=1 且 deleted_at <= Now()-days*24h 的条目及其历史，
// 返回删除条目数。
func (s *Store) PurgeDeleted(days int) (int, error) {
	if days < 0 {
		return 0, fmt.Errorf("%w: days 不能为负数: %d", ErrInvalid, days)
	}
	cutoff := s.now().Add(-time.Duration(days) * 24 * time.Hour).UnixMilli()

	tx, err := s.db.Begin()
	if err != nil {
		return 0, fmt.Errorf("store: 开始清理事务失败: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(
		`DELETE FROM item_history WHERE item_id IN (
		   SELECT id FROM items WHERE deleted = 1 AND deleted_at <= ?
		 )`, cutoff,
	); err != nil {
		return 0, fmt.Errorf("store: 删除条目历史失败: %w", err)
	}
	res, err := tx.Exec(`DELETE FROM items WHERE deleted = 1 AND deleted_at <= ?`, cutoff)
	if err != nil {
		return 0, fmt.Errorf("store: 删除条目失败: %w", err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("store: 读取删除条目数失败: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("store: 提交清理事务失败: %w", err)
	}
	return int(n), nil
}

// insertHistory 在给定执行器上写入一条历史。
func insertHistory(db execer, h HistoryEntry) error {
	_, err := db.Exec(
		`INSERT INTO item_history(item_id, cipher, rev, updated_at, replaced_at, reason)
		 VALUES(?, ?, ?, ?, ?, ?)`,
		h.ItemID, h.Cipher, h.Rev, h.UpdatedAt, h.ReplacedAt, h.Reason,
	)
	if err != nil {
		return fmt.Errorf("store: 写入历史失败: %w", err)
	}
	return nil
}

// trimHistory 只保留某条目最近 HistoryKeep 条历史（replaced_at 降序、id 降序）。
func trimHistory(db execer, itemID string) error {
	_, err := db.Exec(
		`DELETE FROM item_history WHERE item_id = ? AND id NOT IN (
		   SELECT id FROM item_history WHERE item_id = ?
		    ORDER BY replaced_at DESC, id DESC LIMIT ?
		 )`, itemID, itemID, HistoryKeep,
	)
	if err != nil {
		return fmt.Errorf("store: 裁剪历史失败: %w", err)
	}
	return nil
}

// validateID 校验必填 ID 参数。
func validateID(kind, id string) error {
	if strings.TrimSpace(id) == "" {
		return fmt.Errorf("%w: %s 为空", ErrInvalid, kind)
	}
	return nil
}

// validateHistoryReason 校验历史原因。
func validateHistoryReason(reason string) error {
	if !validHistoryReasons[reason] {
		return fmt.Errorf("%w: 历史原因非法 %q", ErrInvalid, reason)
	}
	return nil
}
