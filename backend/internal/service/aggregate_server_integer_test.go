package service

import (
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func TestAggregateServerIntegerBoundary(t *testing.T) {
	for _, driver := range []string{"postgres", "mysql"} {
		t.Run(driver, func(t *testing.T) {
			dsn := strings.TrimSpace(os.Getenv("LEDGER_TEST_" + strings.ToUpper(driver) + "_DSN"))
			if dsn == "" {
				t.Skip("isolated database DSN not supplied")
			}
			db, err := database.InitWithConfig(config.DatabaseConfig{Driver: driver, DSN: dsn, MaxOpenConns: 8, MaxIdleConns: 4})
			if err != nil {
				t.Fatal(err)
			}
			sqlDB, err := db.DB()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = sqlDB.Close() })

			t.Run("exact-aggregate-query-families", func(t *testing.T) {
				repos, owner, cash := newAggregateServerFixture(t, db)
				start := time.Date(2026, time.November, 1, 0, 0, 0, 0, time.UTC)
				end := start.AddDate(0, 1, 0).Add(-time.Nanosecond)
				category := model.Category{ID: uuid.NewString(), UserID: owner, Name: "Aggregate fixture", Type: "expense"}
				member := model.FamilyMember{ID: uuid.NewString(), UserID: owner, Name: "Aggregate fixture"}
				if err := db.Create(&category).Error; err != nil {
					t.Fatal(err)
				}
				if err := db.Create(&member).Error; err != nil {
					t.Fatal(err)
				}
				row := model.Transaction{ID: uuid.NewString(), UserID: owner, AccountID: cash, CategoryID: &category.ID, MemberID: &member.ID, Type: "expense", Amount: 1, TransactionDate: start, Source: "manual"}
				if err := db.Create(&row).Error; err != nil {
					t.Fatal(err)
				}
				if err := db.Exec("UPDATE transactions SET amount_cents = ? WHERE id = ?", int64(9_007_199_254_740_799), row.ID).Error; err != nil {
					t.Fatal(err)
				}
				before := aggregateServerSnapshot(t, db, owner)
				reads := map[string]func() (any, error){
					"filter-summary": func() (any, error) {
						value, err := repos.Transaction.FilterSummary(repository.TransactionFilter{UserID: owner})
						return value, err
					},
					"statistics-filter-summary": func() (any, error) {
						value, err := repos.Transaction.FilterSummary(repository.TransactionFilter{UserID: owner, StatisticsScope: true})
						return value, err
					},
					"range": func() (any, error) {
						value, err := repos.Transaction.SumByDateRange(owner, start, end)
						return value, err
					},
					"day":   func() (any, error) { value, err := repos.Transaction.SumByDay(owner, start, end); return value, err },
					"month": func() (any, error) { value, err := repos.Transaction.SumByMonth(owner, start, end); return value, err },
					"year":  func() (any, error) { value, err := repos.Transaction.SumByYear(owner, start, end); return value, err },
					"category": func() (any, error) {
						value, err := repos.Transaction.SumByCategory(owner, start, end, "expense")
						return value, err
					},
					"report-category": func() (any, error) {
						value, err := repos.Transaction.SumByCategoryForReport(owner, start, end, "expense")
						return value, err
					},
					"member": func() (any, error) {
						value, err := repos.Transaction.SumExpenseByMember(owner, start, end)
						return value, err
					},
					"member-category": func() (any, error) {
						value, err := repos.Transaction.SumExpenseByMemberAndCategory(owner, start, end)
						return value, err
					},
					"account-delta": func() (any, error) {
						value, err := repos.Transaction.SumBalanceDeltaByAccount(owner, start, end)
						return value, err
					},
					"max-expense": func() (any, error) {
						value, err := repos.Transaction.MaxExpenseForReport(owner, start, end)
						return value, err
					},
				}
				for name, read := range reads {
					t.Run(name, func(t *testing.T) {
						value, err := read()
						if err == nil || !reflect.ValueOf(value).IsZero() {
							t.Fatalf("unsafe SQL result escaped as a partial aggregate: %#v %v", value, err)
						}
					})
				}
				if !reflect.DeepEqual(before, aggregateServerSnapshot(t, db, owner)) {
					t.Fatal("rejected aggregate reads changed financial facts")
				}
				if err := db.Exec("UPDATE transactions SET amount_cents = 1234 WHERE id = ?", row.ID).Error; err != nil {
					t.Fatal(err)
				}
				value, err := repos.Transaction.SumByDateRange(owner, start, end)
				if err != nil || value.Expense != 12.34 || value.Income != 0 || value.Count != 1 {
					t.Fatalf("same read did not recover: %+v %v", value, err)
				}
				for name, read := range reads {
					t.Run("recovered-"+name, func(t *testing.T) {
						value, err := read()
						if err != nil {
							t.Fatal(err)
						}
						requireRecoveredAggregate(t, name, value, cash, category.ID, member.ID)
					})
				}
			})

			t.Run("sum-outside-money-range", func(t *testing.T) {
				repos, owner, cash := newAggregateServerFixture(t, db)
				start := time.Date(2026, time.November, 1, 0, 0, 0, 0, time.UTC)
				for range 2 {
					if err := db.Create(&model.Transaction{ID: uuid.NewString(), UserID: owner, AccountID: cash, Type: "expense", Amount: 60000000000000, TransactionDate: start}).Error; err != nil {
						t.Fatal(err)
					}
				}
				if value, err := repos.Transaction.SumByDateRange(owner, start, start.AddDate(0, 1, 0)); err == nil || value != nil {
					t.Fatalf("oversized aggregate was published: %+v %v", value, err)
				}
			})

			t.Run("lending-clamp-with-unchanged-timestamp", func(t *testing.T) {
				fixed := time.Date(2026, time.November, 6, 0, 0, 0, 0, time.UTC)
				fixedDB := db.Session(&gorm.Session{NowFunc: func() time.Time { return fixed }})
				repos, owner, cash := newAggregateServerFixture(t, fixedDB)
				if err := fixedDB.Model(&model.Account{}).Where("id = ?", cash).Update("current_balance_cents", 10000).Error; err != nil {
					t.Fatal(err)
				}
				loan, err := newLendingTestService(repos).Create(owner, CreateLendingRequest{
					Type: "lend_out", ContactName: "Legacy clamp", Principal: 100,
					LendDate: "2026-11-06", AccountID: &cash, CreateTransaction: true,
				})
				if err != nil {
					t.Fatal(err)
				}
				if err := fixedDB.Exec("UPDATE lendings SET current_balance_cents = 0 WHERE id = ?", loan.ID).Error; err != nil {
					t.Fatal(err)
				}
				txSvc := NewTransactionService(repos.Transaction, repos.Account, repos.Reminder, repos.Lending, repos.FamilyMember, NewAccountLogService(repos.AccountLog, repos.Account))
				id := findLendingTransactionIDs(t, repos, owner, loan.ID)[0]
				if err := txSvc.Delete(id, owner); err != nil {
					t.Fatalf("legal zero clamp was mistaken for a concurrent edit: %v", err)
				}
				if got := lendingIntegerRaw(t, fixedDB, "SELECT current_balance_cents FROM accounts WHERE id = ?", cash); got != 10000 {
					t.Fatalf("source account refund = %d, want 10000", got)
				}
				for _, column := range []string{"current_balance_cents", "total_repaid_cents"} {
					if got := lendingIntegerRaw(t, fixedDB, "SELECT "+column+" FROM lendings WHERE id = ?", loan.ID); got != 0 {
						t.Fatalf("legacy clamp changed %s to %d", column, got)
					}
				}
			})

			t.Run("budget-remaining-is-exact", func(t *testing.T) {
				repos, owner, cash := newAggregateServerFixture(t, db)
				start := time.Now()
				svc := NewBudgetService(repos.Budget, repos.Transaction, repos.FamilyMember, repos.Category)
				if _, err := svc.SetTotalBudget(owner, SetBudgetRequest{Amount: 90071992547408}); err != nil {
					t.Fatal(err)
				}
				if err := db.Create(&model.Transaction{ID: uuid.NewString(), UserID: owner, AccountID: cash, Type: "expense", Amount: 0.01, TransactionDate: start}).Error; err != nil {
					t.Fatal(err)
				}
				before := aggregateServerSnapshot(t, db, owner)
				if value, err := svc.List(owner, start.Format("2006-01")); err == nil || value != nil {
					t.Fatalf("budget remaining silently lost a cent: %+v %v", value, err)
				}
				if !reflect.DeepEqual(before, aggregateServerSnapshot(t, db, owner)) {
					t.Fatal("failed budget query changed stored rules")
				}
			})

			t.Run("net-worth-confirmation-rolls-back", func(t *testing.T) {
				_, owner, cash := newAggregateServerFixture(t, db)
				if err := db.Model(&model.Account{}).Where("id = ?", cash).Update("current_balance_cents", int64(9_007_199_254_740_800)).Error; err != nil {
					t.Fatal(err)
				}
				svc := NewNetWorthService(db)
				loan := netWorthLending(t, db, owner, 0.01, "lend_out")
				source := candidateFor(t, currentNetWorth(t, svc, owner), loan.ID)
				req := NetWorthDecisionRequest{SourceType: source.SourceType, SourceID: source.SourceID, SourceRevision: source.SourceRevision, ExpectedRevision: source.DecisionRevision, Decision: model.NetWorthInclude}
				before := aggregateServerSnapshot(t, db, owner)
				observed := false
				const callback = "test:aggregate-decision-created"
				if err := db.Callback().Create().After("gorm:create").Register(callback, func(tx *gorm.DB) {
					if row, ok := tx.Statement.Dest.(*model.NetWorthDecision); ok && row.UserID == owner && tx.Error == nil {
						observed = true
					}
				}); err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = db.Callback().Create().Remove(callback) })
				if value, err := svc.AppendDecision(owner, req); err == nil || value != nil || !observed {
					t.Fatalf("decision did not reach the late aggregate rollback: observed=%v result=%+v err=%v", observed, value, err)
				}
				if !reflect.DeepEqual(before, aggregateServerSnapshot(t, db, owner)) {
					t.Fatal("rejected confirmation left its declaration or financial effects")
				}
				if err := db.Model(&model.Account{}).Where("id = ?", cash).Update("current_balance_cents", 10000).Error; err != nil {
					t.Fatal(err)
				}
				if value, err := svc.AppendDecision(owner, req); err != nil || value.ConfirmedNetWorth != 100.01 {
					t.Fatalf("original declaration could not retry: %+v %v", value, err)
				}
			})
		})
	}
}

func newAggregateServerFixture(t *testing.T, db *gorm.DB) (*repository.Repositories, uint, string) {
	t.Helper()
	repos := repository.NewRepositories(db)
	user := model.User{Username: "aggregate-" + uuid.NewString(), PasswordHash: "synthetic"}
	if err := repos.User.Create(&user); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		for _, table := range []any{&model.NetWorthDecision{}, &model.BudgetRevision{}, &model.Budget{}, &model.Transaction{}, &model.AccountLog{}, &model.FamilyMember{}, &model.Category{}, &model.LendingRecord{}, &model.Lending{}, &model.Account{}} {
			if err := db.Unscoped().Where("user_id = ?", user.ID).Delete(table).Error; err != nil {
				t.Error(err)
			}
		}
		if err := db.Unscoped().Delete(&model.User{}, user.ID).Error; err != nil {
			t.Error(err)
		}
	})
	return repos, user.ID, createAccountForTest(t, repos, user.ID, 0)
}

func aggregateServerSnapshot(t *testing.T, db *gorm.DB, userID uint) map[string][]map[string]any {
	t.Helper()
	state := financeAtomicitySnapshot(t, db, userID)
	for _, table := range []string{"budgets", "budget_revisions", "net_worth_decisions", "lendings"} {
		var rows []map[string]any
		if err := db.Table(table).Where("user_id = ?", userID).Order("id").Find(&rows).Error; err != nil {
			t.Fatal(err)
		}
		state[table] = rows
	}
	return state
}

func requireRecoveredAggregate(t *testing.T, name string, value any, accountID, categoryID, memberID string) {
	t.Helper()
	valid := false
	switch result := value.(type) {
	case *repository.TransactionSummary:
		valid = result != nil && result.Income == 0 && result.Expense == 12.34 && result.Net == -12.34
	case *repository.DateRangeSum:
		valid = result != nil && result.Income == 0 && result.Expense == 12.34 && result.Count == 1
	case []repository.DailySum:
		expectedDate := map[string]string{"day": "2026-11-01", "month": "2026-11", "year": "2026"}
		valid = len(result) == 1 && result[0].Income == 0 && result[0].Expense == 12.34 && result[0].Date == expectedDate[name]
	case []repository.CategorySum:
		valid = len(result) == 1 && result[0].CategoryID == categoryID && result[0].Total == 12.34 && result[0].Count == 1
	case []repository.ReportCategorySum:
		valid = len(result) == 1 && result[0].CategoryID == categoryID && result[0].CategoryName == "Aggregate fixture" && result[0].Total == 12.34 && result[0].Count == 1
	case []repository.MemberExpenseSum:
		valid = len(result) == 1 && result[0].MemberID == memberID && result[0].Total == 12.34 && result[0].Count == 1
	case []repository.MemberCategoryExpenseSum:
		valid = len(result) == 1 && result[0].MemberID == memberID && result[0].CategoryID == categoryID && result[0].Total == 12.34 && result[0].Count == 1
	case []repository.AccountBalanceDeltaSum:
		valid = len(result) == 1 && result[0].AccountID == accountID && result[0].BalanceDelta == -12.34
	case repository.MaxExpenseSummary:
		valid = result.Amount == 12.34 && result.CategoryName == "Aggregate fixture"
	}
	if !valid {
		t.Fatalf("recovered %s returned wrong facts: %#v", name, value)
	}
}
