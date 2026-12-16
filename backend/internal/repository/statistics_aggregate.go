package repository

import (
	"strconv"
	"strings"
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

// Build boundaries in ledger time. Explicit types avoid timestamp coercion
// when the database combines the bound values into a derived table.
func statisticsHistoricalBalanceSQL(dialect string, periods int) string {
	point := "?"
	switch dialect {
	case "postgres":
		point = "CAST(? AS timestamptz)"
	case "mysql", "mariadb":
		point = "CAST(? AS DATETIME(6))"
	}
	cutoffs := make([]string, periods)
	for i := range cutoffs {
		cutoffs[i] = "SELECT " + strconv.Itoa(i) + " AS bucket, " + point + " AS boundary_at"
	}
	// One indexed lookup per account and month. The log store may be
	// independent of the accounts table, including for archived accounts.
	return `
		SELECT cutoffs.bucket, logged.account_id, (
			SELECT l.balance_after_cents
			FROM account_logs AS l
			WHERE l.user_id = ? AND l.account_id = logged.account_id
			  AND l.created_at < cutoffs.boundary_at
			ORDER BY l.created_at DESC, l.id DESC
			LIMIT 1
		) AS balance
		FROM (SELECT DISTINCT account_id FROM account_logs WHERE user_id = ?) AS logged
		CROSS JOIN (` + strings.Join(cutoffs, " UNION ALL ") + `) AS cutoffs`
}

// LatestExactBalancesBeforeMonths returns each account's last balance strictly
// before each boundary, in the supplied month order. A missing log leaves the
// initial balance applicable, while zero is an actual recorded balance.
func (r *AccountLogRepository) LatestExactBalancesBeforeMonths(userID uint, boundaries []time.Time) ([][]AccountBalanceSnapshot, error) {
	result := make([][]AccountBalanceSnapshot, len(boundaries))
	if len(boundaries) == 0 {
		return result, nil
	}

	args := make([]any, 0, len(boundaries)+2)
	args = append(args, userID, userID)
	for _, at := range boundaries {
		args = append(args, at)
	}
	query := statisticsHistoricalBalanceSQL(r.db.Dialector.Name(), len(boundaries))
	var rows []struct {
		Bucket    int
		AccountID string
		Balance   *money.ExactAmount
	}
	if err := r.db.Raw(query, args...).Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		if row.Balance != nil {
			result[row.Bucket] = append(result[row.Bucket], AccountBalanceSnapshot{
				AccountID: row.AccountID, Balance: row.Balance.Amount(),
			})
		}
	}
	return result, nil
}
