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
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/service"
)

func attachmentPatch(h *TransactionHandler, userID uint, id string, body map[string]any) *httptest.ResponseRecorder {
	router := gin.New()
	router.PATCH("/transactions/:id/attachments", func(c *gin.Context) {
		c.Set("userID", userID)
		h.UpdateAttachments(c)
	})
	encoded, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPatch, "/transactions/"+id+"/attachments", bytes.NewReader(encoded))
	req.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, req)
	return recorder
}

func attachmentRevision(t *testing.T, response *httptest.ResponseRecorder, status int) string {
	t.Helper()
	var body struct {
		Data struct {
			EditVersion string `json:"edit_version"`
		} `json:"data"`
	}
	if response.Code != status || json.Unmarshal(response.Body.Bytes(), &body) != nil || body.Data.EditVersion == "" {
		t.Fatalf("need successful versioned response: %d %s", response.Code, response.Body.String())
	}
	return body.Data.EditVersion
}

func TestAttachmentPATCHRequiresRevisionAndCreationReturnsIt(t *testing.T) {
	h, repos, userID := newTransactionHandlerForTest(t)
	account := createTransactionHandlerAccount(t, repos, userID)
	created := performTransactionCreateRequest(h, userID, fmt.Sprintf(`{"type":"expense","amount":10,"account_id":%q,"transaction_date":"2026-11-01","idempotency_key":"attachment-fixture"}`, account))
	attachmentRevision(t, created, http.StatusCreated)
	var body struct {
		Data model.Transaction `json:"data"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	for _, revision := range []any{nil, "", "   "} {
		response := attachmentPatch(h, userID, body.Data.ID, map[string]any{"images": "[]", "expected_revision": revision})
		if response.Code != http.StatusPreconditionRequired {
			t.Fatalf("missing revision must not write: %d %s", response.Code, response.Body.String())
		}
	}
	response := attachmentPatch(h, userID, body.Data.ID, map[string]any{"images": "[]"})
	if response.Code != http.StatusPreconditionRequired {
		t.Fatalf("legacy PATCH must not write: %d", response.Code)
	}
}

func TestAttachmentPATCHCannotOverwriteNewerPUTOrDeleteFiles(t *testing.T) {
	h, repos, userID := newTransactionHandlerForTest(t)
	account := createTransactionHandlerAccount(t, repos, userID)
	tx, err := h.service.Create(userID, service.CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: account, TransactionDate: "2026-11-01"})
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	uploads := service.NewUploadService(&config.StorageConfig{UploadPath: root}, repos.Transaction.DB())
	h.service.WithUploadService(uploads)
	paths := make([]string, 2)
	for i, name := range []string{"web.png", "native.png"} {
		paths[i] = fmt.Sprintf("%d/transactions/%s/%s", userID, tx.ID, name)
		file := filepath.Join(root, paths[i])
		if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(name), 0600); err != nil {
			t.Fatal(err)
		}
	}
	before := readEditRevision(t, h, userID, tx.ID)
	wantImages := fmt.Sprintf(`[%q]`, paths[0])
	put, _ := json.Marshal(map[string]any{"type": "expense", "amount": 25, "account_id": account, "transaction_date": "2026-11-01", "images": wantImages, "expected_revision": before})
	latest := attachmentRevision(t, performTransactionUpdateRequest(h, userID, tx.ID, string(put)), http.StatusOK)
	var beforeLogs int64
	if err := repos.Transaction.DB().Model(&model.AccountLog{}).Count(&beforeLogs).Error; err != nil {
		t.Fatal(err)
	}
	for _, desired := range []string{fmt.Sprintf(`[%q]`, paths[1]), "[]", wantImages} {
		response := attachmentPatch(h, userID, tx.ID, map[string]any{"images": desired, "expected_revision": before})
		if response.Code != http.StatusConflict {
			t.Fatalf("stale PATCH = %d %s", response.Code, response.Body.String())
		}
	}
	stored, err := h.service.GetByID(tx.ID, userID)
	if err != nil {
		t.Fatal(err)
	}
	if stored.Images != wantImages || stored.Amount != 25 || service.TransactionEditVersion(stored) != latest {
		t.Fatal("stale patch modified the newer transaction")
	}
	a, err := repos.Account.GetByID(account)
	if err != nil || a.CurrentBalance != 75 {
		t.Fatalf("balance changed: %v %v", a, err)
	}
	var afterLogs int64
	if err := repos.Transaction.DB().Model(&model.AccountLog{}).Count(&afterLogs).Error; err != nil {
		t.Fatal(err)
	}
	if afterLogs != beforeLogs {
		t.Fatal("metadata conflict wrote financial logs")
	}
	for _, path := range paths {
		if _, err := os.Stat(filepath.Join(root, path)); err != nil {
			t.Fatal("conflict lost an attachment", err)
		}
	}
	if err := uploads.Delete(userID, paths[0]); !errors.Is(err, service.ErrUploadReferenced) {
		t.Fatalf("new referenced file must resist cleanup: %v", err)
	}
}

func TestAttachmentPATCHLostResponseRetryAndOldPUTRemainSafe(t *testing.T) {
	h, repos, userID := newTransactionHandlerForTest(t)
	account := createTransactionHandlerAccount(t, repos, userID)
	tx, err := h.service.Create(userID, service.CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: account, TransactionDate: "2026-11-01"})
	if err != nil {
		t.Fatal(err)
	}
	before := readEditRevision(t, h, userID, tx.ID)
	images := fmt.Sprintf(`["%d/transactions/%s/receipt.png"]`, userID, tx.ID)
	payload := map[string]any{"images": images, "expected_revision": before}
	version := attachmentRevision(t, attachmentPatch(h, userID, tx.ID, payload), http.StatusOK)
	if version == before {
		t.Fatal("changed attachments did not advance revision")
	}
	// Simulate loss of the first successful response, then replay exact bytes.
	if response := attachmentPatch(h, userID, tx.ID, payload); response.Code != http.StatusConflict {
		t.Fatalf("retry must not write with stale version: %d", response.Code)
	}
	if response := performTransactionUpdateRequest(h, userID, tx.ID, editRequestBody(t, account, before, 20)); response.Code != http.StatusConflict {
		t.Fatalf("old PUT discarded attachments: %d", response.Code)
	}
	current, err := h.service.GetByID(tx.ID, userID)
	if err != nil {
		t.Fatal(err)
	}
	if current.Images != images || current.Amount != 10 || service.TransactionEditVersion(current) != version {
		t.Fatal("read-only retry reconciliation did not preserve committed attachments")
	}
	response := attachmentPatch(h, userID+1, tx.ID, map[string]any{"images": "[]", "expected_revision": version})
	if response.Code != http.StatusNotFound {
		t.Fatalf("cross-user PATCH = %d", response.Code)
	}
	if err := h.service.Delete(tx.ID, userID); err != nil {
		t.Fatal(err)
	}
	if response := attachmentPatch(h, userID, tx.ID, payload); response.Code != http.StatusNotFound {
		t.Fatalf("deleted transaction revived: %d", response.Code)
	}
}

func TestAttachmentPATCHConcurrentWriters(t *testing.T) {
	for _, mixed := range []bool{false, true} {
		t.Run(fmt.Sprint(mixed), func(t *testing.T) {
			h, repos, userID := newTransactionHandlerForTest(t)
			account := createTransactionHandlerAccount(t, repos, userID)
			tx, err := h.service.Create(userID, service.CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: account, TransactionDate: "2026-11-01"})
			if err != nil {
				t.Fatal(err)
			}
			version := readEditRevision(t, h, userID, tx.ID)
			gate := make(chan struct{})
			statuses := make(chan int, 2)
			var workers sync.WaitGroup
			for i := 0; i < 2; i++ {
				workers.Add(1)
				go func(i int) {
					defer workers.Done()
					<-gate
					images := fmt.Sprintf(`["%d/transactions/%s/%d.png"]`, userID, tx.ID, i)
					if mixed && i == 1 {
						put, _ := json.Marshal(map[string]any{"type": "expense", "amount": 20, "account_id": account, "transaction_date": "2026-11-01", "images": images, "expected_revision": version})
						statuses <- performTransactionUpdateRequest(h, userID, tx.ID, string(put)).Code
					} else {
						statuses <- attachmentPatch(h, userID, tx.ID, map[string]any{"images": images, "expected_revision": version}).Code
					}
				}(i)
			}
			close(gate)
			workers.Wait()
			close(statuses)
			counts := map[int]int{}
			for status := range statuses {
				counts[status]++
			}
			if counts[200] != 1 || counts[409] != 1 {
				t.Fatalf("both old-version writers committed: %v", counts)
			}
			current, err := h.service.GetByID(tx.ID, userID)
			if err != nil {
				t.Fatal(err)
			}
			a, err := repos.Account.GetByID(account)
			if err != nil {
				t.Fatal(err)
			}
			if a.CurrentBalance != 100-current.Amount {
				t.Fatal("concurrent metadata update changed balance")
			}
		})
	}
}

func TestAttachmentPATCHDoesNotReviveOldRevisionWhenImagesReturnToEarlierState(t *testing.T) {
	h, repos, userID := newTransactionHandlerForTest(t)
	account := createTransactionHandlerAccount(t, repos, userID)
	tx, err := h.service.Create(userID, service.CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: account, TransactionDate: "2026-11-01"})
	if err != nil {
		t.Fatal(err)
	}
	version := readEditRevision(t, h, userID, tx.ID)
	// Include a clock rollback: metadata revisions must still move forward.
	repos.Transaction.DB().Config.NowFunc = func() time.Time { return tx.UpdatedAt.Add(-time.Hour) }
	previousTime := tx.UpdatedAt
	var earlier string
	for i, name := range []string{"a.png", "b.png", "a.png"} {
		images := fmt.Sprintf(`["%d/transactions/%s/%s"]`, userID, tx.ID, name)
		version = attachmentRevision(t, attachmentPatch(h, userID, tx.ID, map[string]any{"images": images, "expected_revision": version}), http.StatusOK)
		current, err := h.service.GetByID(tx.ID, userID)
		if err != nil || !current.UpdatedAt.After(previousTime) {
			t.Fatalf("attachment revision time did not advance: %v", err)
		}
		previousTime = current.UpdatedAt
		if i == 0 {
			earlier = version
		}
	}
	if version == earlier {
		t.Fatal("returning to the same images resurrected an obsolete edit revision")
	}
	if response := attachmentPatch(h, userID, tx.ID, map[string]any{"images": "[]", "expected_revision": earlier}); response.Code != http.StatusConflict {
		t.Fatalf("obsolete clear removed reselected images: %d", response.Code)
	}
}

// Mixed writer regressions: conditional edits must not resurrect older revisions.
func TestAttachmentPATCHMixedPUTDoesNotReviveRevision(t *testing.T) {
	h, repos, userID := newTransactionHandlerForTest(t)
	account := createTransactionHandlerAccount(t, repos, userID)
	clock := time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC)
	repos.Transaction.DB().Config.NowFunc = func() time.Time { return clock }
	tx, err := h.service.Create(userID, service.CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: account, TransactionDate: "2026-11-01"})
	if err != nil {
		t.Fatal(err)
	}
	put := func(rev, images string) string {
		body, _ := json.Marshal(map[string]any{"type": "expense", "amount": 10, "account_id": account, "transaction_date": "2026-11-01", "images": images, "expected_revision": rev})
		return attachmentRevision(t, performTransactionUpdateRequest(h, userID, tx.ID, string(body)), http.StatusOK)
	}
	a := fmt.Sprintf(`["%d/transactions/%s/a.png"]`, userID, tx.ID)
	b := fmt.Sprintf(`["%d/transactions/%s/b.png"]`, userID, tx.ID)
	original := put(service.TransactionEditVersion(tx), a)
	patched := attachmentRevision(t, attachmentPatch(h, userID, tx.ID, map[string]any{"images": b, "expected_revision": original}), http.StatusOK)
	returned := put(patched, a)
	staleClear := attachmentPatch(h, userID, tx.ID, map[string]any{"images": "[]", "expected_revision": original})
	t.Logf("rev_A=%s rev_B=%s rev_A2=%s stale_clear_status=%d", original, patched, returned, staleClear.Code)
	if returned == original || staleClear.Code != http.StatusConflict {
		t.Fatal("mixed PUT/PATCH revived the old revision and accepted obsolete attachment clear")
	}
}

func TestAttachmentPATCHMixedPUTKeepsRevisionMonotonic(t *testing.T) {
	h, repos, userID := newTransactionHandlerForTest(t)
	account := createTransactionHandlerAccount(t, repos, userID)
	clock := time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC)
	repos.Transaction.DB().Config.NowFunc = func() time.Time { return clock }
	tx, err := h.service.Create(userID, service.CreateTransactionRequest{Type: "expense", Amount: 10, AccountID: account, TransactionDate: "2026-11-01"})
	if err != nil {
		t.Fatal(err)
	}
	a := fmt.Sprintf(`["%d/transactions/%s/a.png"]`, userID, tx.ID)
	b := fmt.Sprintf(`["%d/transactions/%s/b.png"]`, userID, tx.ID)
	patch := func(rev, images string) string {
		return attachmentRevision(t, attachmentPatch(h, userID, tx.ID, map[string]any{"images": images, "expected_revision": rev}), http.StatusOK)
	}
	original := patch(service.TransactionEditVersion(tx), a)
	patched := patch(original, b)
	clock = clock.Add(time.Millisecond)
	body, _ := json.Marshal(map[string]any{"type": "expense", "amount": 10, "account_id": account, "transaction_date": "2026-11-01", "images": a, "expected_revision": patched})
	returned := attachmentRevision(t, performTransactionUpdateRequest(h, userID, tx.ID, string(body)), http.StatusOK)
	staleClear := attachmentPatch(h, userID, tx.ID, map[string]any{"images": "[]", "expected_revision": original})
	t.Logf("forward clock; first PATCH T+1ms; second PATCH T+2ms; PUT T+1ms; original_equals_returned=%v; stale_clear_status=%d", original == returned, staleClear.Code)
	if returned == original || staleClear.Code != http.StatusConflict {
		t.Fatal("forward-clock mixed writers revived a stale revision")
	}
}
