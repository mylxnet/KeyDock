package sync

import (
	"testing"

	"keydock/internal/store"
)

func TestDecide(t *testing.T) {
	base := &store.Item{
		ID: "item_0001", Cipher: `{"v":1,"iv":"AA==","ct":"AA=="}`,
		Rev: 2, UpdatedAt: 1000, ServerAt: 1001,
	}
	cases := []struct {
		name    string
		current *store.Item
		in      Incoming
		status  Status
		reason  string
	}{
		{
			name:    "服务端无此 id 插入",
			current: nil,
			in:      Incoming{ID: base.ID, Cipher: "c1", Rev: 1, UpdatedAt: 500},
			status:  StatusAccepted,
			reason:  "",
		},
		{
			name:    "完全相同",
			current: base,
			in:      Incoming{ID: base.ID, Cipher: base.Cipher, Rev: 99, UpdatedAt: base.UpdatedAt},
			status:  StatusUnchanged,
			reason:  "",
		},
		{
			name:    "较新且 rev 连续 edit",
			current: base,
			in:      Incoming{ID: base.ID, Cipher: "c2", Rev: 3, UpdatedAt: 2000},
			status:  StatusAccepted,
			reason:  "edit",
		},
		{
			name:    "较新但 rev 不连续 conflict",
			current: base,
			in:      Incoming{ID: base.ID, Cipher: "c2", Rev: 5, UpdatedAt: 2000},
			status:  StatusAccepted,
			reason:  "conflict",
		},
		{
			name:    "较新删除 delete",
			current: base,
			in:      Incoming{ID: base.ID, Cipher: "", Rev: 3, UpdatedAt: 2000, Deleted: true},
			status:  StatusAccepted,
			reason:  "delete",
		},
		{
			name:    "较旧 superseded 写 conflict",
			current: base,
			in:      Incoming{ID: base.ID, Cipher: "c0", Rev: 1, UpdatedAt: 999},
			status:  StatusSuperseded,
			reason:  "conflict",
		},
		{
			name:    "updatedAt 相同但内容不同 superseded",
			current: base,
			in:      Incoming{ID: base.ID, Cipher: "c0", Rev: 2, UpdatedAt: 1000},
			status:  StatusSuperseded,
			reason:  "conflict",
		},
		{
			name:    "较旧删除来稿不写历史",
			current: base,
			in:      Incoming{ID: base.ID, Cipher: "", Rev: 1, UpdatedAt: 999, Deleted: true},
			status:  StatusSuperseded,
			reason:  "",
		},
		{
			name:    "updatedAt 相同删除来稿不写历史",
			current: base,
			in:      Incoming{ID: base.ID, Cipher: "", Rev: 2, UpdatedAt: 1000, Deleted: true},
			status:  StatusSuperseded,
			reason:  "",
		},
		{
			name: "删除恢复（较新且 rev 连续）",
			current: &store.Item{
				ID: base.ID, Cipher: "", Rev: 4, UpdatedAt: 1500, Deleted: true, DeletedAt: 1500,
			},
			in:     Incoming{ID: base.ID, Cipher: "c5", Rev: 5, UpdatedAt: 2500},
			status: StatusAccepted,
			reason: "edit",
		},
		{
			name: "删除恢复（rev 不连续）",
			current: &store.Item{
				ID: base.ID, Cipher: "", Rev: 4, UpdatedAt: 1500, Deleted: true, DeletedAt: 1500,
			},
			in:     Incoming{ID: base.ID, Cipher: "c5", Rev: 8, UpdatedAt: 2500},
			status: StatusAccepted,
			reason: "conflict",
		},
		{
			name: "已删除且内容与时间相同",
			current: &store.Item{
				ID: base.ID, Cipher: "", Rev: 4, UpdatedAt: 1500, Deleted: true, DeletedAt: 1500,
			},
			in:     Incoming{ID: base.ID, Cipher: "", Rev: 9, UpdatedAt: 1500, Deleted: true},
			status: StatusUnchanged,
			reason: "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			status, reason := Decide(tc.current, tc.in)
			if status != tc.status || reason != tc.reason {
				t.Fatalf("Decide() = (%q, %q), want (%q, %q)", status, reason, tc.status, tc.reason)
			}
		})
	}
}
