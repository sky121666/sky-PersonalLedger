package service

import (
	"context"
	"encoding/csv"
	"fmt"
	"io"

	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func writeTransactionCSV(ctx context.Context, repo *repository.TransactionRepository, filter repository.TransactionFilter, output io.Writer, legacy bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	bom := []byte{0xEF, 0xBB, 0xBF}
	written, err := output.Write(bom)
	if err != nil {
		return err
	}
	if written != len(bom) {
		return io.ErrShortWrite
	}
	writer := csv.NewWriter(output)
	header := []string{"日期", "类型", "分类", "金额", "账户", "备注"}
	dateLayout := "2006-01-02 15:04"
	if legacy {
		header = []string{"日期", "类型", "分类", "账户", "金额", "备注"}
		dateLayout = "2006-01-02"
	}
	if err := writer.Write(header); err != nil {
		return err
	}
	record := make([]string, 6)
	err = withConsistentReadSnapshot(repo.DB().WithContext(ctx), func(snapshot *gorm.DB) error {
		return repository.NewTransactionRepository(snapshot).VisitCSVRows(filter, legacy, func(row repository.TransactionCSVRow) error {
			kind := "支出"
			if row.Type == "income" {
				kind = "收入"
			} else if row.Type == "transfer" {
				kind = "转账"
			}
			amount := row.Amount.Float64()
			if legacy {
				amount = float64(row.Amount)
			}
			record[0], record[1], record[2] = row.Date.Format(dateLayout), kind, row.CategoryName
			record[3], record[4], record[5] = fmt.Sprintf("%.2f", amount), row.AccountName, row.Remark
			if legacy {
				record[3], record[4] = record[4], record[3]
			}
			return writer.Write(record)
		})
	})
	if err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		return err
	}
	return ctx.Err()
}
