package repository

import (
	"testing"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
)

func TestBudgetHistoricalCategoryPreloadIsUserScoped(t *testing.T) {
	repos, owner, other := newRepositoryTestFixture(t)
	foreign := &model.Category{ID: uuid.NewString(), UserID: other.ID, Type: "expense", Name: "另一用户的私有分类"}
	if err := repos.Category.Create(foreign); err != nil {
		t.Fatal(err)
	}
	if err := repos.Category.Delete(foreign.ID); err != nil {
		t.Fatal(err)
	}
	// A legacy invalid reference must not expose another user's retired name.
	budget := &model.Budget{ID: uuid.NewString(), UserID: owner.ID, CategoryID: &foreign.ID, Amount: 50000}
	deleted := &model.Budget{ID: uuid.NewString(), UserID: owner.ID, Amount: 30000}
	otherBudget := &model.Budget{ID: uuid.NewString(), UserID: other.ID, CategoryID: &foreign.ID, Amount: 40000}
	for _, row := range []*model.Budget{budget, deleted, otherBudget} {
		if err := repos.Budget.Create(row); err != nil {
			t.Fatal(err)
		}
	}
	if err := repos.Budget.Delete(deleted.ID); err != nil {
		t.Fatal(err)
	}
	rows, err := repos.Budget.GetByUserID(owner.ID)
	if err != nil || len(rows) != 1 || rows[0].ID != budget.ID {
		t.Fatalf("budget scope changed: %+v, %v", rows, err)
	}
	if rows[0].Category != nil || rows[0].CategoryID == nil || *rows[0].CategoryID != foreign.ID {
		t.Fatalf("preload leaked or rewrote foreign category: %+v", rows[0])
	}
	otherRows, err := repos.Budget.GetByUserID(other.ID)
	if err != nil || len(otherRows) != 1 || otherRows[0].Category == nil || otherRows[0].Category.Name != foreign.Name {
		t.Fatalf("owner lost historical category: %+v, %v", otherRows, err)
	}
}
