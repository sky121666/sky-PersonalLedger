package repository

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

func TestCategoryReferencesIncludeRetiredHistoryAndInactiveConfiguration(t *testing.T) {
	for _, tc := range []struct {
		name string
		seed func(uint, string, string) any
	}{
		{"transactions", func(user uint, id, category string) any {
			return &model.Transaction{ID: id, UserID: user, AccountID: "wallet", CategoryID: &category, Type: "expense", Amount: 100, TransactionDate: time.Now()}
		}},
		{"templates", func(user uint, id, category string) any {
			return &model.QuickTemplate{ID: id, UserID: user, Name: "Lunch", CategoryID: &category, Type: "expense", Amount: 100}
		}},
		{"budgets", func(user uint, id, category string) any {
			return &model.Budget{ID: id, UserID: user, CategoryID: &category, Amount: 100}
		}},
		{"recurring", func(user uint, id, category string) any {
			return &model.RecurringTransaction{ID: id, UserID: user, AccountID: "wallet", CategoryID: &category, Name: "Lunch", Type: "expense", Amount: 100, Frequency: "monthly", StartDate: time.Now()}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repos, owner, other := newBehaviorFixture(t)
			db := repos.Category.DB()
			if err := repos.Account.Create(&model.Account{ID: "wallet", UserID: owner.ID, Name: "Wallet", Type: "cash"}); err != nil {
				t.Fatal(err)
			}
			if err := repos.Category.Create(&model.Category{ID: "food", UserID: owner.ID, Name: "Food", Type: "expense"}); err != nil {
				t.Fatal(err)
			}
			// Historical corrupt foreign references must not make a user's scope
			// look referenced. Keep it present when checking the owned reference.
			if err := db.Create(tc.seed(other.ID, "foreign-reference", "food")).Error; err != nil {
				t.Fatal(err)
			}
			if used, err := repos.Category.HasReferencesWithDB(db, "food", owner.ID); err != nil || used {
				t.Fatalf("foreign-only reference counted: used=%v err=%v", used, err)
			}
			owned := tc.seed(owner.ID, "owned-reference", "food")
			if err := db.Create(owned).Error; err != nil {
				t.Fatal(err)
			}
			if tc.name == "budgets" || tc.name == "recurring" {
				if err := db.Model(owned).Update("is_active", false).Error; err != nil {
					t.Fatal(err)
				}
			}
			if used, err := repos.Category.HasReferencesWithDB(db, "food", owner.ID); err != nil || !used {
				t.Fatalf("active/inactive owned reference lost: used=%v err=%v", used, err)
			}
			if err := db.Delete(owned).Error; err != nil {
				t.Fatal(err)
			}
			if used, err := repos.Category.HasReferencesWithDB(db, "food", owner.ID); err != nil || !used {
				t.Fatalf("deleted history lost: used=%v err=%v", used, err)
			}
			if used, err := repos.Category.HasReferencesWithDB(db, "unrelated", owner.ID); err != nil || used {
				t.Fatalf("unrelated category inherited references: used=%v err=%v", used, err)
			}
		})
	}
}

func TestCategoryRetirementRespectsOwnershipAndCallerRollback(t *testing.T) {
	repos, owner, other := newBehaviorFixture(t)
	db := repos.Category.DB()
	category := &model.Category{ID: "retire", UserID: owner.ID, Name: "Historical food", Type: "expense"}
	if err := repos.Category.Create(category); err != nil {
		t.Fatal(err)
	}
	if err := repos.Category.DeleteForUserWithDB(db, category.ID, other.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("foreign retirement accepted: %v", err)
	}
	abort := errors.New("caller rejected the operation")
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := repos.Category.DeleteForUserWithDB(tx, category.ID, owner.ID); err != nil {
			return err
		}
		if _, err := NewCategoryRepository(tx).GetByID(category.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
			t.Fatalf("retirement not visible within caller transaction: %v", err)
		}
		return abort
	})
	if !errors.Is(err, abort) {
		t.Fatal(err)
	}
	if stored, err := repos.Category.GetByID(category.ID); err != nil || stored.Name != "Historical food" {
		t.Fatalf("rolled back retirement persisted: %+v %v", stored, err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := repos.Category.DeleteForUserWithDB(db.WithContext(ctx), category.ID, owner.ID); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled retirement error=%v", err)
	}
	if err := repos.Category.DeleteForUserWithDB(db, category.ID, owner.ID); err != nil {
		t.Fatal(err)
	}
	if err := repos.Category.DeleteForUserWithDB(db, category.ID, owner.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("second retirement should report missing active row: %v", err)
	}
	history, err := repos.Category.GetHistoricalByUserID(owner.ID, "expense")
	if err != nil || len(history) != 1 || history[0].Name != "Historical food" || !history[0].DeletedAt.Valid {
		t.Fatalf("retirement destroyed history: %+v %v", history, err)
	}
}

func TestCategoryReferenceStorageFailureCannotApproveRetirement(t *testing.T) {
	repos, owner, _ := newBehaviorFixture(t)
	// The first reference query succeeds; failure in a later reference table
	// must still prevent callers from treating the category as unreferenced.
	mustBehaviorExec(t, repos.Category.DB(), `DROP TABLE quick_templates`)
	used, err := repos.Category.HasReferencesWithDB(repos.Category.DB(), "food", owner.ID)
	if err == nil || !strings.Contains(err.Error(), "quick_templates") || used {
		t.Fatalf("reference storage error was treated as safe: used=%v err=%v", used, err)
	}
}
