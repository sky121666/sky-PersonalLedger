package handler

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestAccountListRejectsOverflowWithoutPublishingPartialTotals(t *testing.T) {
	handler, repos, owner := newAccountHandlerForTest(t)
	for index, amount := range []money.Amount{60_000_000_000_000, 60_000_000_000_000, 10} {
		if err := repos.Account.Create(&model.Account{
			ID: uuid.NewString(), UserID: owner, Name: "Overflow fixture",
			Type: "cash", CurrentBalance: amount, SortOrder: index,
		}); err != nil {
			t.Fatal(err)
		}
	}
	result := performAccountListRequest(handler, owner)
	var body struct {
		Code int             `json:"code"`
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(result.Body.Bytes(), &body); err != nil {
		t.Fatalf("account summary error must remain valid JSON: status=%d err=%v", result.Code, err)
	}
	if result.Code != http.StatusInternalServerError || body.Code != 50001 || len(body.Data) != 0 {
		t.Fatalf("overflow must fail without partial financial data: status=%d body=%s", result.Code, result.Body.String())
	}

	// Correcting the synthetic source allows the same read to recover.
	if err := repos.Account.DB().Model(&model.Account{}).Where("user_id = ?", owner).
		Update("current_balance_cents", 100).Error; err != nil {
		t.Fatal(err)
	}
	retry := performAccountListRequest(handler, owner)
	var recovered struct {
		Code int `json:"code"`
		Data struct {
			TotalAssets      money.Amount `json:"total_assets"`
			TotalLiabilities money.Amount `json:"total_liabilities"`
			NetAssets        money.Amount `json:"net_assets"`
		} `json:"data"`
	}
	if err := json.Unmarshal(retry.Body.Bytes(), &recovered); err != nil {
		t.Fatal(err)
	}
	if retry.Code != http.StatusOK || recovered.Code != 0 || recovered.Data.TotalAssets != 3 ||
		recovered.Data.TotalLiabilities != 0 || recovered.Data.NetAssets != 3 {
		t.Fatalf("summary did not recover after a valid retry: status=%d body=%s", retry.Code, retry.Body.String())
	}
}
