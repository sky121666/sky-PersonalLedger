package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
)

func TestTransactionEditPreservesLegacyCreateReplay(t *testing.T) {
	svc, repos, userID := newTransactionTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	req := CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: accountID, TransactionDate: "2026-10-31", IdempotencyKey: "legacy-create-retry"}
	first, err := svc.Create(userID, req)
	if err != nil {
		t.Fatal(err)
	}
	// Exact pre-revision wire shape, independent of the current request encoder.
	legacy := fmt.Sprintf(`{"type":"expense","amount":10.00,"account_id":"%s","to_account_id":null,"category_id":null,"transaction_date":"2026-10-31","remark":"","images":"","tags":"","member_id":null,"paid_by_member_id":null,"idempotency_key":"legacy-create-retry"}`, accountID)
	hash := sha256.Sum256([]byte(legacy))
	if err := repos.Transaction.DB().Model(&model.RepaymentRequest{}).Where("user_id = ? AND operation = ? AND target_id = ?", userID, "transaction", first.ID).Update("payload_hash", hex.EncodeToString(hash[:])).Error; err != nil {
		t.Fatal(err)
	}
	replay, err := svc.Create(userID, req)
	if err != nil {
		t.Fatalf("legacy pending creation cannot replay: %v", err)
	}
	if replay.ID != first.ID {
		t.Fatal("retry created a different transaction")
	}
	account, err := repos.Account.GetByID(accountID)
	if err != nil {
		t.Fatal(err)
	}
	if account.CurrentBalance != 90 {
		t.Fatalf("retry changed balance: %v", account.CurrentBalance)
	}
}

func TestTransactionEditVersionTracksStoredFieldsOnly(t *testing.T) {
	base := model.Transaction{ID: "tx", UserID: 1, AccountID: "account", Type: "expense", Amount: 10, Source: "manual", TransactionDate: time.Date(2026, 10, 31, 0, 0, 0, 123, time.UTC), UpdatedAt: time.Date(2026, 10, 31, 1, 0, 0, 456, time.UTC)}
	revision := TransactionEditVersion(&base)
	value := "changed"
	for _, change := range []struct {
		name   string
		mutate func(*model.Transaction)
	}{
		{"amount", func(tx *model.Transaction) { tx.Amount = 10.01 }},
		{"principal", func(tx *model.Transaction) { tx.PrincipalAmount = 1 }},
		{"interest", func(tx *model.Transaction) { tx.InterestAmount = 1 }},
		{"account", func(tx *model.Transaction) { tx.AccountID = value }},
		{"to account", func(tx *model.Transaction) { tx.ToAccountID = &value }},
		{"category", func(tx *model.Transaction) { tx.CategoryID = &value }},
		{"member", func(tx *model.Transaction) { tx.MemberID = &value }},
		{"payer", func(tx *model.Transaction) { tx.PaidByMemberID = &value }},
		{"type", func(tx *model.Transaction) { tx.Type = "income" }},
		{"date", func(tx *model.Transaction) { tx.TransactionDate = tx.TransactionDate.Add(time.Nanosecond) }},
		{"remark", func(tx *model.Transaction) { tx.Remark = value }},
		{"tags", func(tx *model.Transaction) { tx.Tags = `["changed"]` }},
		{"images", func(tx *model.Transaction) { tx.Images = `["changed.png"]` }},
		{"updated at", func(tx *model.Transaction) { tx.UpdatedAt = tx.UpdatedAt.Add(time.Nanosecond) }},
	} {
		t.Run(change.name, func(t *testing.T) {
			next := base
			change.mutate(&next)
			if TransactionEditVersion(&next) == revision {
				t.Fatal("stored field change did not expire revision")
			}
		})
	}
	next := base
	next.Account = &model.Account{Name: "renamed", CurrentBalance: 999}
	next.Category = &model.Category{Name: "retired", Type: "expense"}
	next.TransactionDate = next.TransactionDate.In(time.FixedZone("ledger", 8*3600))
	next.UpdatedAt = next.UpdatedAt.In(time.FixedZone("ledger", 8*3600))
	if TransactionEditVersion(&next) != revision {
		t.Fatal("hydration or timezone representation changed revision")
	}
}

// Losing the revision comparison must not roll back/reapply balances or tags.
func TestTransactionEditRejectsOutdatedRequest(t *testing.T) {
	svc, repos, userID := newTransactionTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	req := CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: accountID, TransactionDate: "2026-10-31", Remark: "current"}
	tx, err := svc.Create(userID, req)
	if err != nil {
		t.Fatal(err)
	}
	var logsBefore int64
	if err := repos.Transaction.DB().Model(&model.AccountLog{}).Count(&logsBefore).Error; err != nil {
		t.Fatal(err)
	}
	req.Amount = 90
	req.Remark = "stale draft"
	// JSON also verifies the wire field reaches the service request.
	if err := json.Unmarshal([]byte(`{"expected_revision":"obsolete-snapshot"}`), &req); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Update(tx.ID, userID, req); err == nil {
		t.Fatal("outdated request overwrote the transaction")
	}
	current, err := svc.GetByID(tx.ID, userID)
	if err != nil {
		t.Fatal(err)
	}
	if current.Amount != 10 || current.Remark != "current" {
		t.Fatalf("transaction changed: %+v", current)
	}
	account, err := repos.Account.GetByID(accountID)
	if err != nil {
		t.Fatal(err)
	}
	if account.CurrentBalance != 90 {
		t.Fatalf("balance = %v, want 90", account.CurrentBalance)
	}
	var logsAfter int64
	if err := repos.Transaction.DB().Model(&model.AccountLog{}).Count(&logsAfter).Error; err != nil {
		t.Fatal(err)
	}
	if logsAfter != logsBefore {
		t.Fatalf("rejected edit added balance logs: %d -> %d", logsBefore, logsAfter)
	}
}

func TestTransactionEditRetiredCategory(t *testing.T) {
	for _, scenario := range []string{"keep original", "change type", "switch category", "new transaction"} {
		t.Run(scenario, func(t *testing.T) {
			svc, repos, userID := newTransactionTestService(t)
			accountID := createAccountForTest(t, repos, userID, 100)
			category := model.Category{ID: uuid.NewString(), UserID: userID, Type: "expense", Name: "retired"}
			other := model.Category{ID: uuid.NewString(), UserID: userID, Type: "expense", Name: "also retired"}
			db := repos.Transaction.DB()
			if err := db.Create(&category).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Create(&other).Error; err != nil {
				t.Fatal(err)
			}
			req := CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: accountID, CategoryID: &category.ID, TransactionDate: "2026-10-31"}
			tx, err := svc.Create(userID, req)
			if err != nil {
				t.Fatal(err)
			}
			if err := db.Delete(&category).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Delete(&other).Error; err != nil {
				t.Fatal(err)
			}
			req.Remark = "corrected historical note"
			switch scenario {
			case "change type":
				req.Type = "income"
			case "switch category":
				req.CategoryID = &other.ID
			}
			if scenario == "new transaction" {
				_, err = svc.Create(userID, req)
			} else {
				_, err = svc.Update(tx.ID, userID, req)
			}
			if scenario == "keep original" {
				if err != nil {
					t.Fatalf("same retired category must allow correction: %v", err)
				}
				current, err := svc.GetByID(tx.ID, userID)
				if err != nil {
					t.Fatal(err)
				}
				if current.CategoryID == nil || *current.CategoryID != category.ID || current.Remark != req.Remark {
					t.Fatalf("historical category/note lost: %+v", current)
				}
			} else if err == nil {
				t.Fatal("retired category accepted for a new reference/type")
			}
		})
	}
}
