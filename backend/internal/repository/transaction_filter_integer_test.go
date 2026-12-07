package repository

import (
	"math"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestTransactionFilterIntegerRejectsLossySumAndNet(t *testing.T) {
	for _, kind := range []string{"sum", "net"} {
		t.Run(kind, func(t *testing.T) {
			repos, owner, _ := newBehaviorFixture(t)
			account := model.Account{ID: uuid.NewString(), UserID: owner.ID, Name: "Filter fixture", Type: "cash"}
			if err := repos.Account.Create(&account); err != nil {
				t.Fatal(err)
			}
			expense := model.Transaction{ID: uuid.NewString(), UserID: owner.ID, AccountID: account.ID, Type: "expense", Amount: 0.01, TransactionDate: time.Now()}
			if err := repos.Transaction.Create(&expense); err != nil {
				t.Fatal(err)
			}
			if kind == "sum" {
				if err := repos.Transaction.DB().Exec("UPDATE transactions SET amount_cents = ? WHERE id = ?", int64(9_007_199_254_740_799), expense.ID).Error; err != nil {
					t.Fatal(err)
				}
			} else if err := repos.Transaction.Create(&model.Transaction{ID: uuid.NewString(), UserID: owner.ID, AccountID: account.ID, Type: "income", Amount: 90071992547408, TransactionDate: time.Now()}); err != nil {
				t.Fatal(err)
			}
			for _, statisticsScope := range []bool{false, true} {
				summary, err := repos.Transaction.FilterSummary(TransactionFilter{UserID: owner.ID, StatisticsScope: statisticsScope})
				if err == nil || summary != nil {
					t.Fatalf("filter summary published a rounded result: %+v %v", summary, err)
				}
			}
		})
	}
}

func TestTransactionFilterIntegerRejectsInvalidAmountBounds(t *testing.T) {
	repos, owner, _ := newBehaviorFixture(t)
	for _, value := range []money.Amount{money.Amount(math.NaN()), money.Amount(math.Inf(1))} {
		for _, filter := range []TransactionFilter{{UserID: owner.ID, MinAmount: &value}, {UserID: owner.ID, MaxAmount: &value}} {
			if summary, err := repos.Transaction.FilterSummary(filter); err == nil || summary != nil {
				t.Fatalf("invalid bound was silently treated as zero: %+v %v", summary, err)
			}
		}
	}
}
