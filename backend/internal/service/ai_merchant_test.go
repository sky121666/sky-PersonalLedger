package service

import (
	"context"
	"errors"
	"fmt"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"strings"
	"testing"
)

func TestAIMerchantLifecycle(t *testing.T) {
	s, _, uid := newAIProviderTestService(t)
	db := s.repo.DB()
	ctx := context.Background()
	f, err := parseReceiptFacts(receiptExample)
	if err != nil {
		t.Fatal(err)
	}
	a := model.Account{ID: "a", Type: "cash", UserID: uid}
	b := model.Account{ID: "b", Type: "bank_card", UserID: uid}
	cat := model.Category{ID: "c", UserID: uid, Type: f.Type, Name: f.Category}
	other := model.User{Username: "another", PasswordHash: "test"}
	create := func(row any) {
		t.Helper()
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	create(&a)
	create(&b)
	create(&cat)
	create(&other)
	add := func(id, account, remark string, owner uint) {
		create(&model.Transaction{ID: id, UserID: owner, Type: f.Type, AccountID: account, CategoryID: &cat.ID, Amount: money.FromCents(100), Remark: remark})
	}
	req := MerchantPreference{Action: "remember", Merchant: f.Merchant, Type: f.Type, MerchantPair: MerchantPair{a.ID, cat.ID}}
	forget := MerchantPreference{Action: "forget", Merchant: f.Merchant, Type: f.Type}
	set := func(owner uint, r MerchantPreference, want error) {
		t.Helper()
		if err := s.SetMerchantPreference(ctx, owner, r); !errors.Is(err, want) {
			t.Fatalf("got %v want %v", err, want)
		}
	}
	check := func(source, id string, n int64) {
		t.Helper()
		got, err := merchantSuggestion(db, uid, f.Type, f.Merchant)
		if err != nil {
			t.Fatal(err)
		}
		if source == "" && got == nil {
			return
		}
		if got == nil || got.Source != source || got.AccountID != id || got.CategoryID != cat.ID || got.Count != n {
			t.Fatalf("unexpected recommendation %+v", got)
		}
	}
	set(uid, forget, ErrMerchantPreference)
	set(uid, req, ErrMerchantPreference)
	add("1", a.ID, f.Merchant, uid)
	add("2", a.ID, f.Merchant+"分店", uid)
	add("3", a.ID, f.Merchant, other.ID)
	set(other.ID, req, ErrMerchantPreference)
	check("", "", 0)
	add("4", a.ID, f.Merchant, uid)
	check("history", a.ID, 2)
	candidate := func(account *model.Account, auto bool) {
		t.Helper()
		got, err := quickEntryCandidate(db, uid, account, QuickEntryInput{ImageDataURL: "test"}, f, f.Date)
		if err != nil || got.Suggestion == nil || got.AutoEligible != auto || got.AccountID != account.ID || got.CategoryID != cat.ID {
			t.Fatalf("candidate %+v err %v", got, err)
		}
	}
	candidate(&a, true)
	candidate(&b, false)
	alt := model.Category{ID: "d", Name: "其他", UserID: uid, Type: f.Type}
	create(&alt)
	changed := *f
	changed.Category = alt.Name
	got, err := quickEntryCandidate(db, uid, &a, QuickEntryInput{ImageDataURL: "test"}, &changed, f.Date)
	if err != nil || got.AutoEligible || got.CategoryID != alt.ID || got.Suggestion == nil || got.Suggestion.CategoryID != cat.ID {
		t.Fatalf("category conflict %+v err %v", got, err)
	}
	add("5", b.ID, f.Merchant, uid)
	check("", "", 0)
	req.AccountID = b.ID
	set(uid, req, nil)
	set(uid, req, nil)
	check("remembered", b.ID, 1)
	_, key := merchantKey(uid, f.Type, f.Merchant)
	_, maxKey := merchantKey(^uint(0), f.Type, f.Merchant)
	row, err := merchantSetting(db, key)
	if err != nil || len(maxKey) > 50 || strings.Contains(key+row.Value, f.Merchant) || row.Value != `{"account_id":"b","category_id":"c"}` {
		t.Fatal("invalid stored preference")
	}
	for _, lookup := range []struct {
		owner uint
		kind  string
	}{{other.ID, f.Type}, {uid, "income"}} {
		if got, err := merchantSuggestion(db, lookup.owner, lookup.kind, f.Merchant); err != nil || got != nil {
			t.Fatal("owner/direction leak")
		}
	}
	if err := db.Delete(&model.Transaction{}, "id = ?", "5").Error; err != nil {
		t.Fatal(err)
	}
	check("history", a.ID, 2)
	set(uid, req, ErrMerchantPreference)
	set(uid, forget, nil)
	set(uid, forget, nil)
	check("", "", 0)
	req.AccountID = a.ID
	set(uid, req, nil)
	check("remembered", a.ID, 2)
	if err := db.Model(&a).Update("is_archived", true).Error; err != nil {
		t.Fatal(err)
	}
	check("", "", 0)
	set(uid, req, ErrMerchantPreference)
	rows := make([]model.SystemSetting, merchantLimit-1)
	for i := range rows {
		_, rows[i].Key = merchantKey(uid, f.Type, fmt.Sprint(i))
		rows[i].Value = merchantMuted
	}
	if err := db.CreateInBatches(rows, 50).Error; err != nil {
		t.Fatal(err)
	}
	req.AccountID = b.ID
	req.Merchant = "quota"
	add("6", b.ID, req.Merchant, uid)
	set(uid, req, ErrMerchantPreference)
	set(uid, forget, nil)
}

func TestAIQuickEntryAmbiguity(t *testing.T) {
	f, err := parseReceiptFacts(receiptExample)
	if err != nil {
		t.Fatal(err)
	}
	for _, suffix := range []string{"已退", "原路退还", "手 续 费", "服务费", "返现", "冲正", "收取佣金", "processing fee", "REFUNDED", "收入", "待确认", "冻结"} {
		if quickEntryTextMatches("今天 测试餐馆 支付成功 12.30 元 A-20250416 "+suffix, f, 1230, f.Date) {
			t.Errorf("accepted %s", suffix)
		}
	}
}
