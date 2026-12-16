package service

import (
	"errors"
	"sort"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
)

var (
	ErrBudgetNotFound     = errors.New("budget not found")
	ErrInvalidBudgetMonth = errors.New("invalid budget month")
	ErrBudgetAggregation  = errors.New("budget aggregation exceeds supported amount range")
)

type BudgetService struct {
	budgetRepo       *repository.BudgetRepository
	txRepo           *repository.TransactionRepository
	familyMemberRepo *repository.FamilyMemberRepository
	categoryRepo     *repository.CategoryRepository
}

func NewBudgetService(
	budgetRepo *repository.BudgetRepository,
	txRepo *repository.TransactionRepository,
	familyMemberRepo *repository.FamilyMemberRepository,
	categoryRepo *repository.CategoryRepository,
) *BudgetService {
	return &BudgetService{
		budgetRepo:       budgetRepo,
		txRepo:           txRepo,
		familyMemberRepo: familyMemberRepo,
		categoryRepo:     categoryRepo,
	}
}

type BudgetItem struct {
	ID             string       `json:"id"`
	CategoryID     *string      `json:"category_id"`
	CategoryName   string       `json:"category_name,omitempty"`
	MemberID       *string      `json:"member_id,omitempty"`
	MemberName     string       `json:"member_name,omitempty"`
	Amount         money.Amount `json:"amount"`
	Spent          money.Amount `json:"spent"`
	Remaining      money.Amount `json:"remaining"`
	Percentage     int          `json:"percentage"`
	AlertThreshold int          `json:"alert_threshold"`
	ScopeBasis     string       `json:"scope_basis"`
	LatestRevision uint64       `json:"latest_revision"`
	Revision       uint64       `json:"revision"`
	EffectiveMonth string       `json:"effective_month"`
	IsActive       bool         `json:"is_active"`
}

type BudgetListResponse struct {
	TotalBudget     *BudgetItem                    `json:"total_budget"`
	CategoryBudgets []BudgetItem                   `json:"category_budgets"`
	MemberBudgets   []BudgetItem                   `json:"member_budgets"`
	Metadata        repository.BudgetMonthMetadata `json:"metadata"`
	totalSpent      money.Amount
}

func (s *BudgetService) List(userID uint, month string) (*BudgetListResponse, error) {
	startDate, endDate, err := budgetMonthRange(month)
	if err != nil {
		return nil, err
	}

	resolution, err := s.budgetRepo.ResolveByMonth(userID, startDate.Format("2006-01"))
	if err != nil {
		return nil, err
	}

	// Get spending by category
	categorySums, err := s.txRepo.SumByCategory(userID, startDate, endDate, "expense")
	if err != nil {
		return nil, err
	}

	spentMap := make(map[string]money.Amount)
	var totalSpent money.Amount
	for _, cs := range categorySums {
		spentMap[cs.CategoryID] = cs.Total
		totalSpent, err = totalSpent.AddChecked(cs.Total)
		if err != nil {
			return nil, err
		}
	}
	memberCategorySums, err := s.txRepo.SumExpenseByMemberAndCategory(userID, startDate, endDate)
	if err != nil {
		return nil, err
	}
	memberSpentMap := make(map[string]money.Amount)
	memberCategorySpentMap := make(map[string]money.Amount)
	for _, ms := range memberCategorySums {
		memberSpentMap[ms.MemberID], err = memberSpentMap[ms.MemberID].AddChecked(ms.Total)
		if err != nil {
			return nil, err
		}
		memberCategorySpentMap[budgetScopeKey(ms.MemberID, ms.CategoryID)] = ms.Total
	}

	response := &BudgetListResponse{
		CategoryBudgets: []BudgetItem{},
		MemberBudgets:   []BudgetItem{},
		Metadata:        resolution.Metadata,
		totalSpent:      totalSpent,
	}

	for _, resolved := range resolution.Budgets {
		b := resolved.Budget
		item := BudgetItem{
			ID:             b.ID,
			CategoryID:     b.CategoryID,
			MemberID:       b.MemberID,
			Amount:         b.Amount,
			AlertThreshold: b.AlertThreshold,
			ScopeBasis:     resolved.ScopeBasis,
			LatestRevision: resolved.LatestRevision,
			IsActive:       b.IsActive,
		}
		if resolved.AppliedRevision != nil {
			item.Revision = resolved.AppliedRevision.Revision
			item.EffectiveMonth = resolved.AppliedRevision.EffectiveMonth
		}
		if b.Member != nil {
			item.MemberName = b.Member.Name
		}

		if b.MemberID != nil {
			if b.CategoryID == nil {
				item.Spent = memberSpentMap[*b.MemberID]
			} else {
				item.Spent = memberCategorySpentMap[budgetScopeKey(*b.MemberID, *b.CategoryID)]
				if b.Category != nil {
					item.CategoryName = b.Category.Name
				}
			}
			item.Remaining, err = b.Amount.SubChecked(item.Spent)
			if err != nil {
				return nil, err
			}
			if b.Amount > 0 {
				item.Percentage, err = moneyPercentage(item.Spent, b.Amount)
				if err != nil {
					return nil, err
				}
			}
			response.MemberBudgets = append(response.MemberBudgets, item)
		} else if b.CategoryID == nil {
			// Total budget
			item.Spent = totalSpent
			item.Remaining, err = b.Amount.SubChecked(totalSpent)
			if err != nil {
				return nil, err
			}
			if b.Amount > 0 {
				item.Percentage, err = moneyPercentage(totalSpent, b.Amount)
				if err != nil {
					return nil, err
				}
			}
			response.TotalBudget = &item
		} else {
			// Category budget
			spent := spentMap[*b.CategoryID]
			item.Spent = spent
			item.Remaining, err = b.Amount.SubChecked(spent)
			if err != nil {
				return nil, err
			}
			if b.Amount > 0 {
				item.Percentage, err = moneyPercentage(spent, b.Amount)
				if err != nil {
					return nil, err
				}
			}
			if b.Category != nil {
				item.CategoryName = b.Category.Name
			}
			response.CategoryBudgets = append(response.CategoryBudgets, item)
		}
	}

	return response, nil
}

func budgetMonthRange(month string) (time.Time, time.Time, error) {
	var startDate time.Time
	if month != "" {
		parsed, err := time.ParseInLocation("2006-01", month, time.Local)
		if err != nil {
			return time.Time{}, time.Time{}, ErrInvalidBudgetMonth
		}
		startDate = parsed
	} else {
		now := time.Now()
		startDate = time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	}

	endDate := startDate.AddDate(0, 1, 0).Add(-time.Nanosecond)
	return startDate, endDate, nil
}

type BudgetSummary struct {
	TotalAmount          money.Amount                   `json:"total_amount"`
	TotalSpent           money.Amount                   `json:"total_spent"`
	Percentage           int                            `json:"percentage"`
	AlertThreshold       int                            `json:"alert_threshold,omitempty"`
	DailyAvailable       money.Amount                   `json:"daily_available"`
	DaysRemaining        int                            `json:"days_remaining"`
	OverBudgetCategories []OverLimit                    `json:"over_budget_categories"`
	ScopeBasis           string                         `json:"scope_basis"`
	Metadata             repository.BudgetMonthMetadata `json:"metadata"`
}

// OverLimit statuses describe how close a category is to its allowance.
// Percentage keeps its original meaning: over-limit percentage for "over",
// zero for the other statuses (alert but not over yet).
const (
	budgetAlertNear      = "near"
	budgetAlertExhausted = "exhausted"
	budgetAlertOver      = "over"
)

type OverLimit struct {
	Name       string       `json:"name"`
	Percentage int          `json:"percentage"`
	Status     string       `json:"status"`
	OverAmount money.Amount `json:"over_amount"`
}

func (s *BudgetService) GetSummary(userID uint) (*BudgetSummary, error) {
	now := time.Now()
	month := now.Format("2006-01")
	list, err := s.List(userID, month)
	if err != nil {
		return nil, err
	}

	summary := &BudgetSummary{
		OverBudgetCategories: []OverLimit{},
		Metadata:             list.Metadata,
		ScopeBasis:           repository.BudgetBasisUnknown,
		TotalSpent:           list.totalSpent,
	}

	// Calculate days remaining in month
	firstOfNextMonth := time.Date(now.Year(), now.Month()+1, 1, 0, 0, 0, 0, time.Local)
	daysRemaining := calendarDayDifference(now, firstOfNextMonth)
	if daysRemaining < 1 {
		daysRemaining = 1
	}
	summary.DaysRemaining = daysRemaining

	if list.TotalBudget != nil {
		summary.ScopeBasis = list.TotalBudget.ScopeBasis
	}
	if list.TotalBudget != nil && list.TotalBudget.allowanceKnown() {
		summary.TotalAmount = list.TotalBudget.Amount
		summary.Percentage = list.TotalBudget.Percentage
		summary.AlertThreshold = list.TotalBudget.AlertThreshold
		// Calculate daily available budget
		remaining := list.TotalBudget.Remaining
		if remaining > 0 {
			summary.DailyAvailable, err = remaining.DivideChecked(int64(daysRemaining))
			if err != nil {
				return nil, err
			}
		}
	}

	// List already computes Remaining with checked cent arithmetic. Keep the
	// legacy Percentage field as the overrun percentage, not the usage ratio.
	type alert struct {
		OverLimit
		usage int
	}
	candidates := make([]alert, 0, len(list.CategoryBudgets))
	for _, cat := range list.CategoryBudgets {
		if !cat.allowanceKnown() || cat.Amount <= 0 {
			continue
		}
		item := alert{OverLimit: OverLimit{Name: cat.CategoryName}, usage: cat.Percentage}
		switch {
		case cat.Remaining < 0:
			item.Status = budgetAlertOver
			item.OverAmount = -cat.Remaining
			item.Percentage, err = moneyPercentage(item.OverAmount, cat.Amount)
			if err != nil {
				return nil, err
			}
		case cat.Remaining == 0:
			item.Status = budgetAlertExhausted
		case cat.AlertThreshold > 0 && cat.Percentage >= cat.AlertThreshold:
			item.Status = budgetAlertNear
		default:
			continue
		}
		candidates = append(candidates, item)
	}

	// Overruns first by amount, then exhausted, then nearest to the limit.
	sort.SliceStable(candidates, func(i, j int) bool {
		left, right := candidates[i], candidates[j]
		if left.OverAmount != right.OverAmount {
			return left.OverAmount > right.OverAmount
		}
		if left.Status != right.Status {
			return left.Status == budgetAlertExhausted
		}
		return left.Status == budgetAlertNear && left.usage > right.usage
	})
	for _, item := range candidates {
		summary.OverBudgetCategories = append(summary.OverBudgetCategories, item.OverLimit)
		if len(summary.OverBudgetCategories) == 2 {
			break
		}
	}

	return summary, nil
}

type SetBudgetRequest struct {
	CategoryID     *string      `json:"category_id"`
	MemberID       *string      `json:"member_id"`
	Amount         money.Amount `json:"amount" binding:"required,gt=0"`
	AlertThreshold int          `json:"alert_threshold"`
}

func moneyPercentage(value, total money.Amount) (int, error) {
	numerator, numeratorErr := value.MinorUnits()
	denominator, denominatorErr := total.MinorUnits()
	if numeratorErr != nil || denominatorErr != nil {
		return 0, ErrBudgetAggregation
	}
	if denominator.Cents() <= 0 {
		return 0, nil
	}
	result := numerator.Cents() * 100 / denominator.Cents()
	if int64(int(result)) != result {
		return 0, ErrBudgetAggregation
	}
	return int(result), nil
}

func (s *BudgetService) SetTotalBudget(userID uint, req SetBudgetRequest) (*model.Budget, error) {
	if err := s.ensureFamilyMemberBelongsToUser(req.MemberID, userID); err != nil {
		return nil, err
	}

	return s.budgetRepo.SetLegacyScope(userID, nil, req.MemberID, req.Amount, req.AlertThreshold)
}

func (s *BudgetService) SetCategoryBudget(userID uint, req SetBudgetRequest) (*model.Budget, error) {
	if req.CategoryID == nil {
		return s.SetTotalBudget(userID, req)
	}
	if err := s.ensureCategoryBelongsToUser(req.CategoryID, userID); err != nil {
		return nil, err
	}
	if err := s.ensureFamilyMemberBelongsToUser(req.MemberID, userID); err != nil {
		return nil, err
	}

	return s.budgetRepo.SetLegacyScope(userID, req.CategoryID, req.MemberID, req.Amount, req.AlertThreshold)
}

func (s *BudgetService) Delete(id string, userID uint) error {
	budget, err := s.budgetRepo.GetByID(id)
	if err != nil {
		return ErrBudgetNotFound
	}
	if budget.UserID != userID {
		return ErrBudgetNotFound
	}
	return s.budgetRepo.Delete(id)
}

func (s *BudgetService) ensureFamilyMemberBelongsToUser(memberID *string, userID uint) error {
	if memberID == nil || *memberID == "" {
		return nil
	}
	if s.familyMemberRepo == nil {
		return ErrFamilyMemberNotFound
	}
	member, err := s.familyMemberRepo.GetByID(*memberID)
	if err != nil || member.UserID != userID {
		return ErrFamilyMemberNotFound
	}
	return nil
}

func (s *BudgetService) ensureCategoryBelongsToUser(categoryID *string, userID uint) error {
	if categoryID == nil || *categoryID == "" || s.categoryRepo == nil {
		return ErrCategoryNotFound
	}
	category, err := s.categoryRepo.GetByID(*categoryID)
	if err != nil || category.UserID != userID || category.Type != "expense" {
		return ErrCategoryNotFound
	}
	return nil
}

func budgetScopeKey(memberID, categoryID string) string {
	return memberID + "\x00" + categoryID
}
