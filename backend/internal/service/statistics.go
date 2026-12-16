package service

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

type StatisticsService struct {
	txRepo       *repository.TransactionRepository
	categoryRepo *repository.CategoryRepository
	accountRepo  *repository.AccountRepository
	accountLogs  *repository.AccountLogRepository
}

func NewStatisticsService(
	txRepo *repository.TransactionRepository,
	categoryRepo *repository.CategoryRepository,
	accountRepo *repository.AccountRepository,
	accountLogs *repository.AccountLogRepository,
) *StatisticsService {
	return &StatisticsService{
		txRepo:       txRepo,
		categoryRepo: categoryRepo,
		accountRepo:  accountRepo,
		accountLogs:  accountLogs,
	}
}

func (s *StatisticsService) WithContext(ctx context.Context) *StatisticsService {
	scoped := *s
	if s.txRepo != nil {
		scoped.txRepo = s.txRepo.WithContext(ctx)
	}
	if s.categoryRepo != nil {
		scoped.categoryRepo = repository.NewCategoryRepository(s.categoryRepo.DB().WithContext(ctx))
	}
	if s.accountRepo != nil {
		scoped.accountRepo = repository.NewAccountRepository(s.accountRepo.DB().WithContext(ctx))
	}
	if s.accountLogs != nil {
		scoped.accountLogs = s.accountLogs.WithContext(ctx)
	}
	return &scoped
}

type OverviewResponse struct {
	Income           money.Amount `json:"income"`
	Expense          money.Amount `json:"expense"`
	Balance          money.Amount `json:"balance"`
	IncomeChange     float64      `json:"income_change"`
	ExpenseChange    float64      `json:"expense_change"`
	DailyAverage     money.Amount `json:"daily_average"`
	TransactionCount int          `json:"transaction_count"`
}

func (s *StatisticsService) GetOverview(userID uint, month string) (*OverviewResponse, error) {
	return s.GetOverviewByPeriod(userID, month, "")
}

func (s *StatisticsService) GetOverviewByPeriod(userID uint, month, period string) (*OverviewResponse, error) {
	statRange, err := statisticsDateRange(month, period)
	if err != nil {
		return nil, err
	}
	startDate := statRange.Start
	endDate := statRange.End

	currentSum, err := s.txRepo.SumByDateRange(userID, startDate, endDate)
	if err != nil {
		return nil, err
	}

	prevStart, prevEnd := statRange.Previous()
	prevSum, err := s.txRepo.SumByDateRange(userID, prevStart, prevEnd)
	if err != nil {
		return nil, err
	}

	response := &OverviewResponse{
		Income:           currentSum.Income,
		Expense:          currentSum.Expense,
		TransactionCount: currentSum.Count,
	}
	response.Balance, err = currentSum.Income.SubChecked(currentSum.Expense)
	if err != nil {
		return nil, fmt.Errorf("statistics balance: %w", err)
	}

	daysInPeriod := statRange.ElapsedDays()
	if daysInPeriod > 0 {
		response.DailyAverage, err = currentSum.Expense.DivideChecked(int64(daysInPeriod))
		if err != nil {
			return nil, fmt.Errorf("statistics daily average: %w", err)
		}
	}
	if prevSum != nil && prevSum.Income > 0 {
		response.IncomeChange, err = moneyChangePercentageChecked(currentSum.Income, prevSum.Income)
		if err != nil {
			return nil, err
		}
	}
	if prevSum != nil && prevSum.Expense > 0 {
		response.ExpenseChange, err = moneyChangePercentageChecked(currentSum.Expense, prevSum.Expense)
		if err != nil {
			return nil, err
		}
	}

	return response, nil
}

type CategoryStatItem struct {
	CategoryID   string       `json:"category_id"`
	CategoryName string       `json:"category_name"`
	Icon         string       `json:"icon"`
	Color        string       `json:"color"`
	Amount       money.Amount `json:"amount"`
	Percentage   float64      `json:"percentage"`
	Count        int          `json:"count"`
}

type CategoryStatResponse struct {
	Total money.Amount       `json:"total"`
	Items []CategoryStatItem `json:"items"`
}

type TrendItem struct {
	Date    string       `json:"date"`
	Income  money.Amount `json:"income"`
	Expense money.Amount `json:"expense"`
	Balance money.Amount `json:"balance"`
}

type TrendResponse struct {
	Items        []TrendItem  `json:"items"`
	TotalIncome  money.Amount `json:"total_income"`
	TotalExpense money.Amount `json:"total_expense"`
}

func (s *StatisticsService) GetTrend(userID uint, month string) (*TrendResponse, error) {
	return s.GetTrendByPeriod(userID, month, "")
}

func (s *StatisticsService) GetTrendByPeriod(userID uint, month, period string) (*TrendResponse, error) {
	statRange, err := statisticsDateRange(month, period)
	if err != nil {
		return nil, err
	}
	var sums []repository.DailySum
	switch statRange.Period {
	case "year":
		sums, err = s.txRepo.SumByMonth(userID, statRange.Start, statRange.End)
	case "history":
		sums, err = s.txRepo.SumByYear(userID, statRange.Start, statRange.End)
	default:
		sums, err = s.txRepo.SumByDay(userID, statRange.Start, statRange.End)
	}
	if err != nil {
		return nil, err
	}

	response := &TrendResponse{
		Items: make([]TrendItem, 0),
	}

	for _, ds := range sums {
		balance, err := ds.Income.SubChecked(ds.Expense)
		if err != nil {
			return nil, fmt.Errorf("statistics trend balance: %w", err)
		}
		response.TotalIncome, err = response.TotalIncome.AddChecked(ds.Income)
		if err != nil {
			return nil, fmt.Errorf("statistics trend income: %w", err)
		}
		response.TotalExpense, err = response.TotalExpense.AddChecked(ds.Expense)
		if err != nil {
			return nil, fmt.Errorf("statistics trend expense: %w", err)
		}
		response.Items = append(response.Items, TrendItem{
			Date:    ds.Date,
			Income:  ds.Income,
			Expense: ds.Expense,
			Balance: balance,
		})
	}

	return response, nil
}

func (s *StatisticsService) GetCategoryStats(userID uint, month, txType string) (*CategoryStatResponse, error) {
	return s.GetCategoryStatsByPeriod(userID, month, "", txType)
}

func (s *StatisticsService) GetCategoryStatsByPeriod(userID uint, month, period, txType string) (*CategoryStatResponse, error) {
	statRange, err := statisticsDateRange(month, period)
	if err != nil {
		return nil, err
	}

	if txType == "" {
		txType = "expense"
	}

	sums, err := s.txRepo.SumByCategory(userID, statRange.Start, statRange.End, txType)
	if err != nil {
		return nil, err
	}

	categories, err := s.categoryRepo.GetHistoricalByUserID(userID, txType)
	if err != nil {
		return nil, err
	}
	categoryMap := make(map[string]*struct {
		Name  string
		Icon  string
		Color string
	})
	for _, c := range categories {
		categoryMap[c.ID] = &struct {
			Name  string
			Icon  string
			Color string
		}{c.Name, c.Icon, c.Color}
	}

	var total money.Amount
	for _, cs := range sums {
		total, err = total.AddChecked(cs.Total)
		if err != nil {
			return nil, fmt.Errorf("statistics category total: %w", err)
		}
	}

	response := &CategoryStatResponse{
		Total: total,
		Items: []CategoryStatItem{},
	}

	for _, cs := range sums {
		item := CategoryStatItem{
			CategoryID:   cs.CategoryID,
			CategoryName: "未分类",
			Amount:       cs.Total,
			Count:        cs.Count,
		}
		if total > 0 {
			item.Percentage, err = moneyRatioPercentageChecked(cs.Total, total)
			if err != nil {
				return nil, err
			}
		}
		if cat, ok := categoryMap[cs.CategoryID]; ok {
			item.CategoryName = cat.Name
			item.Icon = cat.Icon
			item.Color = cat.Color
		}
		response.Items = append(response.Items, item)
	}

	return response, nil
}

type AssetTrendItem struct {
	Month        string       `json:"month"`
	TotalAssets  money.Amount `json:"total_assets"`
	TotalDebts   money.Amount `json:"total_debts"`
	NetWorth     money.Amount `json:"net_worth"`
	MonthIncome  money.Amount `json:"month_income"`
	MonthExpense money.Amount `json:"month_expense"`
}

type AssetTrendResponse struct {
	Items           []AssetTrendItem `json:"items"`
	CurrentAssets   money.Amount     `json:"current_assets"`
	CurrentDebts    money.Amount     `json:"current_debts"`
	CurrentNetWorth money.Amount     `json:"current_net_worth"`
}

func (s *StatisticsService) GetAssetTrend(userID uint, months int) (*AssetTrendResponse, error) {
	if months <= 0 {
		months = 12
	}
	if months > 120 {
		months = 120
	}

	accounts := s.accountRepo.DB()
	transactions := s.txRepo.DB()
	// Independently bound stores cannot participate in a single transaction.
	// Never redirect one store's reads to a different database.
	if accounts.Statement.ConnPool != transactions.Statement.ConnPool ||
		(months > 1 && accounts.Statement.ConnPool != s.accountLogs.DB().Statement.ConnPool) {
		return s.assetTrend(userID, months)
	}

	var result *AssetTrendResponse
	err := withConsistentReadSnapshot(accounts, func(tx *gorm.DB) error {
		// A concurrent expense changes the balance and cash flow together.
		// Read both from the same snapshot, retaining each repository's context.
		scoped := *s
		scoped.accountRepo = repository.NewAccountRepository(tx)
		scoped.txRepo = repository.NewTransactionRepository(tx.WithContext(transactions.Statement.Context))
		if months > 1 {
			scoped.accountLogs = repository.NewAccountLogRepository(tx.WithContext(s.accountLogs.DB().Statement.Context))
		}
		var err error
		result, err = scoped.assetTrend(userID, months)
		return err
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func (s *StatisticsService) assetTrend(userID uint, months int) (*AssetTrendResponse, error) {
	accounts, err := loadStatisticsAccountBalances(s.accountRepo.DB(), userID)
	if err != nil {
		return nil, err
	}

	var currentAssets, currentDebts money.Amount
	for _, acc := range accounts {
		if acc.DeletedAt.Valid {
			continue
		}
		accountAssets, accountDebts, err := statisticsAccountBalance(acc.Type, acc.CurrentBalance)
		if err != nil {
			return nil, err
		}
		currentAssets, err = currentAssets.AddChecked(accountAssets)
		if err != nil {
			return nil, fmt.Errorf("statistics current assets: %w", err)
		}
		currentDebts, err = currentDebts.AddChecked(accountDebts)
		if err != nil {
			return nil, fmt.Errorf("statistics current debts: %w", err)
		}
	}

	currentNetWorth, err := currentAssets.SubChecked(currentDebts)
	if err != nil {
		return nil, fmt.Errorf("statistics current net worth: %w", err)
	}
	response := &AssetTrendResponse{
		Items:           make([]AssetTrendItem, 0, months),
		CurrentAssets:   currentAssets,
		CurrentDebts:    currentDebts,
		CurrentNetWorth: currentNetWorth,
	}

	now := time.Now()
	currentMonthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	oldestMonthStart := currentMonthStart.AddDate(0, -(months - 1), 0)
	currentMonthEnd := currentMonthStart.AddDate(0, 1, 0).Add(-time.Nanosecond)
	monthlySums, err := s.txRepo.SumByMonth(userID, oldestMonthStart, currentMonthEnd)
	if err != nil {
		return nil, err
	}
	monthlyByDate := make(map[string]repository.DailySum, len(monthlySums))
	for _, sum := range monthlySums {
		monthlyByDate[sum.Date] = sum
	}

	// An exclusive midnight cutoff stays exact even on databases that round
	// subsecond timestamps. The current month uses the live balances above.
	boundaries := make([]time.Time, months-1)
	for index := range boundaries {
		boundaries[index] = oldestMonthStart.AddDate(0, index+1, 0)
	}
	var historicalSnapshots [][]repository.AccountBalanceSnapshot
	if months > 1 {
		historicalSnapshots, err = s.accountLogs.LatestExactBalancesBeforeMonths(userID, boundaries)
		if err != nil {
			return nil, err
		}
	}

	for index := 0; index < months; index++ {
		monthStart := oldestMonthStart.AddDate(0, index, 0)
		monthKey := monthStart.Format("2006-01")
		monthSum := monthlyByDate[monthKey]
		assets := currentAssets
		debts := currentDebts
		if index < len(boundaries) {
			monthEnd := boundaries[index].Add(-time.Nanosecond)
			assets, debts, err = balancesFromAccountSnapshotsChecked(accounts, historicalSnapshots[index], monthEnd)
			if err != nil {
				return nil, err
			}
		}
		netWorth, err := assets.SubChecked(debts)
		if err != nil {
			return nil, fmt.Errorf("statistics historical net worth: %w", err)
		}
		item := AssetTrendItem{
			Month:        monthKey,
			TotalAssets:  assets,
			TotalDebts:   debts,
			NetWorth:     netWorth,
			MonthIncome:  monthSum.Income,
			MonthExpense: monthSum.Expense,
		}
		response.Items = append(response.Items, item)
	}

	return response, nil
}

func balancesFromAccountSnapshots(
	accounts []model.Account,
	snapshots []repository.AccountBalanceSnapshot,
	at time.Time,
) (money.Amount, money.Amount) {
	assets, debts, err := balancesFromAccountSnapshotsChecked(accounts, snapshots, at)
	if err != nil {
		return money.Amount(math.NaN()), money.Amount(math.NaN())
	}
	return assets, debts
}

func balancesFromAccountSnapshotsChecked(
	accounts []model.Account,
	snapshots []repository.AccountBalanceSnapshot,
	at time.Time,
) (money.Amount, money.Amount, error) {
	balances := make(map[string]money.Amount, len(snapshots))
	for _, snapshot := range snapshots {
		balances[snapshot.AccountID] = snapshot.Balance
	}
	var assets, debts money.Amount
	for _, account := range accounts {
		if !account.CreatedAt.IsZero() && account.CreatedAt.After(at) {
			continue
		}
		if account.DeletedAt.Valid && !account.DeletedAt.Time.After(at) {
			continue
		}
		balance, exists := balances[account.ID]
		if !exists {
			balance = account.InitialBalance
		}
		accountAssets, accountDebts, err := statisticsAccountBalance(account.Type, balance)
		if err != nil {
			return 0, 0, err
		}
		assets, err = assets.AddChecked(accountAssets)
		if err != nil {
			return 0, 0, fmt.Errorf("statistics historical assets: %w", err)
		}
		debts, err = debts.AddChecked(accountDebts)
		if err != nil {
			return 0, 0, fmt.Errorf("statistics historical debts: %w", err)
		}
	}
	return assets, debts, nil
}

func moneyRatioPercentage(value, total money.Amount) float64 {
	percentage, err := moneyRatioPercentageChecked(value, total)
	if err != nil {
		return math.NaN()
	}
	return percentage
}

func moneyRatioPercentageChecked(value, total money.Amount) (float64, error) {
	valueMinor, err := value.MinorUnits()
	if err != nil {
		return 0, err
	}
	totalMinor, err := total.MinorUnits()
	if err != nil {
		return 0, err
	}
	if totalMinor.Cents() == 0 {
		return 0, nil
	}
	return float64(valueMinor.Cents()) / float64(totalMinor.Cents()) * 100, nil
}

func moneyChangePercentage(current, previous money.Amount) float64 {
	percentage, err := moneyChangePercentageChecked(current, previous)
	if err != nil {
		return math.NaN()
	}
	return percentage
}

func moneyChangePercentageChecked(current, previous money.Amount) (float64, error) {
	change, err := current.SubChecked(previous)
	if err != nil {
		return 0, fmt.Errorf("statistics percentage change: %w", err)
	}
	return moneyRatioPercentageChecked(change, previous)
}

func statisticsAccountBalance(accountType string, balance money.Amount) (money.Amount, money.Amount, error) {
	minor, err := balance.MinorUnits()
	if err != nil {
		return 0, 0, err
	}
	isDebt := IsDebtAccount(accountType)
	if minor.Cents() < 0 {
		minor = minor.Negate()
		isDebt = !isDebt
	}
	absolute, err := money.FromMinor(minor)
	if err != nil {
		return 0, 0, err
	}
	if isDebt {
		return 0, absolute, nil
	}
	return absolute, 0, nil
}

func loadStatisticsAccountBalances(db *gorm.DB, userID uint) ([]model.Account, error) {
	var rows []struct {
		model.Account
		StoredInitialBalance money.ExactAmount
		StoredCurrentBalance money.ExactAmount
	}
	if err := db.Unscoped().Model(&model.Account{}).
		Select("accounts.*, accounts.initial_balance_cents AS stored_initial_balance, accounts.current_balance_cents AS stored_current_balance").
		Where("user_id = ?", userID).
		Order("created_at ASC, id ASC").
		Find(&rows).Error; err != nil {
		return nil, err
	}
	accounts := make([]model.Account, len(rows))
	for index, row := range rows {
		row.Account.InitialBalance = row.StoredInitialBalance.Amount()
		row.Account.CurrentBalance = row.StoredCurrentBalance.Amount()
		accounts[index] = row.Account
	}
	return accounts, nil
}

type statisticsRange struct {
	Period string
	Start  time.Time
	End    time.Time
}

func statisticsDateRange(month, period string) (statisticsRange, error) {
	anchor, err := statisticsAnchorMonth(month)
	if err != nil {
		return statisticsRange{}, err
	}
	normalizedPeriod := strings.ToLower(strings.TrimSpace(period))
	if normalizedPeriod == "" {
		normalizedPeriod = "month"
	}
	switch normalizedPeriod {
	case "year":
		start := time.Date(anchor.Year(), 1, 1, 0, 0, 0, 0, time.Local)
		return statisticsRange{
			Period: "year",
			Start:  start,
			End:    start.AddDate(1, 0, 0).Add(-time.Nanosecond),
		}, nil
	case "history", "past":
		currentYearStart := time.Date(anchor.Year(), 1, 1, 0, 0, 0, 0, time.Local)
		return statisticsRange{
			Period: "history",
			Start:  time.Date(1970, 1, 1, 0, 0, 0, 0, time.Local),
			End:    currentYearStart.Add(-time.Nanosecond),
		}, nil
	default:
		return statisticsRange{
			Period: "month",
			Start:  anchor,
			End:    anchor.AddDate(0, 1, 0).Add(-time.Nanosecond),
		}, nil
	}
}

func statisticsAnchorMonth(month string) (time.Time, error) {
	if strings.TrimSpace(month) == "" {
		now := time.Now()
		return time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local), nil
	}
	return time.ParseInLocation("2006-01", month, time.Local)
}

func (r statisticsRange) Previous() (time.Time, time.Time) {
	switch r.Period {
	case "year":
		prevStart := r.Start.AddDate(-1, 0, 0)
		return prevStart, r.Start.Add(-time.Nanosecond)
	case "history":
		return r.Start, r.Start.Add(-time.Nanosecond)
	default:
		prevStart := r.Start.AddDate(0, -1, 0)
		return prevStart, r.Start.Add(-time.Nanosecond)
	}
}

func (r statisticsRange) ElapsedDays() int {
	now := time.Now()
	end := r.End
	if now.After(r.Start) && now.Before(r.End) {
		end = now
	}
	if end.Before(r.Start) {
		return 0
	}
	return calendarDayDifference(r.Start, end) + 1
}
