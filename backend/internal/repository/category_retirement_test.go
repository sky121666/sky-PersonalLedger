package repository

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

func TestCategoryRetirementCannotBeUndoneByStaleMetadataUpdate(t *testing.T) {
	repos, owner, _ := newRepositoryTestFixture(t)
	category := &model.Category{ID: uuid.NewString(), UserID: owner.ID, Name: "历史名称", Type: "expense"}
	if err := repos.Category.Create(category); err != nil {
		t.Fatal(err)
	}
	stale, err := repos.Category.GetByID(category.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := repos.Category.Delete(category.ID); err != nil {
		t.Fatal(err)
	}
	stale.Name = "并发编辑"
	if err := repos.Category.Update(stale); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Errorf("stale metadata update = %v, want record not found", err)
	}
	var retained model.Category
	if err := repos.Category.DB().Unscoped().First(&retained, "id = ?", category.ID).Error; err != nil {
		t.Fatal(err)
	}
	if !retained.DeletedAt.Valid || retained.Name != "历史名称" {
		t.Fatalf("stale metadata save revived or renamed history: %+v", retained)
	}
}

func TestHistoricalCategoryReadsPreserveNamesAndOwnership(t *testing.T) {
	repos, owner, other := newRepositoryTestFixture(t)
	account := &model.Account{ID: uuid.NewString(), UserID: owner.ID, Name: "Wallet", Type: "cash"}
	if err := repos.Account.Create(account); err != nil {
		t.Fatal(err)
	}
	for _, categoryOwner := range []uint{owner.ID, other.ID} {
		category := &model.Category{ID: uuid.NewString(), UserID: categoryOwner, Name: "历史分类", Type: "expense"}
		if err := repos.Category.Create(category); err != nil {
			t.Fatal(err)
		}
		transaction := &model.Transaction{ID: uuid.NewString(), UserID: owner.ID, AccountID: account.ID, CategoryID: &category.ID, Type: "expense", Amount: 2500, TransactionDate: time.Now()}
		if err := repos.Transaction.Create(transaction); err != nil {
			t.Fatal(err)
		}
		if err := repos.Category.Delete(category.ID); err != nil {
			t.Fatal(err)
		}

		check := func(t *testing.T, tx *model.Transaction, err error) {
			t.Helper()
			if err != nil {
				t.Fatal(err)
			}
			if tx.CategoryID == nil || *tx.CategoryID != category.ID || tx.Amount != 2500 {
				t.Fatalf("history changed: %+v", tx)
			}
			if categoryOwner == owner.ID {
				if tx.Category == nil || tx.Category.Name != "历史分类" {
					t.Fatalf("historical category name missing: %+v", tx)
				}
			} else if tx.Category != nil {
				t.Fatalf("another user's category leaked: %+v", tx.Category)
			}
		}
		t.Run("detail", func(t *testing.T) {
			tx, err := repos.Transaction.GetByID(transaction.ID)
			check(t, tx, err)
			tx, err = repos.Transaction.GetByIDForUser(transaction.ID, owner.ID)
			check(t, tx, err)
		})
		t.Run("list", func(t *testing.T) {
			rows, _, err := repos.Transaction.List(TransactionFilter{UserID: owner.ID, CategoryID: category.ID, Page: 1, PageSize: 20})
			if err != nil || len(rows) != 1 {
				t.Fatalf("list = %+v, %v", rows, err)
			}
			check(t, &rows[0], nil)
		})
		t.Run("export", func(t *testing.T) {
			rows, err := repos.Transaction.GetAllForExport(owner.ID, nil, nil)
			if err != nil {
				t.Fatal(err)
			}
			for i := range rows {
				if rows[i].ID == transaction.ID {
					check(t, &rows[i], nil)
					return
				}
			}
			t.Fatal("export omitted historical transaction")
		})
	}
}
