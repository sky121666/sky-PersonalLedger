package service

import (
	"bytes"
	"context"
	"io"
	"time"

	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
)

type ExportService struct {
	txRepo       *repository.TransactionRepository
	categoryRepo *repository.CategoryRepository
	accountRepo  *repository.AccountRepository
}

func NewExportService(
	txRepo *repository.TransactionRepository,
	categoryRepo *repository.CategoryRepository,
	accountRepo *repository.AccountRepository,
) *ExportService {
	return &ExportService{
		txRepo:       txRepo,
		categoryRepo: categoryRepo,
		accountRepo:  accountRepo,
	}
}

type ExportFilter struct {
	StartDate string
	EndDate   string
	Type      string
	AccountID string
}

func ValidateExportFilter(filter ExportFilter) error {
	_, _, err := exportDateRange(filter.StartDate, filter.EndDate)
	return err
}

// ExportTransactionsCSV exports transactions to CSV format
func (s *ExportService) ExportTransactionsCSV(userID uint, filter ExportFilter) ([]byte, error) {
	var buf bytes.Buffer
	if err := s.WriteTransactionsCSV(s.repositoryContext(), userID, filter, &buf); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func (s *ExportService) WriteTransactionsCSV(ctx context.Context, userID uint, filter ExportFilter, output io.Writer) error {
	startDate, endDate, err := exportDateRange(filter.StartDate, filter.EndDate)
	if err != nil {
		return err
	}
	return writeTransactionCSV(ctx, s.txRepo, repository.TransactionFilter{
		UserID: userID, StartDate: startDate, EndDate: endDate,
		Type: filter.Type, AccountID: filter.AccountID,
	}, output, false)
}

func exportDateRange(startValue, endValue string) (*time.Time, *time.Time, error) {
	var startDate, endDate *time.Time
	if startValue != "" {
		parsed, err := time.ParseInLocation("2006-01-02", startValue, time.Local)
		if err != nil {
			return nil, nil, err
		}
		startDate = &parsed
	}
	if endValue != "" {
		parsed, err := time.ParseInLocation("2006-01-02", endValue, time.Local)
		if err != nil {
			return nil, nil, err
		}
		endOfDay := parsed.AddDate(0, 0, 1).Add(-time.Nanosecond)
		endDate = &endOfDay
	}
	return startDate, endDate, nil
}

// YearlyReport represents annual statistics
type YearlyReport struct {
	Year             int            `json:"year"`
	TotalIncome      money.Amount   `json:"total_income"`
	TotalExpense     money.Amount   `json:"total_expense"`
	NetSavings       money.Amount   `json:"net_savings"`
	SavingsRate      float64        `json:"savings_rate"`
	MonthlyData      []MonthlyData  `json:"monthly_data"`
	TopExpenses      []CategoryStat `json:"top_expenses"`
	TopIncomes       []CategoryStat `json:"top_incomes"`
	TransactionCount int            `json:"transaction_count"`
	AverageExpense   money.Amount   `json:"average_expense"`
	AverageIncome    money.Amount   `json:"average_income"`
	MaxExpenseMonth  string         `json:"max_expense_month"`
	MinExpenseMonth  string         `json:"min_expense_month"`
	BestSavingsMonth string         `json:"best_savings_month"`
	MaxSingleExpense money.Amount   `json:"max_single_expense"`
	MaxExpenseRemark string         `json:"max_expense_remark"`
	ActiveDays       int            `json:"active_days"`
	DailyAvgExpense  money.Amount   `json:"daily_avg_expense"`
}

type MonthlyData struct {
	Month   string       `json:"month"`
	Income  money.Amount `json:"income"`
	Expense money.Amount `json:"expense"`
	Balance money.Amount `json:"balance"`
}

type CategoryStat struct {
	CategoryID   string       `json:"category_id"`
	CategoryName string       `json:"category_name"`
	CategoryIcon string       `json:"category_icon"`
	Amount       money.Amount `json:"amount"`
	Percentage   float64      `json:"percentage"`
	Count        int          `json:"count"`
}

// GetYearlyReport generates an annual report from bounded SQL aggregates.
func (s *ExportService) GetYearlyReport(userID uint, year int) (*YearlyReport, error) {
	return s.GetYearlyReportWithContext(s.repositoryContext(), userID, year)
}

func (s *ExportService) GetYearlyReportWithContext(ctx context.Context, userID uint, year int) (*YearlyReport, error) {
	startDate := time.Date(year, 1, 1, 0, 0, 0, 0, time.Local)
	endDate := startDate.AddDate(1, 0, 0).Add(-time.Nanosecond)
	repo := s.txRepo.WithContext(ctx)

	totals, err := repo.SumByDateRange(userID, startDate, endDate)
	if err != nil {
		return nil, err
	}
	monthlySums, err := repo.SumByMonth(userID, startDate, endDate)
	if err != nil {
		return nil, err
	}
	expenseCategories, err := repo.SumByCategoryForReport(userID, startDate, endDate, "expense")
	if err != nil {
		return nil, err
	}
	incomeCategories, err := repo.SumByCategoryForReport(userID, startDate, endDate, "income")
	if err != nil {
		return nil, err
	}
	activeDays, err := repo.CountDistinctDays(userID, startDate, endDate)
	if err != nil {
		return nil, err
	}
	maxSingleExpense, err := repo.MaxExpenseForReport(userID, startDate, endDate)
	if err != nil {
		return nil, err
	}

	report := &YearlyReport{
		Year:             year,
		TotalIncome:      totals.Income,
		TotalExpense:     totals.Expense,
		TransactionCount: totals.Count,
		ActiveDays:       activeDays,
		MaxSingleExpense: maxSingleExpense.Amount,
		MonthlyData:      make([]MonthlyData, 12),
	}
	monthNames := []string{"1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"}
	for index := range report.MonthlyData {
		report.MonthlyData[index] = MonthlyData{Month: monthNames[index]}
	}
	for _, monthly := range monthlySums {
		parsedMonth, err := time.Parse("2006-01", monthly.Date)
		if err != nil || parsedMonth.Year() != year {
			continue
		}
		index := int(parsedMonth.Month()) - 1
		report.MonthlyData[index].Income = monthly.Income
		report.MonthlyData[index].Expense = monthly.Expense
	}

	var maxExpense money.Amount
	var minExpense money.Amount
	maxMonth := 0
	minMonth := 0
	var bestSavings money.Amount
	bestSavingsSet := false
	bestSavingsMonth := 0
	for index := range report.MonthlyData {
		monthly := &report.MonthlyData[index]
		monthly.Balance, err = monthly.Income.SubChecked(monthly.Expense)
		if err != nil {
			return nil, err
		}
		if monthly.Expense > maxExpense {
			maxExpense = monthly.Expense
			maxMonth = index
		}
		if monthly.Expense > 0 && (minExpense == 0 || monthly.Expense < minExpense) {
			minExpense = monthly.Expense
			minMonth = index
		}
		if !bestSavingsSet || monthly.Balance > bestSavings {
			bestSavings = monthly.Balance
			bestSavingsMonth = index
			bestSavingsSet = true
		}
	}

	report.NetSavings, err = report.TotalIncome.SubChecked(report.TotalExpense)
	if err != nil {
		return nil, err
	}
	if report.TotalIncome > 0 {
		report.SavingsRate = float64(report.NetSavings.Cents()) / float64(report.TotalIncome.Cents()) * 100
	}
	report.AverageExpense, err = report.TotalExpense.DivideChecked(12)
	if err != nil {
		return nil, err
	}
	report.AverageIncome, err = report.TotalIncome.DivideChecked(12)
	if err != nil {
		return nil, err
	}
	report.MaxExpenseMonth = monthNames[maxMonth]
	report.MinExpenseMonth = monthNames[minMonth]
	report.BestSavingsMonth = monthNames[bestSavingsMonth]
	report.MaxExpenseRemark = maxSingleExpense.Remark
	if maxSingleExpense.CategoryName != "" {
		report.MaxExpenseRemark = maxSingleExpense.CategoryName
		if maxSingleExpense.Remark != "" {
			report.MaxExpenseRemark += ": " + maxSingleExpense.Remark
		}
	}
	if report.ActiveDays > 0 {
		report.DailyAvgExpense, err = report.TotalExpense.DivideChecked(int64(report.ActiveDays))
		if err != nil {
			return nil, err
		}
	}
	report.TopExpenses = reportCategorySumsToStats(expenseCategories, report.TotalExpense, 10)
	report.TopIncomes = reportCategorySumsToStats(incomeCategories, report.TotalIncome, 10)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return report, nil
}

func reportCategorySumsToStats(sums []repository.ReportCategorySum, total money.Amount, limit int) []CategoryStat {
	if limit > 0 && len(sums) > limit {
		sums = sums[:limit]
	}
	result := make([]CategoryStat, 0, len(sums))
	for _, sum := range sums {
		item := CategoryStat{
			CategoryID: sum.CategoryID, CategoryName: sum.CategoryName, CategoryIcon: sum.CategoryIcon,
			Amount: sum.Total, Count: sum.Count,
		}
		if total > 0 {
			item.Percentage = float64(sum.Total.Cents()) / float64(total.Cents()) * 100
		}
		result = append(result, item)
	}
	return result
}

// GetAvailableYears returns years that have transactions
func (s *ExportService) GetAvailableYears(userID uint) ([]int, error) {
	return s.GetAvailableYearsWithContext(s.repositoryContext(), userID)
}

func (s *ExportService) repositoryContext() context.Context {
	if statement := s.txRepo.DB().Statement; statement != nil && statement.Context != nil {
		return statement.Context
	}
	return context.Background()
}

func (s *ExportService) GetAvailableYearsWithContext(ctx context.Context, userID uint) ([]int, error) {
	repo := s.txRepo.WithContext(ctx)
	years, err := repo.DistinctStatisticsYears(userID)
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return years, nil
}
