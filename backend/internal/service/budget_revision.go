package service

import (
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

var (
	ErrBudgetRevisionConflict = repository.ErrBudgetRevisionConflict
	ErrBudgetUpgradeRequired  = repository.ErrBudgetUpgradeRequired
	ErrInvalidBudgetRevision  = errors.New("provide an explicit revision, active state, valid allowance and threshold")
	ErrBudgetEffectiveMonth   = errors.New("a new budget rule must start this month or next month")
)

type SetBudgetRevisionRequest struct {
	CategoryID       *string      `json:"category_id"`
	MemberID         *string      `json:"member_id"`
	EffectiveMonth   string       `json:"effective_month"`
	ExpectedRevision *uint64      `json:"expected_revision"`
	Amount           money.Amount `json:"amount"`
	AlertThreshold   int          `json:"alert_threshold"`
	IsActive         *bool        `json:"is_active"`
}

func normalizedBudgetReference(id *string) *string {
	if id == nil {
		return nil
	}
	value := strings.TrimSpace(*id)
	if value == "" {
		return nil
	}
	return &value
}

func (s *BudgetService) SetRevision(userID uint, req SetBudgetRevisionRequest) (*model.BudgetRevision, error) {
	amount, err := validateBudgetRevisionMoney(req.Amount)
	if err != nil || req.ExpectedRevision == nil || req.IsActive == nil ||
		*req.IsActive && amount.Cents() <= 0 ||
		req.AlertThreshold < 1 || req.AlertThreshold > 100 {
		return nil, ErrInvalidBudgetRevision
	}
	if _, err := time.ParseInLocation("2006-01", req.EffectiveMonth, time.Local); err != nil {
		return nil, ErrBudgetEffectiveMonth
	}
	categoryID := normalizedBudgetReference(req.CategoryID)
	memberID := normalizedBudgetReference(req.MemberID)
	candidate := &model.BudgetRevision{
		EffectiveMonth: req.EffectiveMonth, Amount: amount,
		AlertThreshold: req.AlertThreshold, IsActive: *req.IsActive,
	}
	replay, err := s.budgetRepo.FindRevisionReplay(userID, categoryID, memberID, *req.ExpectedRevision, candidate)
	if err != nil || replay != nil {
		return replay, err
	}
	now := time.Now().In(time.Local)
	current := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	if req.EffectiveMonth != current.Format("2006-01") && req.EffectiveMonth != current.AddDate(0, 1, 0).Format("2006-01") {
		return nil, ErrBudgetEffectiveMonth
	}
	existing, err := s.budgetRepo.GetByScope(userID, categoryID, memberID)
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	// Existing identities retain retired scope references. Archiving a category
	// must not prevent a later explicit stop or rewrite its recorded months.
	if existing == nil {
		if categoryID != nil {
			if err := s.ensureCategoryBelongsToUser(categoryID, userID); err != nil {
				return nil, err
			}
		}
		if err := s.ensureFamilyMemberBelongsToUser(memberID, userID); err != nil {
			return nil, err
		}
	}
	return s.budgetRepo.AppendRevision(userID, categoryID, memberID, *req.ExpectedRevision, candidate)
}

func (b BudgetItem) allowanceKnown() bool {
	return b.ScopeBasis != repository.BudgetBasisUnknown && b.ScopeBasis != repository.BudgetBasisInactive
}

func (b BudgetItem) MarshalJSON() ([]byte, error) {
	type alias BudgetItem
	var amount, remaining *money.Amount
	var percentage *int
	if b.allowanceKnown() {
		amount, remaining, percentage = &b.Amount, &b.Remaining, &b.Percentage
	}
	return json.Marshal(struct {
		alias
		Amount     *money.Amount `json:"amount"`
		Remaining  *money.Amount `json:"remaining"`
		Percentage *int          `json:"percentage"`
	}{alias: alias(b), Amount: amount, Remaining: remaining, Percentage: percentage})
}

func (b BudgetSummary) MarshalJSON() ([]byte, error) {
	type alias BudgetSummary
	var amount, daily *money.Amount
	var percentage *int
	if b.ScopeBasis == repository.BudgetBasisTrial || b.ScopeBasis == repository.BudgetBasisRecorded {
		amount, daily, percentage = &b.TotalAmount, &b.DailyAvailable, &b.Percentage
	}
	return json.Marshal(struct {
		alias
		TotalAmount    *money.Amount `json:"total_amount"`
		DailyAvailable *money.Amount `json:"daily_available"`
		Percentage     *int          `json:"percentage"`
	}{alias: alias(b), TotalAmount: amount, DailyAvailable: daily, Percentage: percentage})
}
