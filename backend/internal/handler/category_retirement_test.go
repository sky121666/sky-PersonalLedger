package handler

import (
	"bytes"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
)

// Every persisted reference, including soft-deleted rows, makes this a
// retirement. The response must not describe it as deleting ledger history.
func TestCategoryDeletionReportsRetirementForEveryReference(t *testing.T) {
	for _, kind := range []string{"none", "transaction", "template", "budget", "recurring"} {
		for _, deleted := range []bool{false, true} {
			if kind == "none" && deleted {
				continue
			}
			name := kind
			if deleted {
				name += "_soft_deleted"
			}
			t.Run(name, func(t *testing.T) {
				handler, _, repos, owner, other := newCatalogHandlerFixture(t)
				db := repos.Category.DB()
				category := &model.Category{ID: uuid.NewString(), UserID: owner.ID, Name: "旧餐饮", Type: "expense", Icon: "food", Color: "#123456"}
				if err := repos.Category.Create(category); err != nil {
					t.Fatal(err)
				}
				account := &model.Account{ID: uuid.NewString(), UserID: owner.ID, Name: "钱包", Type: "cash", CurrentBalance: 10000}
				if err := repos.Account.Create(account); err != nil {
					t.Fatal(err)
				}
				refID := uuid.NewString()
				var reference any
				switch kind {
				case "transaction":
					reference = &model.Transaction{ID: refID, UserID: owner.ID, AccountID: account.ID, CategoryID: &category.ID, Type: "expense", Amount: 2500, TransactionDate: time.Date(2026, 1, 2, 12, 0, 0, 0, time.UTC), Remark: "历史备注"}
				case "template":
					reference = &model.QuickTemplate{ID: refID, UserID: owner.ID, Name: "午饭", Type: "expense", AccountID: account.ID, CategoryID: &category.ID, Amount: 2500, UsedCount: 3}
				case "budget":
					reference = &model.Budget{ID: refID, UserID: owner.ID, CategoryID: &category.ID, Amount: 50000}
				case "recurring":
					reference = &model.RecurringTransaction{ID: refID, UserID: owner.ID, Name: "午饭", Type: "expense", AccountID: account.ID, CategoryID: &category.ID, Amount: 2500, Frequency: "daily", StartDate: time.Now()}
				}
				var before []byte
				if reference != nil {
					if err := db.Create(reference).Error; err != nil {
						t.Fatal(err)
					}
					if deleted {
						if err := db.Delete(reference).Error; err != nil {
							t.Fatal(err)
						}
					}
					var err error
					before, err = json.Marshal(reference)
					if err != nil {
						t.Fatal(err)
					}
				}

				assertHandlerStatus(t, performCategoryHandlerRequest(handler, other.ID, http.MethodDelete, "/categories/"+category.ID, ""), http.StatusNotFound)
				if _, err := repos.Category.GetByID(category.ID); err != nil {
					t.Fatalf("another user changed category: %v", err)
				}
				response := performCategoryHandlerRequest(handler, owner.ID, http.MethodDelete, "/categories/"+category.ID, "")
				assertHandlerStatus(t, response, http.StatusOK)
				var envelope struct {
					Data struct {
						Action string `json:"action"`
					} `json:"data"`
				}
				if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
					t.Fatal(err)
				}
				want := "disabled"
				if kind == "none" {
					want = "deleted"
				}
				if envelope.Data.Action != want {
					t.Errorf("delete action = %q, want %q; body=%s", envelope.Data.Action, want, response.Body.String())
				}

				var retained model.Category
				if err := db.Unscoped().First(&retained, "id = ?", category.ID).Error; err != nil {
					t.Fatalf("category must not be hard-deleted: %v", err)
				}
				if !retained.DeletedAt.Valid || retained.Name != "旧餐饮" || retained.Icon != "food" || retained.Color != "#123456" {
					t.Fatalf("retained category = %+v", retained)
				}
				choices, err := repos.Category.GetByUserID(owner.ID, "expense")
				if err != nil || len(choices) != 0 {
					t.Fatalf("disabled category remains selectable: %+v, %v", choices, err)
				}
				if reference != nil {
					if err := db.Unscoped().First(reference, "id = ?", refID).Error; err != nil {
						t.Fatal(err)
					}
					after, err := json.Marshal(reference)
					if err != nil || !bytes.Equal(before, after) {
						t.Fatalf("existing reference changed: before=%s after=%s err=%v", before, after, err)
					}
				}
				persistedAccount, err := repos.Account.GetByID(account.ID)
				if err != nil || persistedAccount.CurrentBalance != 10000 {
					t.Fatalf("account balance changed: %+v, %v", persistedAccount, err)
				}
				assertHandlerStatus(t, performCategoryHandlerRequest(handler, owner.ID, http.MethodDelete, "/categories/"+category.ID, ""), http.StatusNotFound)
			})
		}
	}
}
