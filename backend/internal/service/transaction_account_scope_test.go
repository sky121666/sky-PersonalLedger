package service

import (
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
)

func TestTransactionRejectsForeignTargetOnNonTransfer(t *testing.T) {
	for _, txType := range []string{"expense", "income"} {
		for _, operation := range []string{"create", "update"} {
			t.Run(txType+"/"+operation, func(t *testing.T) {
				svc, repos, userID := newTransactionTestService(t)
				other := &model.User{Username: "other-owner", PasswordHash: "test-only"}
				if err := repos.User.Create(other); err != nil {
					t.Fatal(err)
				}
				accountID := createAccountForTest(t, repos, userID, 100)
				foreignID := createAccountForTest(t, repos, other.ID, 900)
				req := CreateTransactionRequest{
					Type: txType, Amount: 10, AccountID: accountID,
					TransactionDate: "2026-11-03",
				}
				var existing *model.Transaction
				if operation == "update" {
					var err error
					existing, err = svc.Create(userID, req)
					if err != nil {
						t.Fatal(err)
					}
					req.ExpectedRevision = TransactionEditVersion(existing)
				}
				req.ToAccountID = &foreignID
				var err error
				if operation == "create" {
					_, err = svc.Create(userID, req)
				} else {
					_, err = svc.Update(existing.ID, userID, req)
				}
				if err == nil {
					t.Fatal("non-transfer accepted an account belonging to another owner")
				}
				foreign, err := repos.Account.GetByID(foreignID)
				if err != nil || foreign.CurrentBalance != 900 {
					t.Fatalf("foreign balance changed: %+v, %v", foreign, err)
				}
				if existing != nil {
					after, err := svc.GetByID(existing.ID, userID)
					if err != nil || after.ToAccountID != nil {
						t.Fatalf("rejected update changed the transaction: %+v, %v", after, err)
					}
				}
			})
		}
	}
}

func TestHistoricalTransactionAssociationsStayWithinOwner(t *testing.T) {
	_, repos, userID := newTransactionTestService(t)
	other := &model.User{Username: "other-owner", PasswordHash: "test-only"}
	if err := repos.User.Create(other); err != nil {
		t.Fatal(err)
	}
	accountID := createAccountForTest(t, repos, userID, 100)
	foreignID := createAccountForTest(t, repos, other.ID, 900)
	// A legacy malformed reference must not expose the other owner's account.
	tx := &model.Transaction{
		ID: "historical-foreign-target", UserID: userID, AccountID: accountID,
		ToAccountID: &foreignID, Type: "expense", Amount: 10,
		TransactionDate: time.Date(2026, 11, 3, 0, 0, 0, 0, time.UTC),
	}
	if err := repos.Transaction.Create(tx); err != nil {
		t.Fatal(err)
	}
	assertScoped := func(t *testing.T, rows []model.Transaction, err error) {
		t.Helper()
		if err != nil || len(rows) != 1 {
			t.Fatalf("read historical transaction: %v, rows=%d", err, len(rows))
		}
		if rows[0].Account == nil || rows[0].Account.ID != accountID {
			t.Fatal("own account association was lost")
		}
		if rows[0].ToAccount != nil {
			t.Fatal("historical association exposed another owner's account")
		}
	}
	t.Run("detail", func(t *testing.T) {
		row, err := repos.Transaction.GetByIDForUser(tx.ID, userID)
		if err != nil {
			t.Fatal(err)
		}
		assertScoped(t, []model.Transaction{*row}, nil)
	})
	t.Run("internal-detail", func(t *testing.T) {
		row, err := repos.Transaction.GetByID(tx.ID)
		if err != nil {
			t.Fatal(err)
		}
		assertScoped(t, []model.Transaction{*row}, nil)
	})
	t.Run("list", func(t *testing.T) {
		rows, _, err := repos.Transaction.List(repository.TransactionFilter{UserID: userID, Page: 1, PageSize: 10})
		assertScoped(t, rows, err)
	})
	t.Run("export", func(t *testing.T) {
		rows, err := repos.Transaction.GetAllForExport(userID, nil, nil)
		assertScoped(t, rows, err)
	})
}
