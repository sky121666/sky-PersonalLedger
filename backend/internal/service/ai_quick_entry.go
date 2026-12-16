package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

type QuickEntryInput struct {
	ExpectedProviderUpdatedAt string
	ProviderID                string
	AccountID                 string
	Text                      string
	ImageDataURL              string
}

type QuickEntryCandidate struct {
	Suggestion      *MerchantSuggestion `json:"suggestion,omitempty"`
	Type            string              `json:"type"`
	Amount          string              `json:"amount"`
	Currency        string              `json:"currency"`
	TransactionDate string              `json:"transaction_date"`
	AccountID       string              `json:"account_id"`
	CategoryID      string              `json:"category_id,omitempty"`
	CategoryName    string              `json:"category_name,omitempty"`
	Remark          string              `json:"remark"`
	Confidence      float64             `json:"confidence"`
	AutoEligible    bool                `json:"auto_eligible"`
	Warnings        []string            `json:"warnings"`
	EntryKey        string              `json:"entry_key"`
	Duplicate       bool                `json:"duplicate"`
}

// No ledger data (including available categories) is added to the model input.
// Revalidate the account after the potentially slow request, outside a DB lock.
func (s *AIProviderService) RecognizeQuickEntry(ctx context.Context, uid uint, in QuickEntryInput) (*QuickEntryCandidate, error) {
	if uid == 0 || strings.TrimSpace(in.AccountID) == "" || len(in.AccountID) > 36 || len(in.ProviderID) > 36 {
		return nil, ErrReceiptInput
	}
	db := s.repo.DB().WithContext(ctx)
	account := func() (*model.Account, error) {
		var a model.Account
		err := db.Select("id", "type", "debt_tracking_mode").First(&a, "user_id = ? AND id = ? AND is_archived = ?", uid, in.AccountID, false).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrAccountNotFound
		}
		return &a, err
	}
	if _, err := account(); err != nil {
		return nil, err
	}
	today := time.Now().In(time.Local).Format(time.DateOnly)
	f, err := s.extractReceipt(ctx, uid, in, today)
	if err != nil {
		return nil, err
	}
	a, err := account()
	if err != nil {
		return nil, err
	}
	return quickEntryCandidate(db, uid, a, in, f, today)
}

func quickEntryCandidate(db *gorm.DB, uid uint, a *model.Account, in QuickEntryInput, f *ReceiptFacts, today string) (*QuickEntryCandidate, error) {
	cents, err := money.CentsFromDecimalString(f.Amount)
	if err != nil || !receiptAmount.MatchString(f.Amount) || cents <= 0 || cents > money.MaxMinorUnits || f.Currency != "CNY" || !f.Single || (f.Type != "income" && f.Type != "expense") {
		return nil, ErrReceiptResult
	}
	amount, err := money.FromCents(cents).MarshalJSON()
	if err != nil {
		return nil, ErrReceiptResult
	}
	c := &QuickEntryCandidate{Type: f.Type, Amount: string(amount), Currency: f.Currency, TransactionDate: f.Date,
		AccountID: a.ID, Remark: f.Merchant, Confidence: f.Confidence, Warnings: []string{}}
	warn := func(message string) { c.Warnings = append(c.Warnings, message) }
	if f.Date == "" {
		c.TransactionDate = today
		warn("未读到日期，已暂填今天")
	}
	day, err := time.ParseInLocation(time.DateOnly, c.TransactionDate, time.Local)
	if err != nil {
		return nil, ErrReceiptResult
	}
	if c.TransactionDate != today {
		warn("请核对交易日期")
	}
	if f.Status != "paid" || f.Uncertain || !(f.Confidence >= 0.95 && f.Confidence <= 1) ||
		!quickEntryMerchantClear(f.Merchant) || quickEntryRisk(f.Category) || quickEntryRisk(f.Reference) {
		warn("请确认交易已完成并核对金额和商户")
	}
	if cents > 10000*100 {
		warn("单笔超过一万元，请核对")
	}
	if !adjustableAsset(a.Type) || a.DebtTrackingMode != model.DebtModeLegacy || a.Type == "prepaid" && f.Type == "income" {
		warn("请核对账户类型与收支方向")
	}
	if f.Category != "" {
		var cats []model.Category
		if err := db.Select("id", "name").Where("user_id = ? AND type = ? AND name = ?", uid, f.Type, f.Category).Limit(2).Find(&cats).Error; err != nil {
			return nil, err
		}
		if len(cats) == 1 && cats[0].Name == f.Category {
			c.CategoryID = cats[0].ID
			c.CategoryName = cats[0].Name
		}
	}
	if c.CategoryID == "" {
		warn("请选择匹配的分类")
	}
	if in.Text != "" {
		if !quickEntryTextMatches(in.Text, f, cents, today) {
			warn("原文信息不足或有冲突，请核对这笔收支")
		}
	} else if !reliableReceiptReference(f.Reference) {
		warn("未读到完整交易单号，请核对")
	}
	c.EntryKey = quickEntryKey(in, f, c.TransactionDate)
	// Match the durable claim used by TransactionService.Create. Never expose
	// the original payment reference or the matching transaction in a response.
	key := sha256.Sum256([]byte(c.EntryKey))
	var claims int64
	if err := db.Model(&model.RepaymentRequest{}).Where("user_id = ? AND operation = ? AND key_hash = ?", uid, "transaction", hex.EncodeToString(key[:])).Count(&claims).Error; err != nil {
		return nil, err
	}
	if claims != 0 {
		c.Duplicate = true
		warn("这张单据已经提交过，请查看明细")
	} else {
		var matches int64
		if err := db.Model(&model.Transaction{}).Where("user_id = ? AND type = ? AND amount_cents = ? AND transaction_date >= ? AND transaction_date < ?", uid, f.Type, cents, day, day.AddDate(0, 0, 1)).Count(&matches).Error; err != nil {
			return nil, err
		}
		if matches > 0 {
			warn("当天有同金额的收支，请先查重")
		}
	}
	c.Suggestion, err = merchantSuggestion(db, uid, c.Type, c.Remark)
	if err != nil {
		return nil, err
	}
	if pref := c.Suggestion; pref != nil && (pref.AccountID != c.AccountID || pref.CategoryID != c.CategoryID) {
		warn("商户推荐与当前账户或分类不同，请核对")
	}
	c.AutoEligible = len(c.Warnings) == 0
	return c, nil
}

var (
	quickEntryUnsuitable    = regexp.MustCompile(`返款|冲账|撤单|待入账|已作废|转账|红包|退|返现|返还|手续费|服务费|附加费|佣金|小费|费率|免单|冲正|冲销|撤回|拒付|补差|抵扣|立减|减免|分期|预授权|处理中|待确认|冻结|解冻|撤销|失败|取消|未|没有|并非|待付|多笔|余额|找零|原价|优惠|折扣|应付|美元|美金|港币|港元|欧元|日元|日币|英镑|韩元|台币|澳元|外币|泰铢|加元|新加坡元|新币|澳币|卢布|越南盾|马币|令吉|卢比|瑞郎|[$€£₩₽₹฿]|(?i:CAD|SGD|THB|INR|MYR|RUB|CHF|NZD|USD|HKD|EUR|JPY|GBP|AUD|TWD|KRW|refund|cancel|fail|surcharge|commission|chargeback|revers|pending|cashback|discount|declin|void)`)
	quickEntryFee           = regexp.MustCompile(`(?i)\bfees?\b|service\s*charge|processing\s*charge`)
	quickEntrySuccess       = regexp.MustCompile(`支付成功|付款成功|扣款成功|消费成功|成功支付|收款成功|到账成功|已到账`)
	quickEntryDateJoined    = regexp.MustCompile(`[0-9]{5}-[0-9]{2}-[0-9]{2}|[0-9]{4}-[0-9]{2}-[0-9]{3}`)
	quickEntryYuan          = regexp.MustCompile(`(?i)(?:[-+−＋－]\s*(?:人民币|[¥￥]|CNY|RMB)?|(?:人民币|[¥￥]|CNY|RMB)?\s*[-+−＋－]?)\s*([0-9]+(?:\.[0-9]+)?)\s*(?:元|人民币|CNY|RMB)?`)
	quickEntryUnit          = regexp.MustCompile(`(?i)人民币|[¥￥]|CNY|RMB|元`)
	quickEntryRefToken      = regexp.MustCompile(`[A-Za-z0-9][A-Za-z0-9_./:-]*`)
	quickEntryWeakRef       = regexp.MustCompile(`(?i)^(?:1[3-9][0-9]{9}|[0-9]+\.[0-9]+|[0-9]{4}[-/][0-9]{2}[-/][0-9]{2}|.*X{4}.*)$`)
	quickEntryMerchantNoise = regexp.MustCompile(`[0-9][.．][0-9]|[0-9]\s*(?:元|万|角|分)|[¥￥]|收入|支出|已收款|已扣款|待支付|不确定|昨天|前天|明天|[?？]`)
	quickEntryUnknown       = regexp.MustCompile(`(?i)^(?:未知商户|未知|商户|商家|对方|不详|无|unknown|null|n/a|none)$`)
	quickEntryLabels        = regexp.MustCompile(`微信支付|支付宝|云闪付|交易时间|交易日期|日期|时间|交易金额|金额|商户名称|商户|商家|交易对方|交易状态|状态|通知|提醒|您已|您|向|在|给|本次|[[:space:]，,。；;：:【】（）()「」]`)
	quickEntryRefLabel      = regexp.MustCompile(`(?:交易单号|商户单号|订单编号|订单号|流水号|交易号|单号)\s*[:：]?\s*$`)
)

func quickEntryRisk(s string) bool {
	return quickEntryFee.MatchString(s) || quickEntryUnsuitable.MatchString(strings.Join(strings.Fields(s), ""))
}

func quickEntryMerchantClear(name string) bool {
	name = strings.TrimSpace(name)
	return strings.IndexFunc(name, unicode.IsLetter) >= 0 && !quickEntryMerchantNoise.MatchString(name) &&
		!quickEntryUnknown.MatchString(name) && !quickEntryRisk(name) && !quickEntrySuccess.MatchString(name)
}

func reliableReceiptReference(ref string) bool {
	if len(ref) < 8 || !receiptReference.MatchString(ref) || !strings.ContainsAny(ref, "0123456789") || quickEntryWeakRef.MatchString(ref) {
		return false
	}
	if _, err := time.Parse("20060102", ref); err == nil {
		return false
	}
	compact := strings.Map(func(r rune) rune {
		if strings.ContainsRune("_./:-", r) {
			return -1
		}
		return r
	}, ref)
	return len(compact) >= 6 && strings.Trim(compact, compact[:1]) != ""
}

// Compare whole ASCII tokens. A substring of another order number must never
// claim that order's identity, even when the candidate needs manual review.
func quickEntryReferenceSpan(text, ref string) []int {
	if !reliableReceiptReference(ref) {
		return nil
	}
	for _, span := range quickEntryRefToken.FindAllStringIndex(text, -1) {
		if strings.EqualFold(text[span[0]:span[1]], ref) {
			return span
		}
	}
	return nil
}

func quickEntryTextMatches(text string, f *ReceiptFacts, cents int64, today string) bool {
	if quickEntryRisk(text) || !quickEntryMerchantClear(f.Merchant) || f.Date == "" || f.Date != today {
		return false
	}
	status := quickEntrySuccess.FindAllString(text, 2)
	if len(status) != 1 {
		return false
	}
	income := status[0] == "收款成功" || status[0] == "到账成功" || status[0] == "已到账"
	if income != (f.Type == "income") {
		return false
	}

	// Consume each field once, leaving separators so adjacent fragments cannot
	// form a new number. Do not let a date or a reference double as the amount.
	remaining := text
	if f.Reference != "" {
		span := quickEntryReferenceSpan(text, f.Reference)
		if span == nil {
			return false
		}
		prefix := text[:span[0]]
		// An unlabelled number may be a second amount or an account number.
		// Keep its existing claim key, but require review before writing.
		if !strings.ContainsFunc(f.Reference, unicode.IsLetter) && !quickEntryRefLabel.MatchString(prefix) {
			return false
		}
		remaining = quickEntryRefLabel.ReplaceAllString(prefix, "") + " " + text[span[1]:]
	}
	if quickEntryDateJoined.MatchString(remaining) {
		return false
	}
	date := f.Date
	if !strings.Contains(remaining, date) {
		date = "今天"
	}
	for _, field := range []string{date, status[0], f.Merchant} {
		before, after, ok := strings.Cut(remaining, field)
		if !ok {
			return false
		}
		remaining = before + " " + after
	}
	match := quickEntryYuan.FindStringSubmatch(remaining)
	if match == nil || !receiptAmount.MatchString(match[1]) {
		return false
	}
	value, err := money.CentsFromDecimalString(match[1])
	if err != nil || value != cents {
		return false
	}
	amount := match[0]
	if !quickEntryUnit.MatchString(amount) || income && strings.ContainsAny(amount, "-−－") || !income && strings.ContainsAny(amount, "+＋") {
		return false
	}
	remaining = strings.Replace(remaining, amount, " ", 1)
	if income {
		remaining = strings.NewReplacer("收入", "", "实收", "").Replace(remaining)
	} else {
		remaining = strings.NewReplacer("支出", "", "实付", "").Replace(remaining)
	}
	// Only ordinary receipt labels may remain. Unknown units, negations,
	// competing dates and qualifiers require review even with high confidence.
	return quickEntryLabels.ReplaceAllString(remaining, "") == ""
}

func quickEntryKey(in QuickEntryInput, f *ReceiptFacts, date string) string {
	// Keep account, provider and editable fields out of the identity. A second
	// scan of the same transfer reference must contend on the same claim.
	h := sha256.New()
	switch {
	case (in.Text == "" && reliableReceiptReference(f.Reference)) || quickEntryReferenceSpan(in.Text, f.Reference) != nil:
		h.Write([]byte("receipt-reference\x00" + strings.ToUpper(f.Reference)))
	case in.ImageDataURL != "":
		h.Write([]byte("receipt-image\x00"))
		h.Write([]byte(in.ImageDataURL))
	default:
		h.Write([]byte("receipt-text\x00" + date + "\x00" + strings.Join(strings.Fields(in.Text), " ")))
	}
	return "quick-entry:" + hex.EncodeToString(h.Sum(nil))
}
