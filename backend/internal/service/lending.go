package service

import (
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

var (
	ErrLendingNotFound         = errors.New("lending not found")
	ErrLendingRecordNotFound   = errors.New("lending record not found")
	ErrInvalidAmount           = errors.New("invalid amount")
	ErrInvalidDateTime         = errors.New("invalid date time format")
	ErrAlreadySettled          = errors.New("lending already settled")
	ErrConcurrentBalanceUpdate = errors.New("concurrent balance update")
	ErrLendingOverpayment      = errors.New("repayment exceeds remaining balance")
	ErrInvalidLendingPatch     = errors.New("invalid lending patch")
	ErrLendingHasBalance       = errors.New("lending still has an outstanding balance")
)

func parseDateTime(s string) (time.Time, error) {
	parsed, err := parseTransactionDate(s)
	if err == nil {
		return parsed, nil
	}
	// Older Web clients saved this exact local value in pending repayments.
	// Accept it without rewriting the payload used by the idempotency claim.
	if parsed, err := time.ParseInLocation("2006-01-02T15:04", s, time.Local); err == nil {
		return parsed, nil
	}
	return time.Time{}, ErrInvalidDateTime
}

type LendingService struct {
	repo          *repository.LendingRepository
	accountRepo   *repository.AccountRepository
	txRepo        *repository.TransactionRepository
	categoryRepo  *repository.CategoryRepository
	accountLogSvc *AccountLogService
	uploadService *UploadService
}

func (s *LendingService) WithUploadService(uploadService *UploadService) *LendingService {
	s.uploadService = uploadService
	return s
}

func NewLendingService(
	repo *repository.LendingRepository,
	accountRepo *repository.AccountRepository,
	txRepo *repository.TransactionRepository,
	categoryRepo *repository.CategoryRepository,
	accountLogSvc *AccountLogService,
) *LendingService {
	return &LendingService{
		repo:          repo,
		accountRepo:   accountRepo,
		txRepo:        txRepo,
		categoryRepo:  categoryRepo,
		accountLogSvc: accountLogSvc,
	}
}

type CreateLendingRequest struct {
	IdempotencyKey    string       `json:"idempotency_key" binding:"required,max=128"`
	Type              string       `json:"type" binding:"required,oneof=lend_out borrow_in"`
	ContactName       string       `json:"contact_name" binding:"required"`
	ContactPhone      string       `json:"contact_phone"`
	ContactRemark     string       `json:"contact_remark"`
	Principal         money.Amount `json:"principal" binding:"required,gt=0"`
	InterestRate      *float64     `json:"interest_rate"`
	LendDate          string       `json:"lend_date" binding:"required"`
	DueDate           *string      `json:"due_date"`
	AccountID         *string      `json:"account_id"`
	Remark            string       `json:"remark"`
	Evidence          string       `json:"evidence"`
	CreateTransaction bool         `json:"create_transaction"`
}

func (s *LendingService) Create(userID uint, req CreateLendingRequest) (*model.Lending, error) {
	principalMinor, err := req.Principal.MinorUnits()
	if err != nil || principalMinor.Cents() <= 0 {
		return nil, ErrInvalidAmount
	}
	req.Principal = roundMoney(req.Principal)
	lendDate, err := parseDateTime(req.LendDate)
	if err != nil {
		return nil, err
	}
	evidence, err := normalizeCreateAttachmentEvidence(req.Evidence)
	if err != nil {
		return nil, err
	}
	accountID := normalizeOptionalString(req.AccountID)

	lending := &model.Lending{
		ID:             uuid.New().String(),
		UserID:         userID,
		Type:           req.Type,
		ContactName:    req.ContactName,
		ContactPhone:   req.ContactPhone,
		ContactRemark:  req.ContactRemark,
		Principal:      req.Principal,
		InterestRate:   req.InterestRate,
		CurrentBalance: req.Principal,
		TotalRepaid:    0,
		LendDate:       lendDate,
		AccountID:      accountID,
		Remark:         req.Remark,
		Evidence:       evidence,
		IsSettled:      false,
	}

	if req.DueDate != nil {
		dueDate, err := parseDateTime(*req.DueDate)
		if err != nil {
			return nil, err
		}
		lending.DueDate = &dueDate
	}

	if err := financeWriteTransaction(s.txRepo.DB(), func(txdb *gorm.DB) error {
		if req.IdempotencyKey != "" {
			id, replay, err := claimCreationRequest(txdb, userID, "lending_create", req.IdempotencyKey, req)
			if err != nil {
				return err
			}
			if replay {
				*lending = model.Lending{}
				if err := repository.FinanceQueryForUpdate(txdb).First(lending, "id = ? AND user_id = ?", id, userID).Error; err != nil {
					if errors.Is(err, gorm.ErrRecordNotFound) {
						return ErrCreationRequestUnavailable
					}
					return err
				}
				return nil
			}
			lending.ID = id
		}
		var account *model.Account
		if accountID != nil {
			foundAccount, err := getAccountForUserTx(txdb, *accountID, userID)
			if err != nil {
				return err
			}
			account = foundAccount
		}

		if err := txdb.Create(lending).Error; err != nil {
			return err
		}

		if req.CreateTransaction && account != nil {
			var txType string
			var cashFlowDelta money.Amount
			if req.Type == "lend_out" {
				txType = "expense"
				cashFlowDelta = req.Principal.Negate()
			} else {
				txType = "income"
				cashFlowDelta = req.Principal
			}
			transaction, err := s.createLendingTransactionTx(txdb, userID, lending.ID, account.ID, txType, req.Principal, lendDate, "借贷: "+req.ContactName)
			if err != nil {
				return err
			}
			balanceDelta, err := accountBalanceDeltaTx(txdb, userID, account.ID, cashFlowDelta)
			if err != nil {
				return err
			}
			if err := applyAccountBalanceMutationTx(
				txdb,
				s.accountLogSvc,
				userID,
				account.ID,
				txType,
				req.Principal,
				balanceDelta,
				&transaction.ID,
				nil,
				&lending.ID,
				transaction.Remark,
				true,
			); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}

	return s.repo.GetByID(lending.ID)
}

func (s *LendingService) GetByID(id string, userID uint) (*model.Lending, error) {
	lending, err := s.repo.GetByID(id)
	if err != nil {
		return nil, ErrLendingNotFound
	}
	if lending.UserID != userID {
		return nil, ErrLendingNotFound
	}
	return lending, nil
}

func (s *LendingService) List(userID uint, includeSettled bool) ([]*model.Lending, error) {
	return s.repo.GetByUserID(userID, includeSettled)
}

type UpdateLendingRequest struct {
	ContactName   string   `json:"contact_name"`
	ContactPhone  string   `json:"contact_phone"`
	ContactRemark string   `json:"contact_remark"`
	InterestRate  *float64 `json:"interest_rate"`
	DueDate       *string  `json:"due_date"`
	Remark        string   `json:"remark"`
	Evidence      string   `json:"evidence"`
}

type PatchLendingRequest struct {
	ContactName   Optional[string]  `json:"contact_name"`
	ContactPhone  Optional[string]  `json:"contact_phone"`
	ContactRemark Optional[string]  `json:"contact_remark"`
	InterestRate  Optional[float64] `json:"interest_rate"`
	DueDate       Optional[string]  `json:"due_date"`
	Remark        Optional[string]  `json:"remark"`
	Evidence      Optional[string]  `json:"evidence"`
}

func (s *LendingService) Patch(id string, userID uint, req PatchLendingRequest) (*model.Lending, error) {
	if s.uploadService != nil {
		releaseStorage := acquireAttachmentStorageRead()
		defer releaseStorage()
		if !AttachmentStorageAvailable(userID) {
			return nil, ErrAttachmentRecoveryPending
		}
	}
	lending, err := s.GetByID(id, userID)
	if err != nil {
		return nil, err
	}
	updates := map[string]any{}
	if req.ContactName.Set {
		if req.ContactName.Null || req.ContactName.Value == "" {
			return nil, ErrInvalidLendingPatch
		}
		updates["contact_name"] = req.ContactName.Value
	}
	for column, field := range map[string]Optional[string]{
		"contact_phone":  req.ContactPhone,
		"contact_remark": req.ContactRemark,
		"remark":         req.Remark,
	} {
		if field.Set {
			if field.Null {
				updates[column] = ""
			} else {
				updates[column] = field.Value
			}
		}
	}
	if req.Evidence.Set {
		if req.Evidence.Null {
			updates["evidence"] = ""
		} else {
			evidence, err := normalizeAttachmentEvidence(req.Evidence.Value, userID, "lendings", exactAttachmentRef(id))
			if err != nil {
				return nil, err
			}
			if s.uploadService != nil {
				if err := s.uploadService.validateStoredAttachmentPaths(userID, evidence); err != nil {
					return nil, err
				}
			}
			updates["evidence"] = evidence
		}
	}
	if req.InterestRate.Set {
		if req.InterestRate.Null {
			updates["interest_rate"] = nil
		} else if req.InterestRate.Value < 0 || req.InterestRate.Value > 100 {
			return nil, ErrInvalidLendingPatch
		} else {
			updates["interest_rate"] = req.InterestRate.Value
		}
	}
	if req.DueDate.Set {
		if req.DueDate.Null || req.DueDate.Value == "" {
			updates["due_date"] = nil
		} else {
			dueDate, err := parseDateTime(req.DueDate.Value)
			if err != nil {
				return nil, err
			}
			updates["due_date"] = &dueDate
		}
	}
	if len(updates) == 0 {
		return lending, nil
	}
	result := s.txRepo.DB().Model(&model.Lending{}).
		Where("id = ? AND user_id = ? AND updated_at = ?", id, userID, lending.UpdatedAt).
		Updates(updates)
	if result.Error != nil {
		return nil, result.Error
	}
	if result.RowsAffected != 1 {
		return nil, ErrConcurrentBalanceUpdate
	}
	return s.repo.GetByID(id)
}

func (s *LendingService) Update(id string, userID uint, req UpdateLendingRequest) (*model.Lending, error) {
	if s.uploadService != nil {
		releaseStorage := acquireAttachmentStorageRead()
		defer releaseStorage()
		if !AttachmentStorageAvailable(userID) {
			return nil, ErrAttachmentRecoveryPending
		}
	}
	lending, err := s.GetByID(id, userID)
	if err != nil {
		return nil, err
	}

	lending.ContactName = req.ContactName
	lending.ContactPhone = req.ContactPhone
	lending.ContactRemark = req.ContactRemark
	lending.InterestRate = req.InterestRate
	lending.Remark = req.Remark
	lending.Evidence, err = normalizeAttachmentEvidence(req.Evidence, userID, "lendings", exactAttachmentRef(id))
	if err != nil {
		return nil, err
	}
	if s.uploadService != nil {
		if err := s.uploadService.validateStoredAttachmentPaths(userID, lending.Evidence); err != nil {
			return nil, err
		}
	}

	if req.DueDate != nil {
		dueDate, err := parseDateTime(*req.DueDate)
		if err != nil {
			return nil, err
		}
		lending.DueDate = &dueDate
	} else {
		lending.DueDate = nil
	}

	if err := s.txRepo.DB().Model(&model.Lending{}).
		Where("id = ? AND user_id = ?", id, userID).
		Updates(map[string]any{
			"contact_name":   lending.ContactName,
			"contact_phone":  lending.ContactPhone,
			"contact_remark": lending.ContactRemark,
			"interest_rate":  lending.InterestRate,
			"due_date":       lending.DueDate,
			"remark":         lending.Remark,
			"evidence":       lending.Evidence,
		}).Error; err != nil {
		return nil, err
	}

	return s.repo.GetByID(id)
}

func (s *LendingService) Delete(id string, userID uint) error {
	return financeWriteTransaction(s.txRepo.DB(), func(txdb *gorm.DB) error {
		var lending model.Lending
		if err := financeQueryForUpdate(txdb).First(&lending, "id = ? AND user_id = ?", id, userID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrLendingNotFound
			}
			return err
		}
		if lending.CurrentBalance.Cents() != 0 {
			return ErrLendingHasBalance
		}
		result := txdb.Where("id = ? AND user_id = ? AND current_balance_cents = 0", lending.ID, userID).Delete(&model.Lending{})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrLendingNotFound
		}
		return nil
	})
}

type RecordRepaymentRequest struct {
	IdempotencyKey    string       `json:"idempotency_key,omitempty" binding:"max=128"`
	Amount            money.Amount `json:"amount" binding:"required,gt=0"`
	RecordDate        string       `json:"record_date" binding:"required"`
	AccountID         *string      `json:"account_id"`
	Remark            string       `json:"remark"`
	Evidence          string       `json:"evidence"`
	CreateTransaction bool         `json:"create_transaction"`
}

func (s *LendingService) RecordRepayment(lendingID string, userID uint, req RecordRepaymentRequest) (*model.Lending, error) {
	if s.uploadService != nil {
		releaseStorage := acquireAttachmentStorageRead()
		defer releaseStorage()
		if !AttachmentStorageAvailable(userID) {
			return nil, ErrAttachmentRecoveryPending
		}
	}
	amountMinor, err := req.Amount.MinorUnits()
	if err != nil || amountMinor.Cents() <= 0 {
		return nil, ErrInvalidAmount
	}

	recordDate, err := parseDateTime(req.RecordDate)
	if err != nil {
		return nil, err
	}
	accountID := normalizeOptionalString(req.AccountID)
	evidence, err := normalizeAttachmentEvidence(req.Evidence, userID, "lendings", lendingRepaymentAttachmentRef(lendingID))
	if err != nil {
		return nil, err
	}
	if s.uploadService != nil {
		if err := s.uploadService.validateStoredAttachmentPaths(userID, evidence); err != nil {
			return nil, err
		}
	}

	if err := financeWriteTransaction(s.txRepo.DB(), func(txdb *gorm.DB) error {
		var lending model.Lending
		if err := financeQueryForUpdate(txdb).
			First(&lending, "id = ? AND user_id = ?", lendingID, userID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrLendingNotFound
			}
			return err
		}
		if replay, err := claimRepaymentRequest(txdb, userID, "lending", lendingID, req.IdempotencyKey, req); err != nil || replay {
			return err
		}
		if lending.IsSettled || lending.CurrentBalance <= 0 {
			return ErrAlreadySettled
		}

		repaymentAmount := roundMoney(req.Amount)
		repaymentMinor, err := repaymentAmount.MinorUnits()
		if err != nil {
			return ErrInvalidAmount
		}
		balanceMinor, err := lending.CurrentBalance.MinorUnits()
		if err != nil {
			return ErrInvalidAmount
		}
		repaidMinor, err := lending.TotalRepaid.MinorUnits()
		if err != nil {
			return ErrInvalidAmount
		}
		if repaymentMinor.Cents() > balanceMinor.Cents() {
			return ErrLendingOverpayment
		}

		nextBalance, err := lending.CurrentBalance.SubChecked(repaymentAmount)
		if err != nil {
			return ErrInvalidAmount
		}
		nextTotalRepaid, err := lending.TotalRepaid.AddChecked(repaymentAmount)
		if err != nil {
			return ErrInvalidAmount
		}
		isSettled := lending.IsSettled
		settledAt := lending.SettledAt
		if nextBalance == 0 {
			nextBalance = 0
			isSettled = true
			now := time.Now()
			settledAt = &now
		}

		result := txdb.Model(&model.Lending{}).
			Where(
				"id = ? AND user_id = ? AND current_balance_cents = ? AND total_repaid_cents = ? AND is_settled = ?",
				lending.ID,
				userID,
				balanceMinor.Cents(),
				repaidMinor.Cents(),
				lending.IsSettled,
			).
			Updates(map[string]any{
				"current_balance_cents": nextBalance,
				"total_repaid_cents":    nextTotalRepaid,
				"is_settled":            isSettled,
				"settled_at":            settledAt,
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrConcurrentBalanceUpdate
		}

		var account *model.Account
		if accountID != nil {
			foundAccount, err := getAccountForUserTx(txdb, *accountID, userID)
			if err != nil {
				return err
			}
			account = foundAccount
		}

		var transactionID *string
		if req.CreateTransaction && account != nil {
			var txType string
			var cashFlowDelta money.Amount
			if lending.Type == "lend_out" {
				txType = "income"
				cashFlowDelta = repaymentAmount
			} else {
				txType = "expense"
				cashFlowDelta = repaymentAmount.Negate()
			}
			transaction, err := s.createLendingTransactionTx(txdb, userID, lendingID, account.ID, txType, repaymentAmount, recordDate, "还款: "+lending.ContactName)
			if err != nil {
				return err
			}
			transactionID = &transaction.ID
			balanceDelta, err := accountBalanceDeltaTx(txdb, userID, account.ID, cashFlowDelta)
			if err != nil {
				return err
			}
			if err := applyAccountBalanceMutationTx(
				txdb,
				s.accountLogSvc,
				userID,
				account.ID,
				txType,
				repaymentAmount,
				balanceDelta,
				&transaction.ID,
				nil,
				&lending.ID,
				transaction.Remark,
				true,
			); err != nil {
				return err
			}
		}

		record := &model.LendingRecord{
			ID:            uuid.New().String(),
			LendingID:     lendingID,
			UserID:        userID,
			Type:          "repay",
			Amount:        repaymentAmount,
			RecordDate:    recordDate,
			AccountID:     accountID,
			TransactionID: transactionID,
			Remark:        req.Remark,
			Evidence:      evidence,
		}

		if err := txdb.Create(record).Error; err != nil {
			return err
		}

		return nil
	}); err != nil {
		return nil, err
	}

	return s.repo.GetByID(lendingID)
}

func normalizeOptionalString(value *string) *string {
	if value == nil || *value == "" {
		return nil
	}
	return value
}

func (s *LendingService) createLendingTransactionTx(txdb *gorm.DB, userID uint, lendingID string, accountID string, txType string, amount money.Amount, txDate time.Time, remark string) (*model.Transaction, error) {
	categoryID, err := s.findOrCreateLendingCategoryTx(txdb, userID, txType)
	if err != nil {
		return nil, err
	}

	tx := &model.Transaction{
		ID:              uuid.New().String(),
		UserID:          userID,
		AccountID:       accountID,
		CategoryID:      categoryID,
		Type:            txType,
		Amount:          amount,
		TransactionDate: txDate,
		Remark:          remark,
		Source:          "lending",
		LendingID:       &lendingID,
	}
	if err := txdb.Create(tx).Error; err != nil {
		return nil, err
	}
	return tx, nil
}

func (s *LendingService) findOrCreateLendingCategoryTx(txdb *gorm.DB, userID uint, txType string) (*string, error) {
	var category model.Category
	err := txdb.Where("user_id = ? AND type = ? AND name = ?", userID, txType, "借贷").
		First(&category).Error
	if err == nil {
		return &category.ID, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}

	var sortOrder int64
	if err := txdb.Model(&model.Category{}).
		Where("user_id = ? AND type = ?", userID, txType).
		Count(&sortOrder).Error; err != nil {
		return nil, err
	}

	category = model.Category{
		ID:        uuid.New().String(),
		UserID:    userID,
		Name:      "借贷",
		Icon:      "💰",
		Color:     "#8B5CF6",
		Type:      txType,
		IsSystem:  true,
		SortOrder: int(sortOrder),
	}
	if err := txdb.Create(&category).Error; err != nil {
		return nil, err
	}
	return &category.ID, nil
}

func (s *LendingService) GetRecords(lendingID string, userID uint) ([]*model.LendingRecord, error) {
	lending, err := s.GetByID(lendingID, userID)
	if err != nil {
		return nil, err
	}
	return s.repo.GetRecordsByLendingID(lending.ID)
}

type LendingSummary struct {
	TotalLendOut    money.Amount `json:"total_lend_out"`
	TotalBorrowIn   money.Amount `json:"total_borrow_in"`
	ActiveLendOut   int          `json:"active_lend_out"`
	ActiveBorrowIn  int          `json:"active_borrow_in"`
	SettledLendOut  int          `json:"settled_lend_out"`
	SettledBorrowIn int          `json:"settled_borrow_in"`
	TotalReceivable money.Amount `json:"total_receivable"`
	TotalPayable    money.Amount `json:"total_payable"`
	NetLending      money.Amount `json:"net_lending"`
}

func (s *LendingService) GetSummary(userID uint) (*LendingSummary, error) {
	var lendings []struct {
		Type           string
		Principal      int64 `gorm:"column:principal_cents"`
		CurrentBalance int64 `gorm:"column:current_balance_cents"`
		IsSettled      bool
	}
	if err := s.txRepo.DB().Model(&model.Lending{}).
		Select("type, principal_cents, current_balance_cents, is_settled").
		Where("user_id = ?", userID).Order("lend_date DESC").Find(&lendings).Error; err != nil {
		return nil, err
	}

	summary := &LendingSummary{}

	for _, lending := range lendings {
		principal, err := lendingAmountFromCents(lending.Principal)
		if err != nil {
			return nil, err
		}
		var balance money.Amount
		if !lending.IsSettled {
			balance, err = lendingAmountFromCents(lending.CurrentBalance)
			if err != nil {
				return nil, err
			}
		}
		if lending.Type == "lend_out" {
			summary.TotalLendOut, err = summary.TotalLendOut.AddChecked(principal)
			if err != nil {
				return nil, err
			}
			if lending.IsSettled {
				summary.SettledLendOut++
			} else {
				summary.ActiveLendOut++
				summary.TotalReceivable, err = summary.TotalReceivable.AddChecked(balance)
				if err != nil {
					return nil, err
				}
			}
		} else {
			summary.TotalBorrowIn, err = summary.TotalBorrowIn.AddChecked(principal)
			if err != nil {
				return nil, err
			}
			if lending.IsSettled {
				summary.SettledBorrowIn++
			} else {
				summary.ActiveBorrowIn++
				summary.TotalPayable, err = summary.TotalPayable.AddChecked(balance)
				if err != nil {
					return nil, err
				}
			}
		}
	}

	net, err := summary.TotalReceivable.SubChecked(summary.TotalPayable)
	if err != nil {
		return nil, err
	}
	summary.NetLending = net

	return summary, nil
}

func lendingAmountFromCents(cents int64) (money.Amount, error) {
	minor, err := money.NewMinor(cents)
	if err != nil {
		return 0, err
	}
	return money.FromMinor(minor)
}
