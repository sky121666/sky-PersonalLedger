package service

import (
	"context"
	"io"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
)

func (s *TransactionService) WriteExportCSV(ctx context.Context, userID uint, startDate, endDate *time.Time, output io.Writer) error {
	return writeTransactionCSV(ctx, s.txRepo, repository.TransactionFilter{
		UserID: userID, StartDate: startDate, EndDate: endDate, IncludeSystem: true,
	}, output, true)
}

func (s *TransactionService) ExportWithContext(ctx context.Context, userID uint, startDate, endDate *time.Time) ([]model.Transaction, error) {
	transactions, err := s.txRepo.WithContext(ctx).GetAllForExport(userID, startDate, endDate)
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return transactions, nil
}
