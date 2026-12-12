package backup

import (
	"context"
	"fmt"
	"strconv"
	"time"

	"keydock/internal/store"
)

// maintenanceTime 为每日清理任务的本地时刻（03:30）。
const (
	maintHour   = 3
	maintMinute = 30
)

// StartScheduler 每分钟检查一次，阻塞直到 ctx 结束；调用方应使用 go。
func (s *Service) StartScheduler(ctx context.Context) {
	// 启动时先检查一次，补上停机期间错过的执行点。
	if err := s.Tick(s.now()); err != nil {
		s.errorf("备份调度检查失败: %v", err)
	}
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case t := <-ticker.C:
			if err := s.Tick(t); err != nil {
				s.errorf("备份调度检查失败: %v", err)
			}
		}
	}
}

// Tick 执行一次调度检查：到点则 Run(auto) + Prune；每天 03:30 执行清理任务。
// 失败时写入 backup.last_error 并返回错误；成功后清空 last_error。
//
// 启动后的首次 Tick 会补做最近一次错过的自动备份（stage2d_interfaces.md 第 7 节）：
// 若最近一个计划时刻早于启动时刻且 backup.last_at 早于它，立即执行一次 Run(auto)+Prune。
// 只补最近一次，不追补更早的计划点；从未备份过（last_at=0）时按首次使用处理，不补做。
func (s *Service) Tick(now time.Time) error {
	cfg, err := LoadSettings(s.st)
	if err != nil {
		return err
	}

	var firstErr error
	startup := s.takeStartup()
	due := dueAt(cfg.Freq, cfg.Weekday, cfg.Monthday, cfg.Time, now, s.Location())
	catchUp := false
	if !due.IsZero() && due.Before(s.startAt) {
		// 早于服务启动时刻的执行点属于停机期间错过；仅首次 Tick 且有过备份记录时补做一次。
		if startup && cfg.LastAt > 0 {
			catchUp = true
		} else {
			due = time.Time{}
		}
	}
	if !due.IsZero() && cfg.LastAt < due.UnixMilli() {
		if _, runErr := s.Run(KindAuto); runErr != nil {
			s.recordError(runErr)
			firstErr = runErr
		} else {
			// 先记录 last_at，避免清理失败导致下一分钟重复生成备份。
			if setErr := s.st.SetSetting(SettingLastAt, strconv.FormatInt(now.UnixMilli(), 10)); setErr != nil {
				s.errorf("写入 backup.last_at 失败: %v", setErr)
				firstErr = setErr
			} else if n, pruneErr := s.Prune(cfg.Keep); pruneErr != nil {
				s.recordError(pruneErr)
				firstErr = pruneErr
			} else {
				if clearErr := s.st.SetSetting(SettingLastError, ""); clearErr != nil {
					s.errorf("清空 backup.last_error 失败: %v", clearErr)
					firstErr = clearErr
				}
				if catchUp {
					s.infof("补做错过的自动备份完成（清理 %d 份）", n)
				} else {
					s.infof("自动备份完成（清理 %d 份）", n)
				}
			}
		}
	}

	if err := s.maintenance(now); err != nil {
		s.errorf("每日清理任务失败: %v", err)
		if firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

// takeStartup 返回本次 Tick 是否为启动后的首次检查，并消费该标记。
func (s *Service) takeStartup() bool {
	s.startupMu.Lock()
	defer s.startupMu.Unlock()
	v := s.startupPending
	s.startupPending = false
	return v
}

// recordError 把最近一次自动备份错误写入 backup.last_error。
func (s *Service) recordError(err error) {
	s.errorf("自动备份失败: %v", err)
	if setErr := s.st.SetSetting(SettingLastError, err.Error()); setErr != nil {
		s.errorf("写入 backup.last_error 失败: %v", setErr)
	}
}

// maintenance 在本地时间每天 03:30 之后执行一次清理：彻底删除满 90 天的条目与过期令牌。
func (s *Service) maintenance(now time.Time) error {
	local := now.In(s.Location())
	if local.Hour() < maintHour || (local.Hour() == maintHour && local.Minute() < maintMinute) {
		return nil
	}
	day := local.Format("2006-01-02")

	s.schedMu.Lock()
	defer s.schedMu.Unlock()
	if s.maintDay == day {
		return nil
	}
	nDel, err := s.st.PurgeDeleted(store.DeletedKeepDays)
	if err != nil {
		return fmt.Errorf("清理已删除条目失败: %w", err)
	}
	nSess, err := s.st.PurgeExpiredSessions()
	if err != nil {
		return fmt.Errorf("清理过期令牌失败: %w", err)
	}
	s.maintDay = day
	s.infof("每日清理完成：删除满 %d 天条目 %d 条，过期令牌 %d 条", store.DeletedKeepDays, nDel, nSess)
	return nil
}
