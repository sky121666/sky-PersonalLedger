package service

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrRecurringInvalid  = errors.New("周期账单信息无效，不能用于还款、借贷、余额调整或充值")
	ErrRecurringConflict = errors.New("周期账单状态或请求内容已变化，请刷新核对")
	ErrRecurringMissing  = errors.New("周期账单不存在")
)

type RecurringFields struct {
	Name       string       `json:"name"`
	Type       string       `json:"type"`
	AccountID  string       `json:"account_id"`
	CategoryID *string      `json:"category_id,omitempty"`
	Amount     money.Amount `json:"amount"`
	Remark     string       `json:"remark"`
	Frequency  string       `json:"frequency"`
	StartDate  string       `json:"start_date"`
}

type CreateRecurringRequest struct {
	RecurringFields
	RequestID string `json:"request_id"`
}

// The legacy money decoder rounds fractional cents. Rules are reused across
// periods, so reject excess precision before it reaches that decoder.
type recurringAmount money.Amount

func (a *recurringAmount) UnmarshalJSON(data []byte) error {
	if _, fraction, ok := strings.Cut(string(data), "."); ok && len(fraction) > 2 {
		return ErrRecurringInvalid
	}
	var amount money.Amount
	if err := amount.UnmarshalJSON(data); err != nil {
		return err
	}
	cents, err := money.CentsFromDecimalString(string(data))
	minor, minorErr := amount.MinorUnits()
	if err != nil || minorErr != nil || cents != minor.Cents() {
		return ErrRecurringInvalid
	}
	*a = recurringAmount(amount)
	return nil
}

func (a recurringAmount) MarshalJSON() ([]byte, error) { return money.Amount(a).MarshalJSON() }

func (req *CreateRecurringRequest) UnmarshalJSON(data []byte) error {
	type plain CreateRecurringRequest
	wire := struct {
		*plain
		Amount recurringAmount `json:"amount"`
	}{plain: (*plain)(req)}
	if err := json.Unmarshal(data, &wire); err != nil {
		return err
	}
	req.Amount = money.Amount(wire.Amount)
	return nil
}

type ActRecurringRequest struct {
	Action           string `json:"action"`
	ExpectedRevision string `json:"expected_revision"`
}

type RecurringRule struct {
	RecurringFields
	ID       string `json:"id"`
	NextDate string `json:"next_date"`
	Due      bool   `json:"due"`
	IsActive bool   `json:"is_active"`
	Revision string `json:"revision"`
}

type RecurringList struct {
	List  []RecurringRule `json:"list"`
	Today string          `json:"today"`
}

func recurringDate(r model.RecurringTransaction) time.Time {
	if r.NextExecuteAt != nil {
		return *r.NextExecuteAt
	}
	return r.StartDate
}

// Use the original anchor even after clamping a short February.
func advanceRecurring(start, current time.Time, frequency string) (time.Time, error) {
	y, m, _ := current.Date()
	switch frequency {
	case "daily":
		return current.AddDate(0, 0, 1), nil
	case "weekly":
		return current.AddDate(0, 0, 7), nil
	case "monthly":
		m++
	case "yearly":
		y++
		m = start.Month()
	default:
		return time.Time{}, ErrRecurringInvalid
	}
	last := time.Date(y, m+1, 0, 0, 0, 0, 0, time.Local).Day()
	return time.Date(y, m, min(start.Day(), last), 0, 0, 0, 0, time.Local), nil
}

func recurringView(r model.RecurringTransaction, today string) RecurringRule {
	v := RecurringRule{
		RecurringFields: RecurringFields{
			Name: r.Name, Type: r.Type, AccountID: r.AccountID, CategoryID: r.CategoryID,
			Amount: r.Amount, Remark: r.Remark, Frequency: r.Frequency, StartDate: r.StartDate.Format(time.DateOnly),
		},
		ID: r.ID, NextDate: recurringDate(r).Format(time.DateOnly), IsActive: r.IsActive,
	}
	// The passage of midnight changes eligibility, not the persisted revision.
	payload, _ := json.Marshal(v)
	v.Revision = fmt.Sprintf("%x", sha256.Sum256(fmt.Appendf(payload, "/%d/%d", r.UserID, r.UpdatedAt.UnixMicro())))
	v.Due = r.IsActive && v.NextDate <= today && (r.EndDate == nil || v.NextDate <= r.EndDate.Format(time.DateOnly))
	return v
}

func (s *TransactionService) ListRecurring(user uint) (*RecurringList, error) {
	var rows []model.RecurringTransaction
	if err := s.txRepo.DB().Where("user_id = ?", user).Order("is_active DESC, next_execute_at, id").Find(&rows).Error; err != nil {
		return nil, err
	}
	out := &RecurringList{List: make([]RecurringRule, 0, len(rows)), Today: time.Now().Format(time.DateOnly)}
	for _, r := range rows {
		out.List = append(out.List, recurringView(r, out.Today))
	}
	return out, nil
}

func validRecurring(r model.RecurringTransaction) bool {
	minor, err := r.Amount.MinorUnits()
	if err != nil {
		return false
	}
	exact, err := money.FromMinor(minor)
	if err != nil || exact != r.Amount {
		return false
	}
	_, err = advanceRecurring(r.StartDate, recurringDate(r), r.Frequency)
	return err == nil && r.StartDate.Year() > 0 && !recurringDate(r).Before(r.StartDate) &&
		strings.TrimSpace(r.Name) != "" && utf8.RuneCountInString(r.Name) <= 100 &&
		(r.Type == "income" || r.Type == "expense") && r.Amount > 0 && r.Amount.IsValid() &&
		r.AccountID != "" && (r.CategoryID == nil || *r.CategoryID != "")
}

func recurringReferences(tx *gorm.DB, r model.RecurringTransaction) error {
	if !validRecurring(r) {
		return ErrRecurringInvalid
	}
	a, err := getAccountForUserTx(tx, r.AccountID, r.UserID)
	if err != nil {
		return err
	}
	if a.IsArchived || (a.Type == "prepaid" && r.Type == "income") || strings.Contains(r.Name, "充值") || strings.Contains(r.Remark, "充值") {
		return ErrRecurringInvalid
	}
	if r.CategoryID == nil {
		return nil
	}
	var c model.Category
	if err := financeQueryForUpdate(tx).First(&c, "user_id = ? AND id = ?", r.UserID, *r.CategoryID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrCategoryNotFound
		}
		return err
	}
	if c.Type != r.Type {
		return ErrCategoryTypeMismatch
	}
	switch strings.TrimSpace(c.Name) {
	case "还款", "借贷", "期初余额", "余额调整", "转账":
		return ErrRecurringInvalid
	}
	if strings.Contains(c.Name, "充值") {
		return ErrRecurringInvalid
	}
	return nil
}

func (s *TransactionService) CreateRecurring(user uint, req CreateRecurringRequest) (*RecurringRule, error) {
	key, err := uuid.Parse(req.RequestID)
	if err != nil || key == uuid.Nil || len(req.RequestID) != 36 {
		return nil, ErrRecurringInvalid
	}
	start, err := parseLocalDate(req.StartDate)
	if err != nil {
		return nil, ErrRecurringInvalid
	}
	// The rule ID is the user-scoped creation claim. Compare only immutable
	// input fields so a late retry never resets an already advanced rule.
	id := uuid.NewSHA1(uuid.NameSpaceOID, []byte(fmt.Sprintf("recurring/%d/%s", user, key))).String()
	req.Name = strings.TrimSpace(req.Name)
	r := model.RecurringTransaction{
		ID: id, UserID: user, Name: req.Name, Type: req.Type,
		AccountID: req.AccountID, CategoryID: req.CategoryID, Amount: req.Amount, Remark: req.Remark,
		Frequency: req.Frequency, StartDate: start, NextExecuteAt: &start, IsActive: true,
	}
	var out RecurringRule
	err = financeWriteTransaction(s.txRepo.DB(), func(tx *gorm.DB) error {
		if err := recurringReferences(tx, r); err != nil {
			return err
		}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&r).Error; err != nil {
			return err
		}
		var saved model.RecurringTransaction
		if err := financeQueryForUpdate(tx).First(&saved, "id = ? AND user_id = ?", id, user).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrRecurringConflict
			}
			return err
		}
		out = recurringView(saved, time.Now().Format(time.DateOnly))
		if !sameRecurringFields(out.RecurringFields, req.RecurringFields) {
			return ErrRecurringConflict
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &out, nil
}

func sameRecurringFields(a, b RecurringFields) bool {
	if a.CategoryID != nil && b.CategoryID != nil && *a.CategoryID == *b.CategoryID {
		a.CategoryID = b.CategoryID
	}
	return a == b
}

func (s *TransactionService) confirmRecurring(tx *gorm.DB, r model.RecurringTransaction, date string) error {
	if err := recurringReferences(tx, r); err != nil {
		return err
	}
	req := CreateTransactionRequest{
		Type: r.Type, Amount: r.Amount, AccountID: r.AccountID, CategoryID: r.CategoryID,
		Remark: r.Remark, TransactionDate: date, IdempotencyKey: "recurring:" + r.ID + ":" + date,
	}
	id, replay, err := claimTransactionRequest(tx, r.UserID, req)
	if err != nil {
		return err
	}
	if replay {
		return ErrRecurringConflict
	}
	req.requestTransactionID = id
	_, err = s.createWithTx(tx, r.UserID, req, "manual")
	return err
}

func (s *TransactionService) ActRecurring(user uint, id string, req ActRecurringRequest) (*RecurringRule, error) {
	if req.ExpectedRevision == "" {
		return nil, ErrRecurringInvalid
	}
	var out RecurringRule
	err := financeWriteTransaction(s.txRepo.DB(), func(tx *gorm.DB) error {
		var r model.RecurringTransaction
		if err := financeQueryForUpdate(tx).First(&r, "user_id = ? AND id = ?", user, id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrRecurringMissing
			}
			return err
		}
		now := time.Now()
		today := now.Format(time.DateOnly)
		v := recurringView(r, today)
		if v.Revision != req.ExpectedRevision {
			return ErrRecurringConflict
		}
		// Monotonic even for a pause/resume pair in one DB timestamp tick.
		stamp := now.Truncate(time.Millisecond)
		if !stamp.After(r.UpdatedAt) {
			stamp = r.UpdatedAt.Truncate(time.Millisecond).Add(time.Millisecond)
		}
		changes := map[string]any{"updated_at": stamp}
		switch req.Action {
		case "pause", "resume":
			active := req.Action == "resume"
			if active == r.IsActive {
				return ErrRecurringConflict
			}
			if active {
				if err := recurringReferences(tx, r); err != nil {
					return err
				}
			}
			changes["is_active"] = active
		case "confirm", "skip":
			if !v.Due {
				return ErrRecurringConflict
			}
			next, err := advanceRecurring(r.StartDate, recurringDate(r), r.Frequency)
			if err != nil {
				return err
			}
			if req.Action == "confirm" {
				if err := s.confirmRecurring(tx, r, v.NextDate); err != nil {
					return err
				}
				changes["last_executed_at"] = now
			}
			changes["next_execute_at"] = next
			if r.EndDate != nil && next.After(*r.EndDate) {
				changes["is_active"] = false
			}
		default:
			return ErrRecurringInvalid
		}
		result := tx.Model(&r).Where("user_id = ?", user).Updates(changes)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrRecurringConflict
		}
		var saved model.RecurringTransaction
		if err := tx.First(&saved, "id = ? AND user_id = ?", id, user).Error; err != nil {
			return err
		}
		out = recurringView(saved, today)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &out, nil
}
