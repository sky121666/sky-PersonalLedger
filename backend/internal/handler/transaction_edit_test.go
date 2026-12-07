package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/service"
)

func editRequestBody(t *testing.T, accountID, revision string, amount int) string {
	t.Helper()
	data, err := json.Marshal(map[string]any{"type": "expense", "amount": amount, "account_id": accountID, "transaction_date": "2026-10-31", "expected_revision": revision, "remark": "draft"})
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func readEditRevision(t *testing.T, handler *TransactionHandler, userID uint, id string) string {
	t.Helper()
	response := performTransactionGetRequest(handler, userID, id)
	var body struct {
		Data struct {
			ID       string `json:"id"`
			Revision string `json:"edit_version"`
		} `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusOK || body.Data.ID != id || body.Data.Revision == "" {
		t.Fatalf("detail must expose a flat transaction and edit_version: %d %s", response.Code, response.Body.String())
	}
	return body.Data.Revision
}

func TestTransactionEditHTTPRequiresRevision(t *testing.T) {
	for _, revision := range []string{"", "   ", "omitted", "null"} {
		t.Run(revision, func(t *testing.T) {
			handler, repos, userID := newTransactionHandlerForTest(t)
			accountID := createTransactionHandlerAccount(t, repos, userID)
			tx, err := handler.service.Create(userID, service.CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: accountID, TransactionDate: "2026-10-31"})
			if err != nil {
				t.Fatal(err)
			}
			body := editRequestBody(t, accountID, revision, 80)
			if revision == "omitted" || revision == "null" {
				var payload map[string]any
				if err := json.Unmarshal([]byte(body), &payload); err != nil {
					t.Fatal(err)
				}
				delete(payload, "expected_revision")
				if revision == "null" {
					payload["expected_revision"] = nil
				}
				encoded, err := json.Marshal(payload)
				if err != nil {
					t.Fatal(err)
				}
				body = string(encoded)
			}
			response := performTransactionUpdateRequest(handler, userID, tx.ID, body)
			if response.Code != http.StatusPreconditionRequired {
				t.Fatalf("missing revision = %d %s, want 428", response.Code, response.Body.String())
			}
			current, err := handler.service.GetByID(tx.ID, userID)
			if err != nil {
				t.Fatal(err)
			}
			account, err := repos.Account.GetByID(accountID)
			if err != nil {
				t.Fatal(err)
			}
			if current.Amount != 10 || account.CurrentBalance != 90 {
				t.Fatalf("missing revision changed financial data: tx=%v balance=%v", current.Amount, account.CurrentBalance)
			}
		})
	}
}

func TestTransactionEditHTTPStaleDraft(t *testing.T) {
	for _, change := range []string{"amount", "attachments", "tags", "deleted"} {
		t.Run(change, func(t *testing.T) {
			handler, repos, userID := newTransactionHandlerForTest(t)
			accountID := createTransactionHandlerAccount(t, repos, userID)
			req := service.CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: accountID, TransactionDate: "2026-10-31"}
			tx, err := handler.service.Create(userID, req)
			if err != nil {
				t.Fatal(err)
			}
			revision := readEditRevision(t, handler, userID, tx.ID)
			if again := readEditRevision(t, handler, userID, tx.ID); again != revision {
				t.Fatal("unchanged reads changed revision")
			}
			wantStatus, wantBalance := http.StatusConflict, 90
			switch change {
			case "amount":
				response := performTransactionUpdateRequest(handler, userID, tx.ID, editRequestBody(t, accountID, revision, 30))
				if response.Code != http.StatusOK {
					t.Fatalf("fresh edit: %d %s", response.Code, response.Body.String())
				}
				wantBalance = 70
			case "attachments":
				images := fmt.Sprintf(`["%d/transactions/%s/new.png"]`, userID, tx.ID)
				_, err = handler.service.UpdateAttachments(tx.ID, userID, service.UpdateTransactionAttachmentsRequest{ExpectedRevision: revision, Images: &images})
			case "tags":
				// Tag renaming may update just the stored field without updated_at.
				err = repos.Transaction.DB().Model(&model.Transaction{}).Where("id = ?", tx.ID).UpdateColumn("tags", `["renamed"]`).Error
			case "deleted":
				err = handler.service.Delete(tx.ID, userID)
				wantStatus, wantBalance = http.StatusNotFound, 100
			}
			if err != nil {
				t.Fatal(err)
			}
			var before int64
			if err := repos.Transaction.DB().Model(&model.AccountLog{}).Count(&before).Error; err != nil {
				t.Fatal(err)
			}
			response := performTransactionUpdateRequest(handler, userID, tx.ID, editRequestBody(t, accountID, revision, 10))
			if response.Code != wantStatus {
				t.Fatalf("stale %s: %d %s, want %d", change, response.Code, response.Body.String(), wantStatus)
			}
			account, err := repos.Account.GetByID(accountID)
			if err != nil {
				t.Fatal(err)
			}
			if int(account.CurrentBalance) != wantBalance {
				t.Fatalf("balance = %v, want %d", account.CurrentBalance, wantBalance)
			}
			var after int64
			if err := repos.Transaction.DB().Model(&model.AccountLog{}).Count(&after).Error; err != nil {
				t.Fatal(err)
			}
			if before != after {
				t.Fatal("conflict wrote balance logs")
			}
			if change != "deleted" {
				current, err := handler.service.GetByID(tx.ID, userID)
				if err != nil {
					t.Fatal(err)
				}
				if change == "attachments" && current.Images == "" {
					t.Fatal("conflict removed attachments")
				}
				if change == "tags" && current.Tags != `["renamed"]` {
					t.Fatal("conflict removed renamed tag")
				}
			}
		})
	}
}

func TestTransactionEditHTTPConcurrentWriters(t *testing.T) {
	handler, repos, userID := newTransactionHandlerForTest(t)
	accountID := createTransactionHandlerAccount(t, repos, userID)
	tx, err := handler.service.Create(userID, service.CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: accountID, TransactionDate: "2026-10-31"})
	if err != nil {
		t.Fatal(err)
	}
	revision := readEditRevision(t, handler, userID, tx.ID)
	bodies := []string{editRequestBody(t, accountID, revision, 20), editRequestBody(t, accountID, revision, 30)}
	start := make(chan struct{})
	statuses := make(chan int, 2)
	var wg sync.WaitGroup
	for _, body := range bodies {
		wg.Add(1)
		go func(body string) {
			defer wg.Done()
			<-start
			statuses <- performTransactionUpdateRequest(handler, userID, tx.ID, body).Code
		}(body)
	}
	close(start)
	wg.Wait()
	close(statuses)
	counts := map[int]int{}
	for status := range statuses {
		counts[status]++
	}
	if counts[http.StatusOK] != 1 || counts[http.StatusConflict] != 1 {
		t.Fatalf("both writers must not commit: %v", counts)
	}
	current, err := handler.service.GetByID(tx.ID, userID)
	if err != nil {
		t.Fatal(err)
	}
	account, err := repos.Account.GetByID(accountID)
	if err != nil {
		t.Fatal(err)
	}
	if account.CurrentBalance != 100-current.Amount {
		t.Fatalf("balance %v inconsistent with amount %v", account.CurrentBalance, current.Amount)
	}
}
