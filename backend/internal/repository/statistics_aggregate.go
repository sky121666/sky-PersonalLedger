package repository

import (
	"time"

	"github.com/sky/personal-ledger/internal/money"
)

func (r *AccountLogRepository) LatestExactBalancesAt(userID uint, at time.Time) ([]AccountBalanceSnapshot, error) {
	var rows []struct {
		AccountID string
		Balance   money.ExactAmount
	}
	if err := r.db.Raw(`
		SELECT current_log.account_id, current_log.balance_after_cents AS balance
		FROM account_logs AS current_log
		WHERE current_log.user_id = ?
		  AND current_log.created_at <= ?
		  AND NOT EXISTS (
			SELECT 1
			FROM account_logs AS newer_log
			WHERE newer_log.user_id = current_log.user_id
			  AND newer_log.account_id = current_log.account_id
			  AND newer_log.created_at <= ?
			  AND (
				newer_log.created_at > current_log.created_at
				OR (newer_log.created_at = current_log.created_at AND newer_log.id > current_log.id)
			  )
		  )
		ORDER BY current_log.account_id ASC
	`, userID, at, at).Scan(&rows).Error; err != nil {
		return nil, err
	}
	snapshots := make([]AccountBalanceSnapshot, len(rows))
	for index, row := range rows {
		snapshots[index] = AccountBalanceSnapshot{AccountID: row.AccountID, Balance: row.Balance.Amount()}
	}
	return snapshots, nil
}
