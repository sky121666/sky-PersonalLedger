package handler

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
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

type transactionListContextKey struct{}

type transactionListSQLCall struct {
	context context.Context
	query   string
	err     error
}

type transactionListSQLProbe struct {
	gorm.ConnPool
	logger.Interface
	mu       sync.Mutex
	calls    []transactionListSQLCall
	failures []transactionListSQLCall
}

func (probe *transactionListSQLProbe) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	probe.mu.Lock()
	probe.calls = append(probe.calls, transactionListSQLCall{context: ctx, query: query})
	probe.mu.Unlock()
	return probe.ConnPool.QueryContext(ctx, query, args...)
}

func (probe *transactionListSQLProbe) Trace(ctx context.Context, _ time.Time, query func() (string, int64), err error) {
	if err != nil {
		statement, _ := query()
		probe.mu.Lock()
		probe.failures = append(probe.failures, transactionListSQLCall{context: ctx, query: statement, err: err})
		probe.mu.Unlock()
	}
}

func (probe *transactionListSQLProbe) snapshot() ([]transactionListSQLCall, []transactionListSQLCall) {
	probe.mu.Lock()
	defer probe.mu.Unlock()
	return append([]transactionListSQLCall(nil), probe.calls...), append([]transactionListSQLCall(nil), probe.failures...)
}

type transactionListSQLGate struct {
	entered     chan struct{}
	release     chan struct{}
	enterOnce   sync.Once
	releaseOnce sync.Once
}

func (gate *transactionListSQLGate) wait() int {
	gate.enterOnce.Do(func() {
		close(gate.entered)
		<-gate.release
	})
	return 1
}

func (gate *transactionListSQLGate) open() {
	gate.releaseOnce.Do(func() { close(gate.release) })
}

type transactionListContextFixture struct {
	handler *TransactionHandler
	repo    *repository.TransactionRepository
	db      *gorm.DB
	probe   *transactionListSQLProbe
	gate    *transactionListSQLGate
}

func newTransactionListContextFixture(t *testing.T) *transactionListContextFixture {
	t.Helper()
	gin.SetMode(gin.TestMode)
	gate := &transactionListSQLGate{entered: make(chan struct{}), release: make(chan struct{})}
	driverName := "transaction-list-context-" + uuid.NewString()
	sql.Register(driverName, &sqlite3.SQLiteDriver{
		ConnectHook: func(connection *sqlite3.SQLiteConn) error {
			return connection.RegisterFunc("transaction_list_cancel_gate", gate.wait, false)
		},
	})
	db, err := gorm.Open(sqlite.New(sqlite.Config{
		DriverName: driverName,
		DSN:        filepath.Join(t.TempDir(), "transaction-list.db"),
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
	if err := db.AutoMigrate(&model.Account{}, &model.Category{}, &model.Transaction{}); err != nil {
		t.Fatal(err)
	}
	accounts := []model.Account{
		{ID: "cancel-wallet", UserID: 101, Name: "本人现金", Type: "cash"},
		{ID: "cancel-target", UserID: 101, Name: "本人银行卡", Type: "bank"},
		{ID: "foreign-wallet", UserID: 202, Name: "他人现金", Type: "cash"},
	}
	categories := []model.Category{
		{ID: "cancel-category", UserID: 101, Name: "已停用的出行分类", Type: "expense"},
		{ID: "foreign-category", UserID: 202, Name: "他人分类", Type: "expense"},
	}
	for _, records := range []any{&accounts, &categories} {
		if err := db.Create(records).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Delete(&categories[0]).Error; err != nil {
		t.Fatal(err)
	}
	memberID := "cancel-member"
	at := time.Date(2026, 11, 3, 12, 0, 0, 0, time.Local)
	transactions := []model.Transaction{
		{ID: "cancel-match-first", UserID: 101, AccountID: accounts[0].ID, ToAccountID: &accounts[1].ID, CategoryID: &categories[0].ID, MemberID: &memberID, Type: "expense", Amount: 12.5, Tags: `["旅行"]`, Remark: "出行", TransactionDate: at},
		{ID: "cancel-match-second", UserID: 101, AccountID: accounts[0].ID, ToAccountID: &accounts[1].ID, CategoryID: &categories[0].ID, MemberID: &memberID, Type: "expense", Amount: 7.5, Tags: `["旅行"]`, Remark: "出行", TransactionDate: at.AddDate(0, 0, 1)},
		{ID: "cancel-excluded-tag", UserID: 101, AccountID: accounts[0].ID, CategoryID: &categories[0].ID, MemberID: &memberID, Type: "expense", Amount: 10, Tags: `["旅行家"]`, Remark: "出行", TransactionDate: at},
		{ID: "cancel-excluded-system", UserID: 101, AccountID: accounts[0].ID, CategoryID: &categories[0].ID, MemberID: &memberID, Type: "expense", Amount: 10, Source: "system", Tags: `["旅行"]`, Remark: "出行", TransactionDate: at},
		{ID: "cancel-excluded-member", UserID: 101, AccountID: accounts[0].ID, CategoryID: &categories[0].ID, Type: "expense", Amount: 10, Tags: `["旅行"]`, Remark: "出行", TransactionDate: at},
		{ID: "cancel-foreign", UserID: 202, AccountID: accounts[2].ID, ToAccountID: &accounts[2].ID, CategoryID: &categories[1].ID, MemberID: &memberID, Type: "expense", Amount: 999, Tags: `["旅行"]`, Remark: "出行", TransactionDate: at},
		{ID: "cancel-foreign-references", UserID: 101, AccountID: accounts[2].ID, ToAccountID: &accounts[2].ID, CategoryID: &categories[1].ID, Type: "expense", Amount: 1, Tags: `["关联隔离"]`, TransactionDate: at},
	}
	if err := db.Create(&transactions).Error; err != nil {
		t.Fatal(err)
	}
	probe := &transactionListSQLProbe{ConnPool: sqlDB, Interface: logger.Default.LogMode(logger.Silent)}
	db.Config.ConnPool = probe
	db.Statement.ConnPool = probe
	db.Logger = probe
	repo := repository.NewTransactionRepository(db)
	transactionService := service.NewTransactionService(repo, nil, nil, nil, nil, nil)
	return &transactionListContextFixture{
		handler: NewTransactionHandler(transactionService), repo: repo, db: db, probe: probe, gate: gate,
	}
}

func (fixture *transactionListContextFixture) blockSQL(t *testing.T, ctx context.Context, stage string) {
	t.Helper()
	block := func(query *gorm.DB) {
		if query.Statement.Context != ctx {
			return
		}
		selection := strings.ToLower(strings.Join(query.Statement.Selects, " "))
		if expression, ok := query.Statement.Clauses["SELECT"].Expression.(clause.Expr); ok {
			selection += strings.ToLower(expression.SQL)
		}
		matches := stage == "count" && query.Statement.Table == "transactions" && strings.Contains(selection, "count(") ||
			stage == "page" && query.Statement.Table == "transactions" && selection == "" ||
			stage == "account" && query.Statement.Table == "accounts" ||
			stage == "category" && query.Statement.Table == "categories" ||
			stage == "summary" && query.Statement.Table == "transactions" && strings.Contains(selection, "sum(")
		if matches {
			query.Statement.AddClause(clause.Where{Exprs: []clause.Expression{clause.Expr{
				SQL: "transaction_list_cancel_gate() = 1 AND (WITH RECURSIVE cancel_work(step) AS (SELECT 1 UNION ALL SELECT step + 1 FROM cancel_work WHERE step < 10000000) SELECT SUM(step) FROM cancel_work) > 0",
			}}})
		}
	}
	if err := fixture.db.Callback().Query().Before("gorm:query").Register("transaction-list-context-gate", block); err != nil {
		t.Fatal(err)
	}
	if err := fixture.db.Callback().Row().Before("gorm:row").Register("transaction-list-context-gate", block); err != nil {
		t.Fatal(err)
	}
}

func transactionListContextTarget(withSummary bool) string {
	values := url.Values{
		"type": {"expense"}, "tag_name": {"旅行"},
		"account_id": {"cancel-wallet"}, "category_id": {"cancel-category"}, "member_id": {"cancel-member"},
		"start_date": {"2026-11-01"}, "end_date": {"2026-11-06"}, "min_amount": {"5"}, "max_amount": {"20"},
		"keyword": {"出行"}, "page": {"2"}, "page_size": {"1"},
	}
	if withSummary {
		values.Set("scope", "statistics")
		values.Set("with_summary", "true")
	}
	return "/transactions?" + values.Encode()
}

type transactionListContextResult struct {
	response *httptest.ResponseRecorder
	errors   []error
}

func performTransactionListContextRequest(handler *TransactionHandler, ctx context.Context, userID uint, target string) transactionListContextResult {
	result := transactionListContextResult{response: httptest.NewRecorder()}
	router := gin.New()
	router.GET("/transactions", func(request *gin.Context) {
		request.Set("userID", userID)
		handler.List(request)
		for _, requestError := range request.Errors {
			result.errors = append(result.errors, requestError.Err)
		}
	})
	router.ServeHTTP(result.response, httptest.NewRequest(http.MethodGet, target, nil).WithContext(ctx))
	return result
}

func assertTransactionListContextFailure(t *testing.T, result transactionListContextResult, cause error) {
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
	if envelope.Code != 50001 || envelope.Message != "failed to list transactions" || len(envelope.Data) != 0 {
		t.Fatalf("cancellation changed the HTTP contract or exposed partial results: %s", result.response.Body)
	}
	for _, requestError := range result.errors {
		if errors.Is(requestError, cause) {
			return
		}
	}
	t.Fatalf("handler errors = %v, want %v", result.errors, cause)
}

func assertTransactionListContextSuccess(t *testing.T, result transactionListContextResult, withSummary bool) {
	t.Helper()
	if result.response.Code != http.StatusOK || len(result.errors) != 0 {
		t.Fatalf("request failed: status = %d, errors = %v, body = %s", result.response.Code, result.errors, result.response.Body)
	}
	var envelope struct {
		Code int                             `json:"code"`
		Data service.ListTransactionResponse `json:"data"`
	}
	if err := json.Unmarshal(result.response.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	data := envelope.Data
	if envelope.Code != 0 || data.Total != 2 || data.Page != 2 || data.PageSize != 1 || len(data.List) != 1 || data.List[0].ID != "cancel-match-first" {
		t.Fatalf("filtered pagination or user isolation changed: %+v", envelope)
	}
	transaction := data.List[0]
	if transaction.Account == nil || transaction.Account.ID != "cancel-wallet" || transaction.Account.UserID != 101 ||
		transaction.Category == nil || transaction.Category.ID != "cancel-category" || transaction.Category.UserID != 101 ||
		transaction.ToAccount == nil || transaction.ToAccount.ID != "cancel-target" || transaction.ToAccount.UserID != 101 {
		t.Fatalf("owned historical associations changed: %+v", transaction)
	}
	if withSummary {
		if data.Summary == nil || data.Summary.Income != 0 || data.Summary.Expense != 20 || data.Summary.Net != -20 {
			t.Fatalf("summary must cover both filtered pages: %+v", data.Summary)
		}
	} else if data.Summary != nil {
		t.Fatalf("unrequested summary returned: %+v", data.Summary)
	}
}

type transactionListCancelAfterSQLLogger struct {
	logger.Interface
	requestContext context.Context
	cancel         context.CancelFunc
	withSummary    bool
	triggered      bool
	completedRows  int64
}

func (observer *transactionListCancelAfterSQLLogger) Trace(ctx context.Context, started time.Time, query func() (string, int64), err error) {
	statement, rows := query()
	observer.Interface.Trace(ctx, started, func() (string, int64) { return statement, rows }, err)
	if ctx != observer.requestContext || err != nil {
		return
	}
	normalized := strings.ToLower(statement)
	matches := !observer.withSummary && strings.HasPrefix(normalized, "select * from `transactions`") ||
		observer.withSummary && strings.Contains(normalized, "sum(") && strings.Contains(normalized, "from `transactions`")
	if matches {
		observer.triggered = true
		observer.completedRows = rows
		observer.cancel()
	}
}

func TestTransactionListRequestContextCanceledAfterLastSQL(t *testing.T) {
	for _, withSummary := range []bool{false, true} {
		for _, legacy := range []bool{false, true} {
			t.Run(fmt.Sprintf("summary=%t/legacy=%t", withSummary, legacy), func(t *testing.T) {
				fixture := newTransactionListContextFixture(t)
				ctx, cancel := context.WithCancel(context.WithValue(context.Background(), transactionListContextKey{}, "after-last-sql"))
				defer cancel()
				observer := &transactionListCancelAfterSQLLogger{
					Interface: fixture.probe, requestContext: ctx, cancel: cancel, withSummary: withSummary,
				}
				fixture.db.Logger = observer
				if legacy {
					boundRepo := repository.NewTransactionRepository(fixture.db.WithContext(ctx))
					transactionService := service.NewTransactionService(boundRepo, nil, nil, nil, nil, nil)
					request := service.ListTransactionRequest{
						Type: "expense", AccountID: "cancel-wallet", CategoryID: "cancel-category",
						MemberID: "cancel-member", TagName: "旅行", Page: 2, PageSize: 1,
					}
					if withSummary {
						request.Scope = "statistics"
						request.WithSummary = true
					}
					result, err := transactionService.List(101, request)
					assertTransactionListLastSQLCompleted(t, fixture, observer)
					if !errors.Is(err, context.Canceled) || result != nil {
						t.Fatalf("legacy service returned data after its final SQL was canceled: result = %+v, err = %v", result, err)
					}
				} else {
					result := performTransactionListContextRequest(fixture.handler, ctx, 101, transactionListContextTarget(withSummary))
					assertTransactionListLastSQLCompleted(t, fixture, observer)
					assertTransactionListContextFailure(t, result, context.Canceled)
				}
				assertTransactionListContextSuccess(t, performTransactionListContextRequest(fixture.handler, context.Background(), 101, transactionListContextTarget(withSummary)), withSummary)
			})
		}
	}
}

func assertTransactionListLastSQLCompleted(t *testing.T, fixture *transactionListContextFixture, observer *transactionListCancelAfterSQLLogger) {
	t.Helper()
	if !observer.triggered || observer.completedRows != 1 {
		t.Fatalf("cancellation did not follow a completed final SQL query: triggered = %t, rows = %d", observer.triggered, observer.completedRows)
	}
	_, failures := fixture.probe.snapshot()
	if len(failures) != 0 {
		t.Fatalf("SQL failed before the service cancellation boundary: %+v", failures)
	}
}

type transactionListSQLitePseudoMySQLDialect struct{ gorm.Dialector }

func (transactionListSQLitePseudoMySQLDialect) Name() string { return "mysql" }

func TestTransactionListRequestContextSQLitePseudoMySQLProbeErrors(t *testing.T) {
	for _, withSummary := range []bool{false, true} {
		for _, failure := range []string{"canceled", "deadline", "canceled_after_probe_error", "capability_unavailable"} {
			t.Run(fmt.Sprintf("summary=%t/%s", withSummary, failure), func(t *testing.T) {
				fixture := newTransactionListContextFixture(t)
				db := fixture.db.Session(&gorm.Session{NewDB: true})
				db.Config.Dialector = transactionListSQLitePseudoMySQLDialect{db.Config.Dialector}
				handler := NewTransactionHandler(service.NewTransactionService(repository.NewTransactionRepository(db), nil, nil, nil, nil, nil))
				ctx := context.Background()
				var cause error
				canceledAfterProbe := false
				if failure == "canceled" {
					canceled, cancel := context.WithCancel(ctx)
					cancel()
					ctx, cause = canceled, context.Canceled
				} else if failure == "deadline" {
					expired, cancel := context.WithDeadline(ctx, time.Now().Add(-time.Second))
					defer cancel()
					ctx, cause = expired, context.DeadlineExceeded
				} else if failure == "canceled_after_probe_error" {
					canceled, cancel := context.WithCancel(ctx)
					defer cancel()
					ctx, cause = canceled, context.Canceled
					if err := db.Callback().Row().After("gorm:row").Register("transaction-list-cancel-after-probe-error", func(query *gorm.DB) {
						if strings.Contains(query.Statement.SQL.String(), "JSON_TABLE") && query.Error != nil && ctx.Err() == nil {
							canceledAfterProbe = true
							cancel()
						}
					}); err != nil {
						t.Fatal(err)
					}
				}
				result := performTransactionListContextRequest(handler, ctx, 101, transactionListContextTarget(withSummary))
				calls, failures := fixture.probe.snapshot()
				if len(calls) != 1 || !strings.Contains(calls[0].query, "JSON_TABLE") || calls[0].context != ctx || len(failures) == 0 {
					t.Fatalf("expected the MySQL capability branch to query real SQLite: calls = %+v, failures = %+v", calls, failures)
				}
				if cause != nil {
					if failure == "canceled_after_probe_error" {
						if !canceledAfterProbe || errors.Is(failures[0].err, cause) {
							t.Fatalf("expected cancellation after a real SQLite capability error: canceled = %t, SQL error = %v", canceledAfterProbe, failures[0].err)
						}
					} else if !errors.Is(failures[0].err, cause) {
						t.Fatalf("SQL error = %v, want %v", failures[0].err, cause)
					}
					assertTransactionListContextFailure(t, result, cause)
					return
				}
				var envelope struct {
					Code    int             `json:"code"`
					Message string          `json:"message"`
					Data    json.RawMessage `json:"data"`
				}
				if err := json.Unmarshal(result.response.Body.Bytes(), &envelope); err != nil {
					t.Fatal(err)
				}
				if result.response.Code != http.StatusUnprocessableEntity || envelope.Code != 42206 ||
					envelope.Message != repository.ErrTransactionTagFilterUnavailable.Error() || len(envelope.Data) != 0 {
					t.Fatalf("non-canceled capability error changed: %d %s", result.response.Code, result.response.Body)
				}
			})
		}
	}
}

func TestTransactionListRequestContextCanceledBeforeSQL(t *testing.T) {
	for _, withSummary := range []bool{false, true} {
		for _, cause := range []error{context.Canceled, context.DeadlineExceeded} {
			t.Run(fmt.Sprintf("summary=%t/%v", withSummary, cause), func(t *testing.T) {
				fixture := newTransactionListContextFixture(t)
				var ctx context.Context
				var cancel context.CancelFunc
				if cause == context.Canceled {
					ctx, cancel = context.WithCancel(context.Background())
					cancel()
				} else {
					ctx, cancel = context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
				}
				defer cancel()
				result := performTransactionListContextRequest(fixture.handler, ctx, 101, transactionListContextTarget(withSummary))
				assertTransactionListContextFailure(t, result, cause)
				assertTransactionListContextSuccess(t, performTransactionListContextRequest(fixture.handler, context.Background(), 101, transactionListContextTarget(withSummary)), withSummary)
			})
		}
	}
}

func TestTransactionListRequestContextReachesEverySQLQuery(t *testing.T) {
	for _, withSummary := range []bool{false, true} {
		t.Run(fmt.Sprintf("summary=%t", withSummary), func(t *testing.T) {
			fixture := newTransactionListContextFixture(t)
			ctx := context.WithValue(context.Background(), transactionListContextKey{}, "healthy")
			assertTransactionListContextSuccess(t, performTransactionListContextRequest(fixture.handler, ctx, 101, transactionListContextTarget(withSummary)), withSummary)
			calls, failures := fixture.probe.snapshot()
			if len(calls) < 5 || len(failures) != 0 {
				t.Fatalf("expected real count, page and three association SQL queries: calls = %+v, failures = %+v", calls, failures)
			}
			summaryFound := false
			for _, call := range calls {
				if call.context != ctx {
					t.Errorf("request context did not reach database/sql: %s", call.query)
				}
				summaryFound = summaryFound || strings.Contains(strings.ToLower(call.query), "sum(")
			}
			if summaryFound != withSummary {
				t.Fatalf("summary SQL executed = %t, requested = %t", summaryFound, withSummary)
			}
		})
	}
}

func TestTransactionListRequestContextLegacyEntriesKeepBoundCancellation(t *testing.T) {
	fixture := newTransactionListContextFixture(t)
	ctx, cancel := context.WithCancel(context.WithValue(context.Background(), transactionListContextKey{}, "legacy"))
	cancel()
	boundRepo := repository.NewTransactionRepository(fixture.db.WithContext(ctx))
	transactionService := service.NewTransactionService(boundRepo, nil, nil, nil, nil, nil)
	for _, withSummary := range []bool{false, true} {
		t.Run(fmt.Sprintf("service/summary=%t", withSummary), func(t *testing.T) {
			request := service.ListTransactionRequest{Type: "expense"}
			if withSummary {
				request.Scope = "statistics"
				request.WithSummary = true
			}
			result, err := transactionService.List(101, request)
			if !errors.Is(err, context.Canceled) || result != nil {
				t.Fatalf("legacy service discarded the repository context: result = %+v, err = %v", result, err)
			}
		})
	}
	filter := repository.TransactionFilter{UserID: 101, Type: "expense", StatisticsScope: true, Page: 1, PageSize: 20}
	t.Run("repository/list", func(t *testing.T) {
		list, total, err := boundRepo.List(filter)
		if !errors.Is(err, context.Canceled) || list != nil || total != 0 {
			t.Fatalf("legacy repository discarded its context: list = %+v, total = %d, err = %v", list, total, err)
		}
	})
	t.Run("repository/summary", func(t *testing.T) {
		summary, err := boundRepo.FilterSummary(filter)
		if !errors.Is(err, context.Canceled) || summary != nil {
			t.Fatalf("legacy summary discarded its context: summary = %+v, err = %v", summary, err)
		}
	})
	calls, _ := fixture.probe.snapshot()
	if len(calls) != 4 {
		t.Fatalf("expected four canceled SQL calls from the legacy entries, got %d", len(calls))
	}
	for _, call := range calls {
		if call.context != ctx {
			t.Errorf("legacy bound context did not reach database/sql: %s", call.query)
		}
	}
	assertTransactionListContextSuccess(t, performTransactionListContextRequest(fixture.handler, context.Background(), 101, transactionListContextTarget(true)), true)
}

func TestTransactionListRequestContextKeepsUsersIsolated(t *testing.T) {
	fixture := newTransactionListContextFixture(t)
	for _, test := range []struct {
		userID  uint
		total   int64
		expense float64
	}{
		{userID: 101, total: 2, expense: 20},
		{userID: 202, total: 1, expense: 999},
	} {
		t.Run(fmt.Sprint(test.userID), func(t *testing.T) {
			ctx := context.WithValue(context.Background(), transactionListContextKey{}, test.userID)
			target := "/transactions?scope=statistics&type=expense&with_summary=true&member_id=cancel-member&tag_name=" + url.QueryEscape("旅行")
			result := performTransactionListContextRequest(fixture.handler, ctx, test.userID, target)
			if result.response.Code != http.StatusOK || len(result.errors) != 0 {
				t.Fatalf("request failed: %d %s, errors = %v", result.response.Code, result.response.Body, result.errors)
			}
			var envelope struct {
				Data service.ListTransactionResponse `json:"data"`
			}
			if err := json.Unmarshal(result.response.Body.Bytes(), &envelope); err != nil {
				t.Fatal(err)
			}
			data := envelope.Data
			if data.Total != test.total || int64(len(data.List)) != test.total || data.Summary == nil || float64(data.Summary.Expense) != test.expense {
				t.Fatalf("list or summary crossed user scope: %+v", data)
			}
			for _, transaction := range data.List {
				if transaction.UserID != test.userID || transaction.Account == nil || transaction.Account.UserID != test.userID ||
					transaction.Category == nil || transaction.Category.UserID != test.userID ||
					transaction.ToAccount == nil || transaction.ToAccount.UserID != test.userID {
					t.Fatalf("transaction or association crossed user scope: %+v", transaction)
				}
			}
		})
	}
	target := "/transactions?scope=statistics&type=expense&with_summary=true&tag_name=" + url.QueryEscape("关联隔离")
	result := performTransactionListContextRequest(fixture.handler, context.Background(), 101, target)
	if result.response.Code != http.StatusOK || len(result.errors) != 0 {
		t.Fatalf("request failed: %d %s, errors = %v", result.response.Code, result.response.Body, result.errors)
	}
	var envelope struct {
		Data service.ListTransactionResponse `json:"data"`
	}
	if err := json.Unmarshal(result.response.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	data := envelope.Data
	if data.Total != 1 || len(data.List) != 1 || data.Summary == nil || data.Summary.Expense != 1 {
		t.Fatalf("owned transaction with foreign references was lost: %+v", data)
	}
	if data.List[0].Account != nil || data.List[0].Category != nil || data.List[0].ToAccount != nil {
		t.Fatalf("foreign association data leaked: %+v", data.List[0])
	}
}

func TestTransactionListRequestContextCancelsActiveSQL(t *testing.T) {
	for _, stage := range []string{"count", "page", "account", "category", "summary"} {
		t.Run(stage, func(t *testing.T) {
			fixture := newTransactionListContextFixture(t)
			ctx, cancel := context.WithCancel(context.WithValue(context.Background(), transactionListContextKey{}, stage))
			defer cancel()
			fixture.blockSQL(t, ctx, stage)
			finished := make(chan transactionListContextResult, 1)
			go func() {
				finished <- performTransactionListContextRequest(fixture.handler, ctx, 101, transactionListContextTarget(true))
			}()
			select {
			case <-fixture.gate.entered:
			case result := <-finished:
				t.Fatalf("request completed without reaching the %s SQL cancellation gate: status = %d, body = %s", stage, result.response.Code, result.response.Body)
			case <-time.After(5 * time.Second):
				t.Fatal("request did not reach its SQL cancellation gate")
			}
			cancel()
			fixture.gate.open()
			select {
			case result := <-finished:
				assertTransactionListContextFailure(t, result, context.Canceled)
			case <-time.After(5 * time.Second):
				t.Fatal("SQLite query did not stop after request cancellation")
			}
			_, failures := fixture.probe.snapshot()
			sqlCanceled := false
			for _, failure := range failures {
				if strings.Contains(failure.query, "transaction_list_cancel_gate") && errors.Is(failure.err, context.Canceled) {
					sqlCanceled = true
				}
			}
			if !sqlCanceled {
				t.Fatalf("real SQLite query did not report cancellation: %+v", failures)
			}
			assertTransactionListContextSuccess(t, performTransactionListContextRequest(fixture.handler, context.Background(), 101, transactionListContextTarget(true)), true)
		})
	}
}

func TestTransactionListRequestContextConcurrentRequestsStayIndependent(t *testing.T) {
	fixture := newTransactionListContextFixture(t)
	blockedCtx, cancel := context.WithCancel(context.WithValue(context.Background(), transactionListContextKey{}, "blocked"))
	defer cancel()
	fixture.blockSQL(t, blockedCtx, "summary")
	blocked := make(chan transactionListContextResult, 1)
	go func() {
		blocked <- performTransactionListContextRequest(fixture.handler, blockedCtx, 101, transactionListContextTarget(true))
	}()
	select {
	case <-fixture.gate.entered:
	case result := <-blocked:
		t.Fatalf("request did not reach summary SQL: %d %s", result.response.Code, result.response.Body)
	case <-time.After(5 * time.Second):
		t.Fatal("summary SQL did not start")
	}
	healthyCtx := context.WithValue(context.Background(), transactionListContextKey{}, "concurrent-healthy")
	healthy := make(chan transactionListContextResult, 1)
	go func() {
		healthy <- performTransactionListContextRequest(fixture.handler, healthyCtx, 101, transactionListContextTarget(true))
	}()
	select {
	case result := <-healthy:
		assertTransactionListContextSuccess(t, result, true)
	case <-time.After(5 * time.Second):
		t.Fatal("healthy request could not finish while the other request was in SQLite")
	}
	cancel()
	fixture.gate.open()
	select {
	case result := <-blocked:
		assertTransactionListContextFailure(t, result, context.Canceled)
	case <-time.After(5 * time.Second):
		t.Fatal("canceled summary SQL did not stop")
	}
	if fixture.repo.DB().Statement.Context.Value(transactionListContextKey{}) != nil || fixture.repo.DB().Statement.Context.Err() != nil {
		t.Fatal("request context leaked into the shared repository")
	}
	list, total, err := fixture.repo.List(repository.TransactionFilter{UserID: 101, Page: 1, PageSize: 20, TagName: "关联隔离"})
	if err != nil || total != 1 || len(list) != 1 {
		t.Fatalf("shared repository stopped working: list = %+v, total = %d, err = %v", list, total, err)
	}
	if list[0].Account != nil || list[0].Category != nil || list[0].ToAccount != nil {
		t.Fatalf("foreign association data leaked after cancellation: %+v", list[0])
	}
	result, err := fixture.handler.service.List(101, service.ListTransactionRequest{AccountID: "cancel-wallet", Type: "expense", TagName: "旅行", MemberID: "cancel-member", Scope: "statistics", WithSummary: true})
	if err != nil || result == nil || result.Total != 2 || result.Summary == nil || result.Summary.Expense != 20 {
		t.Fatalf("legacy service list changed after cancellation: result = %+v, err = %v", result, err)
	}
}
