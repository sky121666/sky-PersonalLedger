package handler

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/mattn/go-sqlite3"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"github.com/sky/personal-ledger/internal/service"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"gorm.io/gorm/logger"
)

type statisticsContextKey struct{}

type statisticsSQLCall struct {
	context context.Context
	query   string
	err     error
}

type statisticsSQLProbe struct {
	gorm.ConnPool
	logger.Interface
	mu       sync.Mutex
	calls    []statisticsSQLCall
	failures []statisticsSQLCall
}

func (probe *statisticsSQLProbe) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	probe.record(ctx, query)
	return probe.ConnPool.QueryContext(ctx, query, args...)
}

func (probe *statisticsSQLProbe) record(ctx context.Context, query string) {
	probe.mu.Lock()
	probe.calls = append(probe.calls, statisticsSQLCall{context: ctx, query: query})
	probe.mu.Unlock()
}

// Keep observing the driver's actual reads when a report opens a snapshot.
func (probe *statisticsSQLProbe) BeginTx(ctx context.Context, opts *sql.TxOptions) (gorm.ConnPool, error) {
	tx, err := probe.ConnPool.(gorm.TxBeginner).BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	return &statisticsSQLTx{Tx: tx, probe: probe}, nil
}

type statisticsSQLTx struct {
	*sql.Tx
	probe *statisticsSQLProbe
}

func (tx *statisticsSQLTx) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	tx.probe.record(ctx, query)
	return tx.Tx.QueryContext(ctx, query, args...)
}

func (probe *statisticsSQLProbe) Trace(ctx context.Context, _ time.Time, query func() (string, int64), err error) {
	if err != nil {
		statement, _ := query()
		probe.mu.Lock()
		probe.failures = append(probe.failures, statisticsSQLCall{context: ctx, query: statement, err: err})
		probe.mu.Unlock()
	}
}

func (probe *statisticsSQLProbe) snapshot() ([]statisticsSQLCall, []statisticsSQLCall) {
	probe.mu.Lock()
	defer probe.mu.Unlock()
	return append([]statisticsSQLCall(nil), probe.calls...), append([]statisticsSQLCall(nil), probe.failures...)
}

type statisticsSQLGate struct {
	entered     chan struct{}
	release     chan struct{}
	enterOnce   sync.Once
	releaseOnce sync.Once
	mu          sync.Mutex
	completed   []int64
}

func (gate *statisticsSQLGate) wait() int {
	gate.enterOnce.Do(func() {
		close(gate.entered)
		<-gate.release
	})
	return 1
}

func (gate *statisticsSQLGate) open() {
	gate.releaseOnce.Do(func() { close(gate.release) })
}

func (gate *statisticsSQLGate) complete(total int64) int64 {
	gate.mu.Lock()
	gate.completed = append(gate.completed, total)
	gate.mu.Unlock()
	return total
}

func (gate *statisticsSQLGate) completedSums() []int64 {
	gate.mu.Lock()
	defer gate.mu.Unlock()
	return append([]int64(nil), gate.completed...)
}

type statisticsContextFixture struct {
	handler *StatisticsHandler
	service *service.StatisticsService
	db      *gorm.DB
	probe   *statisticsSQLProbe
	gate    *statisticsSQLGate
	month   string
}

func newStatisticsContextFixture(t *testing.T) *statisticsContextFixture {
	t.Helper()
	gin.SetMode(gin.TestMode)
	gate := &statisticsSQLGate{entered: make(chan struct{}), release: make(chan struct{})}
	driverName := "statistics-context-" + uuid.NewString()
	sql.Register(driverName, &sqlite3.SQLiteDriver{
		ConnectHook: func(connection *sqlite3.SQLiteConn) error {
			if err := connection.RegisterFunc("statistics_cancel_gate", gate.wait, false); err != nil {
				return err
			}
			return connection.RegisterFunc("statistics_cancel_complete", gate.complete, false)
		},
	})
	db, err := gorm.Open(sqlite.New(sqlite.Config{
		DriverName: driverName,
		DSN:        filepath.Join(t.TempDir(), "statistics.db"),
	}), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(2)
	t.Cleanup(func() {
		if err := sqlDB.Close(); err != nil {
			t.Error(err)
		}
	})
	t.Cleanup(gate.open)
	if err := db.AutoMigrate(&model.Account{}, &model.Category{}, &model.Transaction{}, &model.AccountLog{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	currentMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	categoryID := "statistics-food"
	accounts := []model.Account{
		{ID: "statistics-cash", UserID: 101, Name: "现金", Type: "cash", InitialBalance: 1000, CurrentBalance: 1500, CreatedAt: currentMonth.AddDate(0, -3, 0)},
		{ID: "statistics-foreign", UserID: 202, Name: "其他用户", Type: "cash", CurrentBalance: 9999},
	}
	category := model.Category{ID: categoryID, UserID: 101, Name: "已停用的餐饮", Type: "expense"}
	transactions := []model.Transaction{
		{ID: "statistics-income", UserID: 101, AccountID: accounts[0].ID, Type: "income", Amount: 100, TransactionDate: currentMonth.Add(12 * time.Hour)},
		{ID: "statistics-expense", UserID: 101, AccountID: accounts[0].ID, CategoryID: &categoryID, Type: "expense", Amount: 25, TransactionDate: currentMonth.Add(12 * time.Hour)},
		{ID: "statistics-previous", UserID: 101, AccountID: accounts[0].ID, CategoryID: &categoryID, Type: "expense", Amount: 10, TransactionDate: currentMonth.AddDate(0, -1, 0).Add(12 * time.Hour)},
		{ID: "statistics-history", UserID: 101, AccountID: accounts[0].ID, CategoryID: &categoryID, Type: "expense", Amount: 5, TransactionDate: currentMonth.AddDate(-1, 0, 0).Add(12 * time.Hour)},
		{ID: "statistics-foreign", UserID: 202, AccountID: accounts[1].ID, Type: "expense", Amount: 999, TransactionDate: currentMonth.Add(12 * time.Hour)},
	}
	logs := []model.AccountLog{
		{ID: "statistics-oldest-log", UserID: 101, AccountID: accounts[0].ID, Type: "adjustment", BalanceBefore: 1000, BalanceAfter: 1100, CreatedAt: currentMonth.AddDate(0, -2, 0).Add(12 * time.Hour)},
		{ID: "statistics-previous-log", UserID: 101, AccountID: accounts[0].ID, Type: "adjustment", BalanceBefore: 1100, BalanceAfter: 1200, CreatedAt: currentMonth.AddDate(0, -1, 0).Add(12 * time.Hour)},
	}
	for _, records := range []any{&accounts, &category, &transactions, &logs} {
		if err := db.Create(records).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Delete(&category).Error; err != nil {
		t.Fatal(err)
	}
	probe := &statisticsSQLProbe{ConnPool: sqlDB, Interface: logger.Default.LogMode(logger.Silent)}
	db.Config.ConnPool = probe
	db.Statement.ConnPool = probe
	db.Logger = probe
	statisticsService := service.NewStatisticsService(
		repository.NewTransactionRepository(db), repository.NewCategoryRepository(db),
		repository.NewAccountRepository(db), repository.NewAccountLogRepository(db),
	)
	return &statisticsContextFixture{
		handler: NewStatisticsHandler(statisticsService), service: statisticsService,
		db: db, probe: probe, gate: gate, month: currentMonth.Format("2006-01"),
	}
}

func (fixture *statisticsContextFixture) target(path string) string {
	if path == "asset-trend" {
		return "/statistics/asset-trend?months=3"
	}
	return "/statistics/" + path + "?month=" + fixture.month
}

func (fixture *statisticsContextFixture) blockSQL(t *testing.T, table string, occurrence int) {
	t.Helper()
	var mutex sync.Mutex
	matches := 0
	block := func(query *gorm.DB) {
		statement := query.Statement.SQL.String()
		if table == "account_logs" {
			if !strings.Contains(statement, "account_logs") {
				return
			}
		} else if query.Statement.Table != table {
			return
		}
		mutex.Lock()
		matches++
		selected := matches == occurrence
		mutex.Unlock()
		if !selected {
			return
		}
		predicate := "statistics_cancel_gate() = 1 AND statistics_cancel_complete((WITH RECURSIVE statistics_cancel_work(step) AS (SELECT 1 UNION ALL SELECT step + 1 FROM statistics_cancel_work WHERE step < 10000000) SELECT SUM(step) FROM statistics_cancel_work)) > 0"
		if table == "account_logs" {
			// Gate the batch once, independently of the internal joins or aliases.
			statement = "SELECT * FROM (" + statement + ") AS history WHERE " + predicate
			query.Statement.SQL.Reset()
			query.Statement.SQL.WriteString(statement)
		} else {
			query.Statement.AddClause(clause.Where{Exprs: []clause.Expression{clause.Expr{SQL: predicate}}})
		}
	}
	if err := fixture.db.Callback().Query().Before("gorm:query").Register("statistics-context-gate", block); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Callback().Row().Before("gorm:row").Register("statistics-context-gate", block); err != nil {
		t.Fatal(err)
	}
}

type statisticsContextResult struct {
	response *httptest.ResponseRecorder
	errors   []error
}

func performStatisticsContextRequest(handler *StatisticsHandler, ctx context.Context, target string) statisticsContextResult {
	result := statisticsContextResult{response: httptest.NewRecorder()}
	router := gin.New()
	router.Use(func(request *gin.Context) {
		request.Set("userID", uint(101))
		request.Next()
		for _, requestError := range request.Errors {
			result.errors = append(result.errors, requestError.Err)
		}
	})
	router.GET("/statistics/overview", handler.Overview)
	router.GET("/statistics/categories", handler.Categories)
	router.GET("/statistics/trend", handler.Trend)
	router.GET("/statistics/asset-trend", handler.AssetTrend)
	router.ServeHTTP(result.response, httptest.NewRequest(http.MethodGet, target, nil).WithContext(ctx))
	return result
}

func assertStatisticsContextFailure(t *testing.T, result statisticsContextResult, path string, cause error) {
	t.Helper()
	if result.response.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500; body = %s", result.response.Code, result.response.Body)
	}
	var envelope struct {
		Code    int             `json:"code"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(result.response.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	messages := map[string]string{
		"overview": "failed to load statistics overview", "categories": "failed to load category statistics",
		"trend": "failed to load trend statistics", "asset-trend": "failed to load asset trend statistics",
	}
	if envelope.Code != 50001 || envelope.Message != messages[path] || len(envelope.Data) != 0 {
		t.Fatalf("cancellation changed the error contract or returned partial data: %s", result.response.Body)
	}
	for _, requestError := range result.errors {
		if errors.Is(requestError, cause) {
			return
		}
	}
	t.Fatalf("handler errors = %v, want %v", result.errors, cause)
}

func assertStatisticsContextSuccess(t *testing.T, result statisticsContextResult, path string) {
	t.Helper()
	if result.response.Code != http.StatusOK || len(result.errors) != 0 {
		t.Fatalf("status = %d, errors = %v, body = %s", result.response.Code, result.errors, result.response.Body)
	}
	var envelope struct {
		Code int             `json:"code"`
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(result.response.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Code != 0 {
		t.Fatalf("success code = %d", envelope.Code)
	}
	switch path {
	case "overview":
		var data service.OverviewResponse
		if err := json.Unmarshal(envelope.Data, &data); err != nil {
			t.Fatal(err)
		}
		if data.Income != 100 || data.Expense != 25 || data.Balance != 75 || data.TransactionCount != 2 {
			t.Fatalf("overview changed: %+v", data)
		}
	case "categories":
		var data service.CategoryStatResponse
		if err := json.Unmarshal(envelope.Data, &data); err != nil {
			t.Fatal(err)
		}
		if data.Total != 25 || len(data.Items) != 1 {
			t.Fatalf("category totals changed: %+v", data)
		}
		item := data.Items[0]
		if item.CategoryID != "statistics-food" || item.CategoryName != "已停用的餐饮" || item.Amount != 25 || item.Count != 1 || item.Percentage != 100 {
			t.Fatalf("historical category metadata changed: %+v", item)
		}
	case "trend":
		var data service.TrendResponse
		if err := json.Unmarshal(envelope.Data, &data); err != nil {
			t.Fatal(err)
		}
		if data.TotalIncome != 100 || data.TotalExpense != 25 || len(data.Items) != 1 || data.Items[0].Balance != 75 {
			t.Fatalf("trend changed: %+v", data)
		}
	case "asset-trend":
		var data service.AssetTrendResponse
		if err := json.Unmarshal(envelope.Data, &data); err != nil {
			t.Fatal(err)
		}
		if data.CurrentAssets != 1500 || data.CurrentDebts != 0 || data.CurrentNetWorth != 1500 || len(data.Items) != 3 {
			t.Fatalf("asset totals changed: %+v", data)
		}
		if data.Items[0].NetWorth != 1100 || data.Items[1].NetWorth != 1200 || data.Items[2].NetWorth != 1500 ||
			data.Items[1].MonthExpense != 10 || data.Items[2].MonthIncome != 100 || data.Items[2].MonthExpense != 25 {
			t.Fatalf("historical asset snapshots changed: %+v", data.Items)
		}
	default:
		t.Fatalf("unknown statistics path %q", path)
	}
}

func waitStatisticsSQLGate(t *testing.T, fixture *statisticsContextFixture, finished <-chan statisticsContextResult) {
	t.Helper()
	select {
	case <-fixture.gate.entered:
	case result := <-finished:
		t.Fatalf("request finished without entering SQLite gate: status = %d, body = %s", result.response.Code, result.response.Body)
	case <-time.After(5 * time.Second):
		t.Fatal("request did not enter SQLite cancellation gate")
	}
}

func waitStatisticsContextResult(t *testing.T, finished <-chan statisticsContextResult) statisticsContextResult {
	t.Helper()
	select {
	case result := <-finished:
		return result
	case <-time.After(5 * time.Second):
		t.Fatal("statistics request did not finish")
		return statisticsContextResult{}
	}
}

func assertStatisticsSQLWorkInterrupted(t *testing.T, fixture *statisticsContextFixture) {
	t.Helper()
	if completed := fixture.gate.completedSums(); len(completed) != 0 {
		t.Fatalf("recursive SQLite work completed before cancellation was reported: sums = %v", completed)
	}
	t.Log("recursive completion markers after cancellation = 0")
}

func TestStatisticsRequestContextCanceledBeforeSQL(t *testing.T) {
	for _, path := range []string{"overview", "categories", "trend", "asset-trend"} {
		t.Run(path, func(t *testing.T) {
			fixture := newStatisticsContextFixture(t)
			for _, cause := range []error{context.Canceled, context.DeadlineExceeded} {
				t.Run(cause.Error(), func(t *testing.T) {
					var ctx context.Context
					var cancel context.CancelFunc
					if cause == context.Canceled {
						ctx, cancel = context.WithCancel(context.Background())
						cancel()
					} else {
						ctx, cancel = context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
					}
					defer cancel()
					result := performStatisticsContextRequest(fixture.handler, ctx, fixture.target(path))
					assertStatisticsContextFailure(t, result, path, cause)
					assertStatisticsContextSuccess(t, performStatisticsContextRequest(fixture.handler, context.Background(), fixture.target(path)), path)
				})
			}
		})
	}
}

func TestStatisticsRequestContextReachesEverySQLRead(t *testing.T) {
	for _, test := range []struct {
		path       string
		statements int
	}{
		{path: "overview", statements: 2},
		{path: "categories", statements: 2},
		{path: "trend", statements: 1},
		{path: "asset-trend", statements: 3},
	} {
		t.Run(test.path, func(t *testing.T) {
			fixture := newStatisticsContextFixture(t)
			ctx := context.WithValue(context.Background(), statisticsContextKey{}, test.path)
			result := performStatisticsContextRequest(fixture.handler, ctx, fixture.target(test.path))
			assertStatisticsContextSuccess(t, result, test.path)
			calls, failures := fixture.probe.snapshot()
			if len(calls) != test.statements || len(failures) != 0 {
				t.Fatalf("real SQL reads = %d, want %d; failures = %+v", len(calls), test.statements, failures)
			}
			for _, call := range calls {
				if call.context != ctx {
					t.Errorf("request context did not reach database/sql: %s", call.query)
				}
			}
		})
	}
}

type statisticsActiveSQLCase struct {
	name       string
	path       string
	period     string
	table      string
	occurrence int
}

func statisticsActiveSQLCases() []statisticsActiveSQLCase {
	return []statisticsActiveSQLCase{
		{name: "overview-current", path: "overview", table: "transactions", occurrence: 1},
		{name: "overview-previous", path: "overview", table: "transactions", occurrence: 2},
		{name: "categories-totals", path: "categories", table: "transactions", occurrence: 1},
		{name: "categories-history", path: "categories", table: "categories", occurrence: 1},
		{name: "trend-day", path: "trend", table: "transactions", occurrence: 1},
		{name: "trend-month", path: "trend", period: "year", table: "transactions", occurrence: 1},
		{name: "trend-year", path: "trend", period: "history", table: "transactions", occurrence: 1},
		{name: "assets-current", path: "asset-trend", table: "accounts", occurrence: 1},
		{name: "assets-monthly-transactions", path: "asset-trend", table: "transactions", occurrence: 1},
		{name: "assets-month-end-balances", path: "asset-trend", table: "account_logs", occurrence: 1},
	}
}

func TestStatisticsRequestContextCompletesActiveSQL(t *testing.T) {
	for _, test := range statisticsActiveSQLCases() {
		t.Run(test.name, func(t *testing.T) {
			fixture := newStatisticsContextFixture(t)
			fixture.blockSQL(t, test.table, test.occurrence)
			ctx := context.WithValue(context.Background(), statisticsContextKey{}, test.name)
			target := fixture.target(test.path)
			if test.period != "" {
				target += "&period=" + test.period
			}
			finished := make(chan statisticsContextResult, 1)
			go func() {
				finished <- performStatisticsContextRequest(fixture.handler, ctx, target)
			}()
			waitStatisticsSQLGate(t, fixture, finished)
			if completed := fixture.gate.completedSums(); len(completed) != 0 {
				t.Fatalf("recursive completion marker ran before releasing the SQLite gate: sums = %v", completed)
			}
			fixture.gate.open()
			result := waitStatisticsContextResult(t, finished)
			if result.response.Code != http.StatusOK || len(result.errors) != 0 {
				t.Fatalf("normal completion failed: status = %d, errors = %v, body = %s", result.response.Code, result.errors, result.response.Body)
			}
			if test.period == "" {
				assertStatisticsContextSuccess(t, result, test.path)
			}
			completed := fixture.gate.completedSums()
			if len(completed) == 0 {
				t.Fatal("normal SQLite read did not execute the recursive completion marker")
			}
			for _, total := range completed {
				if total != 50000005000000 {
					t.Fatalf("recursive completion marker received sum = %d, want 50000005000000", total)
				}
			}
			t.Logf("recursive completion markers = %d; sums = %v", len(completed), completed)
			calls, failures := fixture.probe.snapshot()
			if len(failures) != 0 {
				t.Fatalf("normal SQL completion reported errors: %+v", failures)
			}
			gatedSQL := false
			for _, call := range calls {
				if call.context != ctx {
					t.Errorf("normal completion lost request context: %s", call.query)
				}
				gatedSQL = gatedSQL || strings.Contains(call.query, "statistics_cancel_complete")
			}
			if !gatedSQL {
				t.Fatal("normal read did not execute SQL containing the completion marker")
			}
		})
	}
}

func TestStatisticsRequestContextCancelsActiveSQL(t *testing.T) {
	for _, test := range statisticsActiveSQLCases() {
		t.Run(test.name, func(t *testing.T) {
			fixture := newStatisticsContextFixture(t)
			fixture.blockSQL(t, test.table, test.occurrence)
			ctx, cancel := context.WithCancel(context.WithValue(context.Background(), statisticsContextKey{}, test.name))
			defer cancel()
			target := fixture.target(test.path)
			if test.period != "" {
				target += "&period=" + test.period
			}
			finished := make(chan statisticsContextResult, 1)
			go func() {
				finished <- performStatisticsContextRequest(fixture.handler, ctx, target)
			}()
			waitStatisticsSQLGate(t, fixture, finished)
			cancel()
			fixture.gate.open()
			result := waitStatisticsContextResult(t, finished)
			assertStatisticsContextFailure(t, result, test.path, context.Canceled)
			_, failures := fixture.probe.snapshot()
			canceledSQL := false
			for _, failure := range failures {
				if strings.Contains(failure.query, "statistics_cancel_gate") && failure.context == ctx && errors.Is(failure.err, context.Canceled) {
					canceledSQL = true
				}
			}
			if !canceledSQL {
				t.Fatalf("SQLite did not report cancellation for the gated query: %+v", failures)
			}
			assertStatisticsSQLWorkInterrupted(t, fixture)
			assertStatisticsContextSuccess(t, performStatisticsContextRequest(fixture.handler, context.Background(), fixture.target(test.path)), test.path)
		})
	}
}

func TestStatisticsRequestContextConcurrentRequestsStayIndependent(t *testing.T) {
	for _, test := range []struct {
		path  string
		table string
	}{
		{path: "overview", table: "transactions"},
		{path: "categories", table: "categories"},
		{path: "trend", table: "transactions"},
		{path: "asset-trend", table: "account_logs"},
	} {
		t.Run(test.path, func(t *testing.T) {
			fixture := newStatisticsContextFixture(t)
			fixture.blockSQL(t, test.table, 1)
			blockedCtx, cancel := context.WithCancel(context.WithValue(context.Background(), statisticsContextKey{}, "blocked"))
			defer cancel()
			blocked := make(chan statisticsContextResult, 1)
			go func() {
				blocked <- performStatisticsContextRequest(fixture.handler, blockedCtx, fixture.target(test.path))
			}()
			waitStatisticsSQLGate(t, fixture, blocked)
			healthyCtx := context.WithValue(context.Background(), statisticsContextKey{}, "healthy")
			healthy := make(chan statisticsContextResult, 1)
			go func() {
				healthy <- performStatisticsContextRequest(fixture.handler, healthyCtx, fixture.target(test.path))
			}()
			assertStatisticsContextSuccess(t, waitStatisticsContextResult(t, healthy), test.path)
			cancel()
			fixture.gate.open()
			assertStatisticsContextFailure(t, waitStatisticsContextResult(t, blocked), test.path, context.Canceled)
			assertStatisticsSQLWorkInterrupted(t, fixture)
			calls, _ := fixture.probe.snapshot()
			for _, call := range calls {
				expected := blockedCtx
				if call.context.Value(statisticsContextKey{}) == "healthy" {
					expected = healthyCtx
				}
				if call.context != expected {
					t.Errorf("concurrent SQL context was replaced: %s", call.query)
				}
			}
			if fixture.db.Statement.Context.Err() != nil || fixture.db.Statement.Context.Value(statisticsContextKey{}) != nil {
				t.Fatal("request context leaked into the shared database")
			}
			assertStatisticsContextSuccess(t, performStatisticsContextRequest(fixture.handler, context.Background(), fixture.target(test.path)), test.path)
			overview, err := fixture.service.GetOverview(101, fixture.month)
			if err != nil || overview == nil || overview.Balance != 75 {
				t.Fatalf("legacy direct overview changed: %+v, %v", overview, err)
			}
			categories, err := fixture.service.GetCategoryStats(101, fixture.month, "expense")
			if err != nil || categories == nil || categories.Total != 25 {
				t.Fatalf("legacy direct category statistics changed: %+v, %v", categories, err)
			}
			trend, err := fixture.service.GetTrend(101, fixture.month)
			if err != nil || trend == nil || trend.TotalExpense != 25 {
				t.Fatalf("legacy direct trend changed: %+v, %v", trend, err)
			}
			assets, err := fixture.service.GetAssetTrend(101, 3)
			if err != nil || assets == nil || len(assets.Items) != 3 || assets.Items[1].NetWorth != 1200 {
				t.Fatalf("legacy direct asset trend changed: %+v, %v", assets, err)
			}
		})
	}
}
