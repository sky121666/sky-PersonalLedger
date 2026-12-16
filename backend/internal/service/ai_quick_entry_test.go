package service

import (
	"strings"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
)

func TestAIQuickEntryReviewGuards(t *testing.T) {
	svc, _, uid := newAIProviderTestService(t)
	db := svc.repo.DB()
	cat := model.Category{ID: "test-food", Name: "餐饮", UserID: uid, Type: "expense"}
	if err := db.Create(&cat).Error; err != nil {
		t.Fatal(err)
	}
	original, err := parseReceiptFacts(receiptExample)
	if err != nil {
		t.Fatal(err)
	}
	const day = "2025-04-16"
	input := QuickEntryInput{ImageDataURL: "masked"}
	account := model.Account{ID: "account", Type: "cash", DebtTrackingMode: model.DebtModeLegacy}
	evaluate := func(f ReceiptFacts, in QuickEntryInput, a model.Account) *QuickEntryCandidate {
		t.Helper()
		got, err := quickEntryCandidate(db, uid, &a, in, &f, day)
		if err != nil {
			t.Fatal(err)
		}
		return got
	}
	if !evaluate(*original, input, account).AutoEligible {
		t.Fatal("clear image not eligible")
	}
	for _, change := range []func(*ReceiptFacts){
		func(f *ReceiptFacts) { f.Confidence = 0.9499 },
		func(f *ReceiptFacts) { f.Date = "2025-04-17" },
		func(f *ReceiptFacts) { f.Date = "2025-04-01" },
		func(f *ReceiptFacts) { f.Date = "" },
		func(f *ReceiptFacts) { f.Merchant = "" },
		func(f *ReceiptFacts) { f.Reference = "" },
		func(f *ReceiptFacts) { f.Status = "unknown" },
		func(f *ReceiptFacts) { f.Uncertain = true },
		func(f *ReceiptFacts) { f.Amount = "10000.01" },
		func(f *ReceiptFacts) { f.Category = "食品" },
		func(f *ReceiptFacts) { f.Type = "income" },
	} {
		f := *original
		change(&f)
		if c := evaluate(f, input, account); c.AutoEligible || len(c.Warnings) == 0 {
			t.Fatalf("unsafe candidate %+v", c)
		}
	}
	const text = "今天 测试餐馆 支付成功 12.30 元 A-20250416"
	if !quickEntryTextMatches(text, original, 1230, day) {
		t.Fatal("valid text rejected")
	}
	for _, amount := range []string{"￥12.30", "人民币 12.30", "12.30 CNY", "-12.30 元"} {
		if !quickEntryTextMatches(strings.Replace(text, "12.30 元", amount, 1), original, 1230, day) {
			t.Errorf("valid amount rejected: %s", amount)
		}
	}
	for _, amount := range []string{"12.30 日元", "12.30 港元", "$12.30", "12.30", "12.30 积分", "+12.30 元", ".12.30 元"} {
		if quickEntryTextMatches(strings.Replace(text, "12.30 元", amount, 1), original, 1230, day) {
			t.Errorf("ambiguous amount accepted: %s", amount)
		}
	}
	incoming := *original
	incoming.Type = "income"
	if quickEntryTextMatches("今天 测试餐馆 收款成功 -12.30 元 A-20250416", &incoming, 1230, day) {
		t.Error("negative income must be reviewed")
	}
	for _, raw := range []string{text + " 退款", text + " 支付成功", text + " 或 12.31 元", strings.Replace(text, "12.30", "112.30", 1), strings.Replace(text, "支付成功", "未支付成功", 1), strings.Replace(text, "支付成功", "收款成功", 1), strings.Replace(text, "今天", "昨天", 1)} {
		if quickEntryTextMatches(raw, original, 1230, day) {
			t.Fatal("unsafe text accepted")
		}
	}
	for _, kind := range []string{"credit", "credit_card", "unexpected", "payable", "receivable"} {
		account.Type = kind
		if evaluate(*original, input, account).AutoEligible {
			t.Fatalf("auto entry for %s", kind)
		}
	}
	account.Type = "cash"
	cat.ID = "another"
	if err := db.Create(&cat).Error; err != nil {
		t.Fatal(err)
	}
	if c := evaluate(*original, input, account); c.AutoEligible || c.CategoryID != "" {
		t.Fatal("ambiguous category was matched")
	}
}
