package repository

import (
	"errors"
	"time"

	"github.com/sky/personal-ledger/internal/money"
)

type TransactionCSVRow struct {
	Date         time.Time
	Type         string
	Amount       money.Amount
	Remark       string
	CategoryName string
	AccountName  string
}

func (r *TransactionRepository) VisitCSVRows(filter TransactionFilter, legacyOrder bool, visit func(TransactionCSVRow) error) (err error) {
	ctx := r.db.Statement.Context
	if err := ctx.Err(); err != nil {
		return err
	}
	scoped, err := transactionQuery(r.db, filter)
	if err != nil {
		return err
	}
	scoped = scoped.Select("id", "user_id", "transaction_date", "created_at", "type", "amount_cents", "remark", "account_id", "category_id")
	query := r.db.Table("(?) AS csv_transactions", scoped).
		Select(`csv_transactions.transaction_date, csv_transactions.type, csv_transactions.amount_cents,
			COALESCE(csv_transactions.remark, ''),
			COALESCE(categories.name, ''), COALESCE(accounts.name, '')`).
		Joins("LEFT JOIN categories ON categories.id = csv_transactions.category_id AND categories.user_id = csv_transactions.user_id").
		Joins("LEFT JOIN accounts ON accounts.id = csv_transactions.account_id AND accounts.user_id = csv_transactions.user_id AND accounts.deleted_at IS NULL").
		Order("csv_transactions.transaction_date DESC")
	if !legacyOrder {
		query = query.Order("csv_transactions.created_at DESC, csv_transactions.id DESC")
	}
	rows, err := query.Rows()
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	var row TransactionCSVRow
	for rows.Next() {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := rows.Scan(&row.Date, &row.Type, &row.Amount, &row.Remark, &row.CategoryName, &row.AccountName); err != nil {
			return err
		}
		if err := visit(row); err != nil {
			return err
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return ctx.Err()
}
