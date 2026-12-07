package repository

import (
	"context"
	"errors"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

var ErrTransactionTagFilterUnavailable = errors.New("当前数据库不支持安全的标签筛选，请移除标签条件后重试")

// All consumers start from the same unpaginated, user-scoped query.
func transactionQuery(db *gorm.DB, filter TransactionFilter) (*gorm.DB, error) {
	query := db.Model(&model.Transaction{}).Where("user_id = ?", filter.UserID)

	if filter.StartDate != nil {
		query = query.Where("transaction_date >= ?", filter.StartDate)
	}
	if filter.EndDate != nil {
		query = query.Where("transaction_date <= ?", filter.EndDate)
	}
	if filter.Type != "" {
		query = query.Where("type = ?", filter.Type)
	}
	if filter.AccountID != "" {
		query = query.Where("account_id = ? OR to_account_id = ?", filter.AccountID, filter.AccountID)
	}
	if filter.CategoryID != "" {
		query = query.Where("category_id = ?", filter.CategoryID)
	}
	amountExpression := "amount_cents"
	if filter.StatisticsScope {
		amountExpression = statisticsAmountSQL
	}
	if filter.MinAmount != nil {
		minimum, err := filter.MinAmount.MinorUnits()
		if err != nil {
			return nil, err
		}
		query = query.Where("("+amountExpression+") >= ?", minimum.Cents())
	}
	if filter.MaxAmount != nil {
		maximum, err := filter.MaxAmount.MinorUnits()
		if err != nil {
			return nil, err
		}
		query = query.Where("("+amountExpression+") <= ?", maximum.Cents())
	}
	if filter.Keyword != "" {
		query = query.Where("remark LIKE ?", "%"+filter.Keyword+"%")
	}
	if filter.StatisticsScope {
		query = applySpendingStatisticsScope(query)
	} else if !filter.IncludeSystem {
		query = query.Where("COALESCE(source, '') <> ?", "system")
	}

	if filter.MemberID != "" {
		query = query.Where("member_id = ?", filter.MemberID)
	}
	if filter.UnassignedMember {
		query = query.Where("member_id IS NULL OR member_id = ''")
	}
	if filter.Uncategorized {
		query = query.Where("category_id IS NULL OR category_id = ''")
	}
	if filter.TagName != "" {
		var err error
		query, err = applyExactTransactionTag(query, filter.TagName)
		if err != nil {
			return nil, err
		}
	}
	return query, nil
}

type TransactionSummary struct {
	Income  money.Amount `json:"income"`
	Expense money.Amount `json:"expense"`
	Net     money.Amount `json:"net" gorm:"-"`
}

func (r *TransactionRepository) FilterSummary(filter TransactionFilter) (*TransactionSummary, error) {
	query, err := transactionQuery(r.db, filter)
	if err != nil {
		return nil, err
	}
	var raw struct {
		Income  money.ExactAmount
		Expense money.ExactAmount
	}
	amountExpression := "amount_cents"
	if filter.StatisticsScope {
		amountExpression = statisticsAmountSQL
	}
	err = query.Select("COALESCE(SUM(CASE WHEN type = 'income' THEN amount_cents ELSE 0 END), 0) AS income, COALESCE(SUM(CASE WHEN type = 'expense' THEN " + amountExpression + " ELSE 0 END), 0) AS expense").Scan(&raw).Error
	if err != nil {
		return nil, err
	}
	summary := TransactionSummary{Income: raw.Income.Amount(), Expense: raw.Expense.Amount()}
	summary.Net, err = summary.Income.SubChecked(summary.Expense)
	if err != nil {
		return nil, errors.New("transaction summary exceeds money range")
	}
	return &summary, nil
}

func applyExactTransactionTag(query *gorm.DB, tag string) (*gorm.DB, error) {
	switch query.Dialector.Name() {
	case "sqlite":
		// Invalid historical JSON and non-array roots behave as no tags. A scalar
		// or a nested array must never masquerade as a top-level string label.
		safe := "CASE WHEN json_valid(tags) THEN CASE WHEN json_type(tags) = 'array' THEN tags ELSE '[]' END ELSE '[]' END"
		return query.Where("EXISTS (SELECT 1 FROM json_each("+safe+") AS label WHERE label.type = 'text' AND label.value = ?)", tag), nil
	case "mysql":
		// JSON_TABLE is available in MySQL 8 / MariaDB 10.6+. Probe only when
		// requested; older servers keep every pre-existing query working.
		var n int
		if err := query.Session(&gorm.Session{NewDB: true}).Raw("SELECT COUNT(*) FROM JSON_TABLE('[]', '$[*]' COLUMNS (idx FOR ORDINALITY)) AS label").Scan(&n).Error; err != nil {
			if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
				return nil, err
			}
			if contextErr := query.Statement.Context.Err(); contextErr != nil {
				return nil, contextErr
			}
			return nil, ErrTransactionTagFilterUnavailable
		}
		safe := "CASE WHEN JSON_VALID(tags) THEN CASE WHEN JSON_TYPE(tags) = 'ARRAY' THEN tags ELSE '[]' END ELSE '[]' END"
		value := "JSON_EXTRACT(" + safe + ", CONCAT('$[', label.idx - 1, ']'))"
		return query.Where("EXISTS (SELECT 1 FROM JSON_TABLE("+safe+", '$[*]' COLUMNS (idx FOR ORDINALITY)) AS label WHERE JSON_TYPE("+value+") = 'STRING' AND BINARY JSON_UNQUOTE("+value+") = BINARY ?)", tag), nil
	case "postgres":
		var version int
		if err := query.Session(&gorm.Session{NewDB: true}).Raw("SELECT current_setting('server_version_num')::int").Scan(&version).Error; err != nil {
			return nil, err
		}
		if version < 160000 {
			return nil, ErrTransactionTagFilterUnavailable
		}
		safe := "CASE WHEN pg_input_is_valid(tags, 'jsonb') THEN CASE WHEN jsonb_typeof(tags::jsonb) = 'array' THEN tags::jsonb ELSE '[]'::jsonb END ELSE '[]'::jsonb END"
		return query.Where("EXISTS (SELECT 1 FROM jsonb_array_elements("+safe+") AS label(value) WHERE label.value = to_jsonb(CAST(? AS text)))", tag), nil
	default:
		return nil, ErrTransactionTagFilterUnavailable
	}
}
