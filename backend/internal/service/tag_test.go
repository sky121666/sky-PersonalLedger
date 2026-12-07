package service

import (
	"errors"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
)

func TestTagRenameRewritesOwnedTransactionsAndReconcilesUsageCount(t *testing.T) {
	transactionService, repos, userID := newTransactionTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	tagService := NewTagService(repos.Tag)
	tag, err := tagService.Create(userID, CreateTagRequest{Name: "旧标签", Color: "#111111"})
	if err != nil {
		t.Fatalf("create tag: %v", err)
	}

	created := make([]*model.Transaction, 0, 2)
	for index := 0; index < 2; index++ {
		transaction, err := transactionService.Create(userID, CreateTransactionRequest{
			Type:            "expense",
			Amount:          5,
			AccountID:       accountID,
			TransactionDate: time.Date(2026, time.July, 20+index, 12, 0, 0, 0, time.Local).Format(time.RFC3339),
			Tags:            `["旧标签"]`,
		})
		if err != nil {
			t.Fatalf("create tagged transaction %d: %v", index, err)
		}
		created = append(created, transaction)
	}

	// Simulate a transaction restored by an older version whose tag counter was
	// not maintained, so rename also proves that it reconciles stale history.
	historical := &model.Transaction{
		ID:              "historical-tagged-transaction",
		UserID:          userID,
		AccountID:       accountID,
		Type:            "expense",
		Amount:          1,
		TransactionDate: time.Date(2026, time.July, 22, 12, 0, 0, 0, time.Local),
		Tags:            `["旧标签"]`,
		Source:          "manual",
	}
	if err := repos.Transaction.Create(historical); err != nil {
		t.Fatalf("create historical transaction: %v", err)
	}

	other := &model.User{Username: "other-tag-rename-user", PasswordHash: "hash"}
	if err := repos.User.Create(other); err != nil {
		t.Fatalf("create other user: %v", err)
	}
	otherAccountID := createAccountForTest(t, repos, other.ID, 100)
	otherTransaction := &model.Transaction{
		ID:              "other-user-tagged-transaction",
		UserID:          other.ID,
		AccountID:       otherAccountID,
		Type:            "expense",
		Amount:          1,
		TransactionDate: time.Date(2026, time.July, 22, 12, 0, 0, 0, time.Local),
		Tags:            `["旧标签"]`,
		Source:          "manual",
	}
	if err := repos.Transaction.Create(otherTransaction); err != nil {
		t.Fatalf("create other user transaction: %v", err)
	}

	updated, err := tagService.Update(tag.ID, userID, CreateTagRequest{
		Name:  "新标签",
		Color: "#222222",
		Icon:  "tag",
	})
	if err != nil {
		t.Fatalf("rename tag: %v", err)
	}
	if updated.Name != "新标签" || updated.UsedCount != 3 {
		t.Fatalf("updated tag = %#v, want renamed with reconciled count 3", updated)
	}

	for _, transactionID := range []string{created[0].ID, created[1].ID, historical.ID} {
		transaction, err := repos.Transaction.GetByIDForUser(transactionID, userID)
		if err != nil {
			t.Fatalf("get rewritten transaction %s: %v", transactionID, err)
		}
		if names := transactionTagNames(transaction.Tags); len(names) != 1 || names[0] != "新标签" {
			t.Fatalf("transaction %s tags = %#v, want new tag", transactionID, names)
		}
	}
	otherReloaded, err := repos.Transaction.GetByIDForUser(otherTransaction.ID, other.ID)
	if err != nil {
		t.Fatalf("get other user transaction: %v", err)
	}
	if names := transactionTagNames(otherReloaded.Tags); len(names) != 1 || names[0] != "旧标签" {
		t.Fatalf("other user tags = %#v, want unchanged old tag", names)
	}

	if err := transactionService.Delete(created[0].ID, userID); err != nil {
		t.Fatalf("delete renamed tagged transaction: %v", err)
	}
	reloaded, err := repos.Tag.GetByID(tag.ID)
	if err != nil {
		t.Fatalf("get tag after transaction delete: %v", err)
	}
	if reloaded.UsedCount != 2 {
		t.Fatalf("used_count after delete = %d, want 2", reloaded.UsedCount)
	}
}

func TestTagRenameCannotReviveAttachmentRevision(t *testing.T) {
	svc, repos, userID := newTransactionTestService(t)
	account := createAccountForTest(t, repos, userID, 100)
	clock := time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC)
	repos.Transaction.DB().Config.NowFunc = func() time.Time { return clock }
	tags := NewTagService(repos.Tag)
	tag, err := tags.Create(userID, CreateTagRequest{Name: "原标签"})
	if err != nil {
		t.Fatal(err)
	}
	tx, err := svc.Create(userID, CreateTransactionRequest{
		Type: "expense", Amount: 10, AccountID: account,
		TransactionDate: "2026-11-01", Tags: `["原标签"]`,
	})
	if err != nil {
		t.Fatal(err)
	}
	original := TransactionEditVersion(tx)
	for _, name := range []string{"新标签", "原标签"} {
		if _, err := tags.Update(tag.ID, userID, CreateTagRequest{Name: name}); err != nil {
			t.Fatal(err)
		}
	}
	current, err := svc.GetByID(tx.ID, userID)
	if err != nil {
		t.Fatal(err)
	}
	empty := "[]"
	_, err = svc.UpdateAttachments(tx.ID, userID, UpdateTransactionAttachmentsRequest{Images: &empty, ExpectedRevision: original})
	if !errors.Is(err, ErrTransactionEditConflict) {
		t.Fatalf("tag rename resurrected an attachment revision: %v", err)
	}
	if current.Tags != tx.Tags || current.Amount != tx.Amount || current.Images != tx.Images || !current.UpdatedAt.After(tx.UpdatedAt) {
		t.Fatal("rename did not preserve content with a new revision")
	}
}
