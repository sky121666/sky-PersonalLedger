package service

import (
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

var (
	ErrInvalidAdjustment     = errors.New("请填写校准原因，并检查余额和差额是否有效")
	ErrAdjustmentUnavailable = errors.New("仅支持校准未归档的普通资产账户")
	ErrAdjustmentStale       = errors.New("账户余额已变化，请核对最新余额后重新校准")
)

type AccountAdjustmentRequest struct {
	ExpectedBalance money.Amount
	ActualBalance   money.Amount
	Reason          string
	RequestID       string
}

type AccountAdjustmentResult struct {
	AccountID     string       `json:"account_id"`
	BalanceBefore money.Amount `json:"balance_before"`
	BalanceAfter  money.Amount `json:"balance_after"`
	Difference    money.Amount `json:"difference"`
	LogID         string       `json:"log_id"`
}

func exactAdjustmentAmount(amount money.Amount) bool {
	minor, err := amount.MinorUnits()
	return err == nil && money.FromCents(minor.Cents()) == amount
}

func adjustableAsset(kind string) bool {
	switch kind {
	case "cash", "bank_card", "alipay", "wechat", "savings", "investment", "fund", "stock", "crypto", "prepaid", "qq_pay", "jd_pay", "apple_pay", "other":
		return true
	}
	return false
}

func (s *AccountService) AdjustBalance(id string, userID uint, req AccountAdjustmentRequest) (*AccountAdjustmentResult, error) {
	req.Reason = strings.TrimSpace(req.Reason)
	delta, err := req.ActualBalance.SubChecked(req.ExpectedBalance)
	if err != nil || delta == 0 || req.Reason == "" || utf8.RuneCountInString(req.Reason) > 500 ||
		strings.ContainsRune(req.Reason, 0) || strings.TrimSpace(req.RequestID) == "" || len(req.RequestID) > 128 {
		return nil, ErrInvalidAdjustment
	}
	expected, err := req.ExpectedBalance.MinorUnits()
	if err != nil || money.FromCents(expected.Cents()) != req.ExpectedBalance || !exactAdjustmentAmount(req.ActualBalance) {
		return nil, ErrInvalidAdjustment
	}
	// Scope keys to the owner, including across different accounts. The log is
	// the durable receipt, so replay never applies a second delta.
	logID := uuid.NewSHA1(uuid.NameSpaceOID, []byte(fmt.Sprintf("account-adjustment:%d:%s", userID, req.RequestID))).String()
	receipt := AccountAdjustmentResult{id, req.ExpectedBalance, req.ActualBalance, delta, logID}
	replay := func(db *gorm.DB) error {
		var log model.AccountLog
		if err := db.First(&log, "id = ? AND user_id = ?", logID, userID).Error; err != nil {
			return err
		}
		if log.Type != "adjustment" || log.AccountID != id || log.BalanceBefore != req.ExpectedBalance ||
			log.BalanceAfter != req.ActualBalance || log.Amount != delta || log.Remark != req.Reason {
			return ErrTransactionIdempotencyConflict
		}
		return nil
	}
	var inserting bool
	err = financeWriteTransaction(s.repo.DB(), func(tx *gorm.DB) error {
		var account struct {
			Type                string
			IsArchived          bool
			DebtTrackingMode    string
			CurrentBalanceCents int64
		}
		err := financeQueryForUpdate(tx.Model(&model.Account{})).Where("id = ? AND user_id = ?", id, userID).Take(&account).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrAccountNotFound
		}
		if err != nil {
			return err
		}
		if err := replay(tx); !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if account.IsArchived || account.DebtTrackingMode != model.DebtModeLegacy || !adjustableAsset(account.Type) {
			return ErrAdjustmentUnavailable
		}
		if account.CurrentBalanceCents != expected.Cents() {
			return ErrAdjustmentStale
		}
		if err := updateAccountBalanceForUserTx(tx, id, userID, delta); err != nil {
			return err
		}
		// A valid individual balance can still overflow the account list totals.
		if _, err := NewAccountService(repository.NewAccountRepository(tx)).GetSummary(userID); err != nil {
			if errors.Is(err, ErrAccountSummaryOverflow) {
				return ErrInvalidAdjustment
			}
			return err
		}
		inserting = true
		return tx.Create(&model.AccountLog{
			ID: logID, UserID: userID, AccountID: id, Type: "adjustment", Amount: delta,
			BalanceBefore: req.ExpectedBalance, BalanceAfter: req.ActualBalance, Remark: req.Reason,
		}).Error
	})
	// Parallel attempts on different account rows can race on the same log ID.
	// Check the winning receipt after rollback, also on databases aborting the transaction.
	if err != nil && inserting {
		if winner := replay(s.repo.DB()); winner == nil || errors.Is(winner, ErrTransactionIdempotencyConflict) {
			err = winner
		}
	}
	if err != nil {
		return nil, err
	}
	return &receipt, nil
}
