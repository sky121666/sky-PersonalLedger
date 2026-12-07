package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"github.com/sky/personal-ledger/internal/service"
)

// Removing the DELETE revision check must fail these tests with both a wrong
// HTTP result and a changed ledger snapshot, including soft-deleted rows.
func TestTransactionDeleteRevisionRejectsStaleConfirmation(t *testing.T) {
	for _, batch := range []bool{false, true} {
		t.Run(fmt.Sprintf("batch=%v", batch), func(t *testing.T) {
			h, repos, userID := newTransactionHandlerForTest(t)
			accountID := createTransactionHandlerAccount(t, repos, userID)
			var ids []string
			revisions := map[string]string{}
			for range 2 {
				tx, err := h.service.Create(userID, service.CreateTransactionRequest{
					Type: "expense", Amount: 10, AccountID: accountID,
					TransactionDate: "2026-11-03", Tags: `["receipt"]`,
				})
				if err != nil {
					t.Fatal(err)
				}
				ids = append(ids, tx.ID)
				revisions[tx.ID] = readEditRevision(t, h, userID, tx.ID)
			}
			sort.Strings(ids)
			staleID := ids[1]
			root := t.TempDir()
			storedPath := fmt.Sprintf("%d/transactions/%s/receipt.txt", userID, staleID)
			attachment := filepath.Join(root, storedPath)
			if err := os.MkdirAll(filepath.Dir(attachment), 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(attachment, []byte("confirmed receipt"), 0600); err != nil {
				t.Fatal(err)
			}
			uploads := service.NewUploadService(&config.StorageConfig{UploadPath: root}, repos.Transaction.DB())
			h.service.WithUploadService(uploads)
			images := fmt.Sprintf(`[%q]`, storedPath)
			if _, err := h.service.Update(staleID, userID, service.CreateTransactionRequest{
				Type: "expense", Amount: 100, AccountID: accountID, TransactionDate: "2026-11-03",
				Images: images, Tags: `["receipt"]`,
			}); err != nil {
				t.Fatal(err)
			}
			before := deleteRevisionLedgerSnapshot(t, repos)
			var response *httptest.ResponseRecorder
			if batch {
				response = deleteRevisionRequest(h, userID, "", map[string]any{
					"ids": ids, "expected_revisions": revisions,
				})
			} else {
				response = deleteRevisionRequest(h, userID, staleID, map[string]any{
					"expected_revision": revisions[staleID],
				})
			}
			if response.Code != http.StatusConflict || deleteRevisionResponseCode(t, response) != 40914 {
				t.Errorf("stale delete = %d %s, want 409/40914", response.Code, response.Body.String())
			}
			if after := deleteRevisionLedgerSnapshot(t, repos); !bytes.Equal(before, after) {
				t.Error("rejected confirmation changed balances, logs, tags or transaction/attachment state")
			}
			if data, err := os.ReadFile(attachment); err != nil || string(data) != "confirmed receipt" {
				t.Errorf("rejected confirmation changed attachment: %q %v", data, err)
			}
			if response.Code != http.StatusConflict {
				return
			}
			if err := uploads.Delete(userID, storedPath); !errors.Is(err, service.ErrUploadReferenced) {
				t.Fatalf("rejected delete lost attachment reference: %v", err)
			}

			// Explicitly re-read and re-confirm the changed transaction.
			revisions[staleID] = readEditRevision(t, h, userID, staleID)
			if batch {
				response = deleteRevisionRequest(h, userID, "", map[string]any{
					"ids": ids, "expected_revisions": revisions,
				})
			} else {
				response = deleteRevisionRequest(h, userID, staleID, map[string]any{
					"expected_revision": revisions[staleID],
				})
			}
			if response.Code != http.StatusOK {
				t.Fatalf("reconfirmed delete = %d %s", response.Code, response.Body.String())
			}
			account, err := repos.Account.GetByID(accountID)
			wantBalance := 90.0
			if batch {
				wantBalance = 100
			}
			if err != nil || account.CurrentBalance.Float64() != wantBalance {
				t.Errorf("reconfirmed balance = %+v %v, want %v", account, err, wantBalance)
			}
		})
	}
}

func TestTransactionDeleteRevisionRequiresEveryConfirmedVersion(t *testing.T) {
	for _, batch := range []bool{false, true} {
		for _, missing := range []any{nil, "", "   "} {
			t.Run(fmt.Sprintf("batch=%v/revision=%v", batch, missing), func(t *testing.T) {
				h, repos, userID := newTransactionHandlerForTest(t)
				accountID := createTransactionHandlerAccount(t, repos, userID)
				tx, err := h.service.Create(userID, service.CreateTransactionRequest{
					Type: "expense", Amount: 10, AccountID: accountID, TransactionDate: "2026-11-03",
				})
				if err != nil {
					t.Fatal(err)
				}
				payload := map[string]any{}
				id := tx.ID
				if batch {
					id = ""
					payload["ids"] = []string{tx.ID}
					if missing != nil {
						payload["expected_revisions"] = map[string]any{tx.ID: missing}
					}
				} else if missing != nil {
					payload["expected_revision"] = missing
				}
				before := deleteRevisionLedgerSnapshot(t, repos)
				response := deleteRevisionRequest(h, userID, id, payload)
				if response.Code != http.StatusPreconditionRequired || deleteRevisionResponseCode(t, response) != 42801 {
					t.Errorf("unversioned delete = %d %s, want 428/42801", response.Code, response.Body.String())
				}
				if !strings.Contains(response.Body.String(), "重新") || !strings.Contains(response.Body.String(), "升级") {
					t.Errorf("legacy client lacks recovery guidance: %s", response.Body.String())
				}
				if !bytes.Equal(before, deleteRevisionLedgerSnapshot(t, repos)) {
					t.Error("missing revision changed ledger state")
				}
			})
		}
	}
}

func TestTransactionDeleteRevisionRejectsPartialOrInvalidBatch(t *testing.T) {
	for _, scenario := range []string{"partial", "duplicate", "extra", "missing-row", "foreign-owner", "null", "wrong-type", "no-body"} {
		t.Run(scenario, func(t *testing.T) {
			h, repos, userID := newTransactionHandlerForTest(t)
			accountID := createTransactionHandlerAccount(t, repos, userID)
			ids := []string{}
			revisions := map[string]string{}
			for range 2 {
				tx, err := h.service.Create(userID, service.CreateTransactionRequest{
					Type: "expense", Amount: 10, AccountID: accountID, TransactionDate: "2026-11-03",
				})
				if err != nil {
					t.Fatal(err)
				}
				ids = append(ids, tx.ID)
				revisions[tx.ID] = readEditRevision(t, h, userID, tx.ID)
			}
			wantStatus := http.StatusBadRequest
			id := ""
			var payload any
			switch scenario {
			case "partial":
				delete(revisions, ids[1])
				wantStatus = http.StatusPreconditionRequired
			case "duplicate":
				ids = []string{ids[0], ids[0]}
			case "extra":
				revisions["not-selected"] = "unrelated"
			case "missing-row":
				ids = append(ids, "missing")
				revisions["missing"] = "missing-revision"
				wantStatus = http.StatusNotFound
			case "foreign-owner":
				userID++
				wantStatus = http.StatusNotFound
			case "null":
				id, payload = ids[0], map[string]any{"expected_revision": nil}
				wantStatus = http.StatusPreconditionRequired
			case "wrong-type":
				id, payload = ids[0], map[string]any{"expected_revision": 10}
			case "no-body":
				id = ids[0]
				wantStatus = http.StatusPreconditionRequired
			}
			if id == "" {
				payload = map[string]any{"ids": ids, "expected_revisions": revisions}
			}
			before := deleteRevisionLedgerSnapshot(t, repos)
			response := deleteRevisionRequest(h, userID, id, payload)
			if response.Code != wantStatus {
				t.Errorf("invalid confirmation = %d %s, want %d", response.Code, response.Body.String(), wantStatus)
			}
			if !bytes.Equal(before, deleteRevisionLedgerSnapshot(t, repos)) {
				t.Error("invalid batch changed ledger state")
			}
		})
	}
}

func TestTransactionDeleteRevisionAttachmentChangeCompetesWithDelete(t *testing.T) {
	h, repos, userID := newTransactionHandlerForTest(t)
	accountID := createTransactionHandlerAccount(t, repos, userID)
	tx, err := h.service.Create(userID, service.CreateTransactionRequest{
		Type: "expense", Amount: 10, AccountID: accountID, TransactionDate: "2026-11-03",
	})
	if err != nil {
		t.Fatal(err)
	}
	revision := readEditRevision(t, h, userID, tx.ID)
	deleted := make(chan *httptest.ResponseRecorder, 1)
	patched := make(chan *httptest.ResponseRecorder, 1)
	start := make(chan struct{})
	go func() {
		<-start
		deleted <- deleteRevisionRequest(h, userID, tx.ID, map[string]any{"expected_revision": revision})
	}()
	go func() {
		<-start
		patched <- attachmentPatch(h, userID, tx.ID, map[string]any{"images": "[]", "expected_revision": revision})
	}()
	close(start)
	deletion, patch := <-deleted, <-patched
	switch {
	case patch.Code == http.StatusOK:
		if deletion.Code != http.StatusConflict || deleteRevisionResponseCode(t, deletion) != 40914 {
			t.Fatalf("attachment won but deletion ignored its revision: %d %s", deletion.Code, deletion.Body.String())
		}
		current, err := h.service.GetByID(tx.ID, userID)
		if err != nil || current.Images != "[]" {
			t.Fatalf("delete discarded updated attachment metadata: %+v %v", current, err)
		}
	case deletion.Code == http.StatusOK:
		if patch.Code != http.StatusNotFound {
			t.Fatalf("deletion won but attachment write = %d %s", patch.Code, patch.Body.String())
		}
	default:
		t.Fatalf("neither conditional write succeeded: delete=%d patch=%d", deletion.Code, patch.Code)
	}
}

func deleteRevisionRequest(h *TransactionHandler, userID uint, id string, payload any) *httptest.ResponseRecorder {
	body, err := json.Marshal(payload)
	if err != nil {
		panic(err)
	}
	if payload == nil {
		body = nil
	}
	router := gin.New()
	method, path := http.MethodPost, "/transactions/batch-delete"
	if id == "" {
		router.POST(path, func(c *gin.Context) {
			c.Set("userID", userID)
			h.BatchDelete(c)
		})
	} else {
		method, path = http.MethodDelete, "/transactions/"+id
		router.DELETE("/transactions/:id", func(c *gin.Context) {
			c.Set("userID", userID)
			h.Delete(c)
		})
	}
	request := httptest.NewRequest(method, path, bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	result := httptest.NewRecorder()
	router.ServeHTTP(result, request)
	return result
}

func deleteRevisionResponseCode(t *testing.T, response *httptest.ResponseRecorder) int {
	t.Helper()
	var body struct {
		Code int `json:"code"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	return body.Code
}

func deleteRevisionLedgerSnapshot(t *testing.T, repos *repository.Repositories) []byte {
	t.Helper()
	var state struct {
		Transactions []model.Transaction
		Accounts     []model.Account
		Logs         []model.AccountLog
		Tags         []model.Tag
		Deleted      map[string]bool
	}
	for _, destination := range []any{&state.Transactions, &state.Accounts, &state.Logs, &state.Tags} {
		if err := repos.Transaction.DB().Unscoped().Order("id").Find(destination).Error; err != nil {
			t.Fatal(err)
		}
	}
	state.Deleted = make(map[string]bool, len(state.Transactions))
	for _, transaction := range state.Transactions {
		state.Deleted[transaction.ID] = transaction.DeletedAt.Valid
	}
	data, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	return data
}
