package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"github.com/sky/personal-ledger/internal/service"
	"gorm.io/gorm"
)

func budgetRevisionMoneyRouter(t *testing.T) (*gin.Engine, *gorm.DB) {
	t.Helper()
	db, err := database.Init(filepath.Join(t.TempDir(), "budget-money.db"))
	if err != nil {
		t.Fatal(err)
	}
	repos := repository.NewRepositories(db)
	owner := &model.User{Username: "budget-money-owner", PasswordHash: "fixture"}
	if err := repos.User.Create(owner); err != nil {
		t.Fatal(err)
	}
	h := NewBudgetHandler(service.NewBudgetService(repos.Budget, repos.Transaction, repos.FamilyMember, repos.Category))
	router := gin.New()
	withUser := catalogUserHandler(owner.ID)
	router.POST("/budgets/revisions", withUser(h.SetRevision))
	router.POST("/budgets/total", withUser(h.SetTotal))
	router.GET("/budgets", withUser(h.List))
	return router, db
}

func TestBudgetRevisionJSONRejectsLossyOrNonCentAmounts(t *testing.T) {
	for _, tc := range []struct {
		name, field, amount string
		active              bool
	}{
		{"subcent", "amount", "1.001", true},
		{"half-cent", "amount", "1.005", true},
		{"tiny-half-cent", "amount", "0.005", true},
		{"negative-before-rounding", "amount", "-0.004", false},
		{"unrepresentable-cent", "amount", "70368744177664.01", true},
		{"serialized-safe-cent-boundary", "amount", "90071992547409.9", true},
		{"case-folded-field", "Amount", "70368744177664.01", true},
		{"null", "amount", "null", false},
		{"quoted", "amount", `"1.01"`, true},
		{"exponent-remains-unsupported", "amount", "1e2", true},
		{"missing-explicit-zero", "", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			router, db := budgetRevisionMoneyRouter(t)
			amount := ""
			if tc.field != "" {
				amount = fmt.Sprintf(`,%q:%s`, tc.field, tc.amount)
			}
			body := fmt.Sprintf(`{"effective_month":%q,"expected_revision":0,"alert_threshold":80,"is_active":%t%s}`,
				time.Now().In(time.Local).Format("2006-01"), tc.active, amount)
			result := performCatalogRequest(router, http.MethodPost, "/budgets/revisions", body)
			assertHandlerStatus(t, result, http.StatusBadRequest)
			for _, row := range []any{&model.Budget{}, &model.BudgetRevision{}} {
				var count int64
				if err := db.Model(row).Count(&count).Error; err != nil || count != 0 {
					t.Fatalf("rejected input created rows: count=%d error=%v", count, err)
				}
			}
		})
	}
}

func TestBudgetRevisionJSONExactMoneyPersistsAndReplays(t *testing.T) {
	for _, tc := range []struct {
		amount, serialized string
		cents              int64
		active             bool
	}{
		{"1.01", "1.01", 101, true},
		{"0.29", "0.29", 29, true},
		{"0.01", "0.01", 1, true},
		{"3500.25", "3500.25", 350025, true},
		{"1.0100", "1.01", 101, true},
		{"70368744177664.00", "70368744177664.00", 7036874417766400, true},
		{"90071992547409.91", "90071992547409.91", 9007199254740991, true},
		{"0", "0.00", 0, false},
	} {
		t.Run(tc.amount, func(t *testing.T) {
			router, db := budgetRevisionMoneyRouter(t)
			month := time.Now().In(time.Local).Format("2006-01")
			body := fmt.Sprintf(`{"effective_month":%q,"expected_revision":0,"amount":%s,"alert_threshold":80,"is_active":%t}`,
				month, tc.amount, tc.active)
			first := performCatalogRequest(router, http.MethodPost, "/budgets/revisions", body)
			assertHandlerStatus(t, first, http.StatusOK)
			var response struct {
				Data model.BudgetRevision `json:"data"`
			}
			if err := json.Unmarshal(first.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			var raw struct{ AmountCents int64 }
			if err := db.Table("budget_revisions").Select("amount_cents").Where("id = ?", response.Data.ID).Take(&raw).Error; err != nil {
				t.Fatal(err)
			}
			var read model.BudgetRevision
			if err := db.First(&read, "id = ?", response.Data.ID).Error; err != nil {
				t.Fatal(err)
			}
			if raw.AmountCents != tc.cents || read.Amount.Cents() != tc.cents || response.Data.Amount.Cents() != tc.cents {
				t.Fatalf("money changed: SQL=%d read=%d JSON=%d want=%d",
					raw.AmountCents, read.Amount.Cents(), response.Data.Amount.Cents(), tc.cents)
			}
			retry := performCatalogRequest(router, http.MethodPost, "/budgets/revisions", body)
			assertHandlerStatus(t, retry, http.StatusOK)
			if first.Body.String() != retry.Body.String() {
				t.Fatalf("retry changed the saved revision: %s / %s", first.Body.String(), retry.Body.String())
			}
			list := performCatalogRequest(router, http.MethodGet, "/budgets?month="+month, "")
			assertHandlerStatus(t, list, http.StatusOK)
			var listed struct {
				Data struct {
					Total struct {
						Amount *json.Number `json:"amount"`
					} `json:"total_budget"`
				} `json:"data"`
			}
			if err := json.Unmarshal(list.Body.Bytes(), &listed); err != nil {
				t.Fatal(err)
			}
			if tc.active && listed.Data.Total.Amount == nil || !tc.active && listed.Data.Total.Amount != nil {
				t.Fatalf("wrong allowance null state: %s", list.Body.String())
			}
			if tc.active && listed.Data.Total.Amount.String() != tc.serialized {
				t.Fatalf("GET decimal changed: got=%s want=%s", listed.Data.Total.Amount.String(), tc.serialized)
			}
		})
	}
}

func TestBudgetRevisionMoneyGuardDoesNotChangeLegacyJSONRounding(t *testing.T) {
	router, db := budgetRevisionMoneyRouter(t)
	result := performCatalogRequest(router, http.MethodPost, "/budgets/total", `{"amount":1.005}`)
	assertHandlerStatus(t, result, http.StatusOK)
	var raw struct{ AmountCents int64 }
	if err := db.Table("budgets").Select("amount_cents").Take(&raw).Error; err != nil || raw.AmountCents != 101 {
		t.Fatalf("legacy money behavior changed: cents=%d error=%v", raw.AmountCents, err)
	}
}
