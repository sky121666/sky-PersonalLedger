package service

import (
	"errors"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func TestRetiredCategoryRejectsNewTransactionsAndTemplateUse(t *testing.T) {
	templates, repos, userID := newTemplateTestService(t)
	template, accountID := createTemplateFixture(t, templates, repos, userID, 10000)
	categories := NewCategoryService(repos.Category)
	result, err := categories.DeleteWithResult(*template.CategoryID, userID)
	if err != nil || result.Action != "disabled" {
		t.Fatalf("retire template category: %+v, %v", result, err)
	}
	if _, err := templates.txService.Create(userID, CreateTransactionRequest{
		Type: "expense", Amount: 2500, AccountID: accountID,
		CategoryID: template.CategoryID, TransactionDate: "2026-01-02",
	}); !errors.Is(err, ErrCategoryNotFound) {
		t.Fatalf("new transaction accepted retired category: %v", err)
	}
	if _, err := templates.Apply(template.ID, userID, ApplyTemplateRequest{TransactionDate: "2026-01-02"}); !errors.Is(err, ErrCategoryNotFound) {
		t.Fatalf("template created new transaction with retired category: %v", err)
	}
	if _, err := templates.Create(userID, CreateTemplateRequest{
		Name: "new", Type: "expense", Amount: 2500, AccountID: accountID, CategoryID: template.CategoryID,
	}); !errors.Is(err, ErrCategoryNotFound) {
		t.Fatalf("new template accepted retired category: %v", err)
	}
	rows, count, err := repos.Transaction.List(repository.TransactionFilter{UserID: userID, Page: 1, PageSize: 20})
	if err != nil || count != 0 || len(rows) != 0 {
		t.Fatalf("rejected writes created transactions: %+v, %d, %v", rows, count, err)
	}
	account, err := repos.Account.GetByID(accountID)
	if err != nil || account.CurrentBalance != 10000 {
		t.Fatalf("rejected writes changed balance: %+v, %v", account, err)
	}
	saved, err := repos.Template.GetByID(template.ID)
	if err != nil || saved.UsedCount != 0 || saved.CategoryID == nil || *saved.CategoryID != *template.CategoryID {
		t.Fatalf("retirement changed existing template: %+v, %v", saved, err)
	}
}

func TestCategoryRetirementReferenceReadFailureKeepsCategoryActive(t *testing.T) {
	_, repos, userID := newTemplateTestService(t)
	categoryID := createTemplateCategory(t, repos, userID, "expense")
	db := repos.Category.DB()
	wantErr := errors.New("reference query unavailable")
	const callback = "test:category-reference-query-error"
	if err := db.Callback().Query().Before("gorm:query").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "budgets" {
			tx.AddError(wantErr)
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Query().Remove(callback) })
	result, err := NewCategoryService(repos.Category).DeleteWithResult(categoryID, userID)
	if !errors.Is(err, wantErr) || result != nil {
		t.Fatalf("reference error treated as no references: result=%+v, err=%v", result, err)
	}
	var active model.Category
	if err := db.First(&active, "id = ?", categoryID).Error; err != nil {
		t.Fatalf("failed retirement hid the category: %v", err)
	}
}
