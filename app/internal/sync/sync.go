// Package sync 实现同步推送的冲突判定纯函数。
// HTTP 层（internal/api）负责校验与单事务写入，本包只保留可独立测试的判定逻辑。
package sync

import "keydock/internal/store"

// Incoming 为客户端推送的一条条目来稿。
type Incoming struct {
	ID        string
	Cipher    string
	Rev       int64
	UpdatedAt int64
	Deleted   bool
}

// Status 为冲突判定结果，取值与接口响应中的 status 一致。
type Status string

const (
	// StatusAccepted 表示接受来稿并写入。
	StatusAccepted Status = "accepted"
	// StatusSuperseded 表示来稿较旧（或同时间但内容不同），保留服务端版本。
	StatusSuperseded Status = "superseded"
	// StatusUnchanged 表示来稿与服务端版本完全相同。
	StatusUnchanged Status = "unchanged"
	// StatusRejected 表示来稿未通过校验（由 HTTP 层使用，Decide 不会返回）。
	StatusRejected Status = "rejected"
)

// Decide 按 stage2c_interfaces.md 1.2 的冲突表判定来稿：
//
//	current == nil                               → accepted，不写历史
//	cipher/deleted/updatedAt 全同                   → unchanged，不写历史
//	incoming.updatedAt > current.updatedAt       → accepted；旧版本写历史
//	incoming.updatedAt <= current.updatedAt      → superseded；来稿写历史（删除来稿不写）
//
// 返回的 historyReason 为空串表示不写历史；accepted 时为 "edit"（来稿 rev =
// current.rev+1）、"conflict"（其余情况）或 "delete"（删除）；superseded 时为
// "conflict"，删除来稿为空串。
func Decide(current *store.Item, in Incoming) (Status, string) {
	if current == nil {
		return StatusAccepted, ""
	}

	if in.Cipher == current.Cipher && in.Deleted == current.Deleted && in.UpdatedAt == current.UpdatedAt {
		return StatusUnchanged, ""
	}

	if in.UpdatedAt > current.UpdatedAt {
		if in.Deleted {
			return StatusAccepted, "delete"
		}
		if in.Rev == current.Rev+1 {
			return StatusAccepted, "edit"
		}
		return StatusAccepted, "conflict"
	}

	// 来稿较旧或 updatedAt 相同但内容不同：不覆盖服务端版本。
	if in.Deleted {
		// 删除来稿不写历史。
		return StatusSuperseded, ""
	}
	return StatusSuperseded, "conflict"
}
