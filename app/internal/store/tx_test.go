package store

import (
	"path/filepath"
	"testing"
	"time"
)

func fixedNow() time.Time { return time.UnixMilli(1700000000000) }

func TestBackupToCreatesOpenableDatabase(t *testing.T) {
	dir := t.TempDir()
	st, err := OpenWith(filepath.Join(dir, "main.db"), Options{Now: fixedNow})
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	if _, err := st.PutItemWithHistory(Item{ID: "item_backup", Cipher: "c1", Rev: 1, UpdatedAt: 1}, nil, "edit"); err != nil {
		t.Fatal(err)
	}
	backup := filepath.Join(dir, "backup", "pre.db")
	if err := st.BackupTo(backup); err != nil {
		t.Fatalf("BackupTo 失败: %v", err)
	}
	if err := st.AddBackup("pre.db", "pre_change", 123, 456); err != nil {
		t.Fatalf("AddBackup 失败: %v", err)
	}

	opened, err := Open(backup)
	if err != nil {
		t.Fatalf("备份文件无法用 SQLite 打开: %v", err)
	}
	defer opened.Close()
	it, err := opened.GetItem("item_backup")
	if err != nil || it.Cipher != "c1" {
		t.Fatalf("备份内容不符: %+v, %v", it, err)
	}
}

func TestRekeyCommit(t *testing.T) {
	st, err := OpenWith(filepath.Join(t.TempDir(), "main.db"), Options{Now: fixedNow})
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	if err := st.PutVault(&Vault{
		KdfSalt: []byte("salt16bytes....."), KdfIter: 100000, ServerSalt: []byte("server16bytes..."),
		AuthHash: []byte("old"), WrappedVK: "oldvk", RkSalt: []byte("rksalt16bytes...."),
		RkAuthHash: []byte("oldrk"), WrappedVKRk: "oldrkvk", VaultVersion: 1, CreatedAt: 1,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.PutItemWithHistory(Item{ID: "item_rekey", Cipher: "old", Rev: 1, UpdatedAt: 10}, nil, "edit"); err != nil {
		t.Fatal(err)
	}
	if err := st.AddHistory(HistoryEntry{ItemID: "item_rekey", Cipher: "h0", Rev: 0, UpdatedAt: 1, ReplacedAt: 5, Reason: "conflict"}); err != nil {
		t.Fatal(err)
	}
	hist, err := st.ListHistory("item_rekey")
	if err != nil || len(hist) != 1 {
		t.Fatalf("历史准备失败: %+v, %v", hist, err)
	}
	if err := st.Update(func(tx *Tx) error {
		if _, err := tx.PutGroup(Group{ID: "group_1", Cipher: "g0", Sort: 1, UpdatedAt: 1}); err != nil {
			return err
		}
		_, err := tx.PutNeverSave(NeverSave{ID: "ns_1", Cipher: "n0"})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutSession(Session{TokenHash: []byte("old-token"), DeviceID: "device_1", CreatedAt: 1, ExpiresAt: 1 << 60}); err != nil {
		t.Fatal(err)
	}

	newVault := &Vault{
		KdfSalt: []byte("newkdf16bytes..."), KdfIter: 200000, ServerSalt: []byte("newserver16byte."),
		AuthHash: []byte("new"), WrappedVK: "newvk", RkSalt: []byte("newrksalt16bytes"),
		RkAuthHash: []byte("newrk"), WrappedVKRk: "newrkvk", VaultVersion: 2, CreatedAt: 1,
	}
	err = st.RekeyCommit(newVault, RekeyChanges{
		Items:      []RekeyItemChange{{ID: "item_rekey", Cipher: "new"}},
		History:    []RekeyHistoryChange{{ID: hist[0].ID, Cipher: "h-new"}},
		Groups:     []RekeyGroupChange{{ID: "group_1", Cipher: "g-new"}},
		NeverSave:  []RekeyNeverSaveChange{{ID: "ns_1", Cipher: "n-new"}},
		BackupFile: "keydock-pre_change-x.db", BackupSize: 10, BackupAt: 20,
	}, Session{TokenHash: []byte("new-token"), DeviceID: "device_1", CreatedAt: 2, ExpiresAt: 1 << 60})
	if err != nil {
		t.Fatalf("RekeyCommit 失败: %v", err)
	}

	v, err := st.GetVault()
	if err != nil || v.VaultVersion != 2 || string(v.AuthHash) != "new" {
		t.Fatalf("vault 未替换: %+v, %v", v, err)
	}
	it, err := st.GetItem("item_rekey")
	if err != nil || it.Cipher != "new" || it.Rev != 1 || it.UpdatedAt != 10 {
		t.Fatalf("条目密文未按预期替换: %+v, %v", it, err)
	}
	h2, err := st.ListHistory("item_rekey")
	if err != nil || len(h2) != 1 || h2[0].Cipher != "h-new" {
		t.Fatalf("历史密文未替换: %+v, %v", h2, err)
	}
	g, err := st.GetGroup("group_1")
	if err != nil || g.Cipher != "g-new" {
		t.Fatalf("分组密文未替换: %+v, %v", g, err)
	}
	n, err := st.GetNeverSave("ns_1")
	if err != nil || n.Cipher != "n-new" {
		t.Fatalf("永不保存密文未替换: %+v, %v", n, err)
	}
	if _, err := st.GetSession([]byte("old-token")); err == nil {
		t.Fatal("旧令牌应被吊销")
	}
	if _, err := st.GetSession([]byte("new-token")); err != nil {
		t.Fatalf("新令牌应可用: %v", err)
	}
}
