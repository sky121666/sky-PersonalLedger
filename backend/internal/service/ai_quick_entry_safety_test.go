package service

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
)

// Synthetic facts exercise the local review policy, not model accuracy.
func TestAIQuickEntrySyntheticEvidence(t *testing.T) {
	svc, _, uid := newAIProviderTestService(t)
	db := svc.repo.DB()
	for _, kind := range []string{"expense", "income"} {
		if err := db.Create(&model.Category{ID: kind, Name: "餐饮", Type: kind, UserID: uid}).Error; err != nil {
			t.Fatal(err)
		}
	}
	a := model.Account{ID: "cash", Type: "cash", DebtTrackingMode: model.DebtModeLegacy}
	original, err := parseReceiptFacts(receiptExample)
	if err != nil {
		t.Fatal(err)
	}
	const raw = "今天 测试餐馆 支付成功 12.30 元 单号 A-20250416"
	check := func(f ReceiptFacts, text string, auto bool) {
		t.Helper()
		in := QuickEntryInput{Text: text}
		if text == "" {
			in.ImageDataURL = "synthetic"
		}
		c, err := quickEntryCandidate(db, uid, &a, in, &f, original.Date)
		if !auto && errors.Is(err, ErrReceiptResult) {
			return
		}
		if err != nil || c.AutoEligible != auto || !auto && len(c.Warnings) == 0 {
			t.Errorf("text %q facts %+v candidate %+v err %v", text, f, c, err)
		}
	}
	check(*original, raw, true)
	check(*original, strings.Replace(raw, "今天", original.Date, 1), true)
	f := *original
	f.Reference = "9876543210"
	check(f, "今天 测试餐馆 支付成功 12.30元 9876543210", false)
	check(f, "今天 测试餐馆 支付成功 12.30元 流水号：9876543210", true)
	check(f, "", true)
	f.Reference = ""
	check(f, "今天测试餐馆支付成功人民币12.30元", true)
	check(f, "测试餐馆 支付成功 2025-04-1612.30元", false)
	f.Merchant = "测试餐馆 20元"
	check(f, "今天 测试餐馆 20元 支付成功 12.30元", false)
	f.Merchant = original.Merchant
	f.Type = "income"
	check(f, "今天 测试餐馆 收款成功 +￥12.30", true)
	for _, s := range []string{"支 出", "已扣款", "付款成功", "已退回", "不是到账", "到账中"} {
		check(f, "今天 测试餐馆 已到账 12.30元 "+s, false)
	}
	for _, s := range []string{"昨天", "今天", "2025-04-16", "是否支付成功", "？", "待入账", "已撤单", "返款", "冲账", "收 款", "入账", "已收款", "加元", "新加坡元", "泰铢", "CAD", "SGD", "₽", "积分", "另付五元", "不确定", "已退\u200b款", "not paid", "reimbursed", "１２元", "或另一商户"} {
		check(*original, raw+" "+s, false)
	}
	for _, s := range []string{"￥12.30万", "￥12.30%", "12.30元角", "￥12.30-", "￥12.30.0", "￥12.30美元", "￥12.30 CAD", "￥12.30或五元", "12.30元/人", "人民币--12.30", "￥12.30０", "￥12.30亿", "￥12.30e2"} {
		check(*original, strings.Replace(raw, "12.30 元", s, 1), false)
	}
	for _, s := range []string{"XA-20250416", "A-20250416-1", "A-20250416 A-20250416"} {
		check(*original, strings.Replace(raw, original.Reference, s, 1), false)
	}
	for _, ref := range []string{"20250416", "2025-04-16", "12345.67", "00000000", "138" + "0000" + "0000", "1-------", "XXXX1234"} {
		f = *original
		f.Reference = ref
		check(f, "", false)
		check(f, "今天 测试餐馆 支付成功 12.30 元 "+ref, false)
	}
	for _, change := range []func(*ReceiptFacts){
		func(f *ReceiptFacts) { f.Merchant = "退款到账" },
		func(f *ReceiptFacts) { f.Merchant = "未知商户" },
		func(f *ReceiptFacts) { f.Merchant = "测试餐馆 USD" },
		func(f *ReceiptFacts) { f.Category = "退款" },
		func(f *ReceiptFacts) { f.Reference = "REFUND001" },
		func(f *ReceiptFacts) { f.Date = "2025-04-15" },
		func(f *ReceiptFacts) { f.Currency = "USD" },
		func(f *ReceiptFacts) { f.Single = false },
		func(f *ReceiptFacts) { f.Amount = "+12.30" },
		func(f *ReceiptFacts) { f.Amount = "12.300" },
	} {
		f = *original
		change(&f)
		check(f, "", false)
		check(f, raw, false)
	}
}

func TestAIQuickEntryReferenceIdentity(t *testing.T) {
	f := ReceiptFacts{Reference: "A-20250416"}
	digest := sha256.Sum256([]byte("receipt-reference\x00A-20250416"))
	expected := "quick-entry:" + hex.EncodeToString(digest[:])
	for _, in := range []QuickEntryInput{{ImageDataURL: "synthetic"}, {Text: "单号 a-20250416", AccountID: "other", ProviderID: "other"}, {Text: "单号：A-20250416"}} {
		if got := quickEntryKey(in, &f, "2025-04-16"); got != expected {
			t.Errorf("changed identity for %+v", in)
		}
	}
	for _, raw := range []string{"XA-20250416", "A-20250416-Z", "A-202504161"} {
		if quickEntryKey(QuickEntryInput{Text: raw}, &f, "2025-04-16") == expected {
			t.Errorf("partial match %s", raw)
		}
	}
}

func TestAIQuickEntryClaimScope(t *testing.T) {
	svc, _, uid := newAIProviderTestService(t)
	db := svc.repo.DB()
	f, err := parseReceiptFacts(receiptExample)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Category{ID: "food", Name: f.Category, Type: f.Type, UserID: uid}).Error; err != nil {
		t.Fatal(err)
	}
	key := quickEntryKey(QuickEntryInput{ImageDataURL: "first"}, f, f.Date)
	hash := sha256.Sum256([]byte(key))
	for _, tc := range []struct {
		user      uint
		operation string
		duplicate bool
	}{
		{uid + 1, "transaction", false}, {uid, "repayment", false}, {uid, "transaction", true},
	} {
		claim := model.RepaymentRequest{UserID: tc.user, Operation: tc.operation, TargetID: "first", KeyHash: hex.EncodeToString(hash[:])}
		if err := db.Create(&claim).Error; err != nil {
			t.Fatal(err)
		}
		a := model.Account{ID: "other", Type: "cash", DebtTrackingMode: model.DebtModeLegacy}
		in := QuickEntryInput{Text: "今天 测试餐馆 支付成功 12.30 元 单号 a-20250416", ProviderID: "other"}
		c, err := quickEntryCandidate(db, uid, &a, in, f, f.Date)
		if err != nil || c.EntryKey != key || c.Duplicate != tc.duplicate || c.AutoEligible == tc.duplicate {
			t.Fatalf("scope %+v got %+v err %v", tc, c, err)
		}
	}
}
