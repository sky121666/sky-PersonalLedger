package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

var ErrTransactionImportDecision = errors.New("请逐笔核对疑似重复的交易，并检查所选操作")

type TransactionImportReconciliationRequest struct {
	Revision  string                      `json:"revision"`
	Decisions []TransactionImportDecision `json:"decisions"`
}

type TransactionImportDecision struct {
	Row           int    `json:"row"`
	Action        string `json:"action"`
	TransactionID string `json:"transaction_id,omitempty"`
	linkTime      time.Time
}

type TransactionImportReconciliation struct {
	ID            string                       `json:"id"`
	Revision      string                       `json:"revision"`
	Offset        int                          `json:"offset"`
	Total         int                          `json:"total"`
	ReviewRows    int                          `json:"review_rows"`
	DuplicateRows int                          `json:"duplicate_rows"`
	NewRows       int                          `json:"new_rows"`
	InvalidRows   int                          `json:"invalid_rows"`
	Rows          []TransactionImportReviewRow `json:"rows"`
}
type TransactionImportReviewRow struct {
	Row             int                      `json:"row"`
	Type            string                   `json:"type"`
	Amount          money.Amount             `json:"amount"`
	TransactionDate string                   `json:"transaction_date"`
	Account         string                   `json:"account"`
	Remark          string                   `json:"remark"`
	State           string                   `json:"state"`
	Matches         []TransactionImportMatch `json:"matches"`
}
type TransactionImportMatch struct {
	ID              string       `json:"id"`
	Account         string       `json:"account"`
	Amount          money.Amount `json:"amount"`
	TransactionDate string       `json:"transaction_date"`
	Remark          string       `json:"remark"`
	Linkable        bool         `json:"linkable"`
}

func (s *transactionImportSession) isBill() bool { return s.Format == "wechat" || s.Format == "alipay" }

func (s *TransactionImportService) Reconciliation(userID uint, id string, offset, limit int) (*TransactionImportReconciliation, error) {
	if offset < 0 || limit < 1 || limit > 100 {
		return nil, ErrTransactionImportDecision
	}
	var result *TransactionImportReconciliation
	err := s.transactions.txRepo.DB().Transaction(func(db *gorm.DB) error {
		session, err := importSessionForUser(db, userID, id)
		if err != nil {
			return err
		}
		if !session.isBill() || (session.Status != "previewed" && session.Status != "validated") {
			return ErrTransactionImportState
		}
		session.Rows, err = validateImportRows(db, userID, session.FileDigest, session.Candidates)
		if err != nil {
			return err
		}
		review, err := buildBillReview(db, session, false)
		if err != nil {
			return err
		}
		result = review.page(offset, limit)
		return nil
	})
	return result, err
}

func (s *TransactionImportService) CommitReconciliation(userID uint, id string, input TransactionImportReconciliationRequest) (*TransactionImportPreview, error) {
	if input.Revision == "" || input.Decisions == nil || len(input.Decisions) > transactionImportMaxRows {
		return nil, ErrTransactionImportDecision
	}
	return s.commit(userID, id, &input)
}

type billMatchKey struct {
	day, kind string
	cents     int64
	merchant  string
}
type billReviewLine struct {
	row       validatedTransactionImportRow
	key       billMatchKey
	merchants []billMatchKey
	state     string
	hasOrder  bool
}
type billReview struct {
	summary  TransactionImportReconciliation
	lines    []billReviewLine
	matches  map[billMatchKey][]*model.Transaction
	byID     map[string]*model.Transaction
	accounts map[string]model.Account
}

// Match a whole merchant name or the whole exported description. Never split
// a free-form remark into words or match a substring such as "支付".
func billMerchant(value string) string {
	value = strings.TrimSpace(value)
	switch strings.ToLower(value) {
	case "未知", "商户", "商家", "商户消费", "消费", "付款", "收款", "支付", "微信支付", "支付宝", "二维码收款", "扫码支付", "转账", "其他", "无备注", "null", "none", "unknown", "na", "n/a":
		return ""
	}
	letters := 0
	for _, r := range value {
		if unicode.IsLetter(r) {
			letters++
		}
	}
	if letters < 2 {
		return ""
	}
	return value
}

func buildBillReview(db *gorm.DB, s *transactionImportSession, lock bool) (*billReview, error) {
	r := &billReview{summary: TransactionImportReconciliation{ID: s.ID, Total: len(s.Rows)}, matches: make(map[billMatchKey][]*model.Transaction), byID: make(map[string]*model.Transaction)}
	digest := sha256.New()
	enc := json.NewEncoder(digest)
	if err := enc.Encode([]any{s.ID, s.UserID, s.Format, s.FileDigest, s.Candidates, s.Rows}); err != nil {
		return nil, err
	}
	var first, last time.Time
	for i, row := range s.Rows {
		line := billReviewLine{row: row, hasOrder: s.Candidates[i].OrderHash != ""}
		switch {
		case !row.Preview.Valid:
			line.state = "invalid"
			r.summary.InvalidRows++
		case row.Preview.Duplicate:
			line.state = "duplicate"
			r.summary.DuplicateRows++
		default:
			date, err := parseTransactionDate(row.Request.TransactionDate)
			if err != nil {
				return nil, ErrTransactionImportState
			}
			day := time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, time.Local)
			if first.IsZero() || day.Before(first) {
				first = day
			}
			if day.After(last) {
				last = day
			}
			line.key = billMatchKey{day: day.Format(time.DateOnly), kind: row.Request.Type, cents: row.Request.Amount.Cents()}
			r.matches[line.key] = nil
			party := billMerchant(s.Candidates[i].Party)
			if party != "" || s.Candidates[i].Party == "" {
				for _, name := range uniqueStringsInOrder([]string{party, billMerchant(row.Request.Remark)}) {
					key := billMatchKey{day: line.key.day, kind: line.key.kind, merchant: name}
					line.merchants = append(line.merchants, key)
					r.matches[key] = nil
				}
			}
		}
		r.lines = append(r.lines, line)
	}
	// Index once per key, even for thousands of equal payments. Expand only
	// the requested page. Hash each relevant stored transaction exactly once.
	if !first.IsZero() {
		accounts, _, err := importAccountLookups(db, s.UserID)
		if err != nil {
			return nil, err
		}
		r.accounts = accounts
		query := db
		if lock {
			query = financeQueryForUpdate(db)
		}
		cursor, err := query.Model(&model.Transaction{}).Where("user_id = ? AND transaction_date >= ? AND transaction_date < ?", s.UserID, first, last.AddDate(0, 0, 1)).Order("id ASC").Rows()
		if err != nil {
			return nil, err
		}
		defer cursor.Close()
		for cursor.Next() {
			var tx model.Transaction
			if err := db.ScanRows(cursor, &tx); err != nil {
				return nil, err
			}
			day := tx.TransactionDate.In(time.Local).Format(time.DateOnly)
			amount := billMatchKey{day: day, kind: tx.Type, cents: tx.Amount.Cents()}
			merchant := billMatchKey{day: day, kind: tx.Type, merchant: billMerchant(tx.Remark)}
			_, exact := r.matches[amount]
			_, sameParty := r.matches[merchant]
			if !exact && !sameParty {
				continue
			}
			if exact {
				r.matches[amount] = append(r.matches[amount], &tx)
			}
			if sameParty {
				r.matches[merchant] = append(r.matches[merchant], &tx)
			}
			r.byID[tx.ID] = &tx
			if err := enc.Encode([]string{TransactionEditVersion(&tx), accounts[tx.AccountID].Name}); err != nil {
				return nil, err
			}
		}
		if err := cursor.Err(); err != nil {
			return nil, err
		}
	}
	for i := range r.lines {
		line := &r.lines[i]
		if line.state != "" {
			continue
		}
		if len(r.matches[line.key]) > 0 {
			line.state = "review"
		} else {
			for _, key := range line.merchants {
				if len(r.matches[key]) > 0 {
					line.state = "different"
					break
				}
			}
		}
		if line.state == "" {
			line.state = "new"
			r.summary.NewRows++
		} else {
			r.summary.ReviewRows++
		}
	}
	r.summary.Revision = hex.EncodeToString(digest.Sum(nil))
	return r, nil
}

func (line billReviewLine) needsDecision() bool {
	return line.state == "review" || line.state == "different"
}

func (line billReviewLine) canLink(tx *model.Transaction) bool {
	return tx != nil && line.hasOrder && line.state == "review" && tx.AccountID == line.row.Request.AccountID &&
		tx.Type == line.key.kind && tx.TransactionDate.In(time.Local).Format(time.DateOnly) == line.key.day &&
		tx.Amount.Cents() == line.key.cents && tx.ImportFingerprint == nil && tx.ToAccountID == nil &&
		!isSystemTransaction(tx) && !isBusinessManagedTransaction(tx) && tx.RecurringID == nil &&
		normalizedTransactionSource(tx) != "import" && normalizedTransactionSource(tx) != "recurring"
}

func (r *billReview) page(offset, limit int) *TransactionImportReconciliation {
	sort.Slice(r.lines, func(i, j int) bool {
		a, b := r.lines[i], r.lines[j]
		if a.needsDecision() != b.needsDecision() {
			return a.needsDecision()
		}
		return a.row.Preview.Row < b.row.Preview.Row
	})
	result := r.summary
	result.Offset = offset
	result.Rows = []TransactionImportReviewRow{}
	start := min(offset, len(r.lines))
	for _, line := range r.lines[start:min(start+limit, len(r.lines))] {
		p := line.row.Preview
		item := TransactionImportReviewRow{Row: p.Row, Type: p.Type, Amount: p.Amount, TransactionDate: p.TransactionDate, Account: p.Account, Remark: line.row.Request.Remark, State: line.state, Matches: []TransactionImportMatch{}}
		add := func(tx *model.Transaction) {
			item.Matches = append(item.Matches, TransactionImportMatch{ID: tx.ID, Account: r.accounts[tx.AccountID].Name, Amount: tx.Amount, TransactionDate: tx.TransactionDate.Format(time.RFC3339Nano), Remark: tx.Remark, Linkable: line.canLink(tx)})
		}
		for _, tx := range r.matches[line.key] {
			add(tx)
		}
		for _, key := range line.merchants {
			for _, tx := range r.matches[key] {
				if tx.Amount.Cents() != line.key.cents {
					add(tx)
				}
			}
		}
		result.Rows = append(result.Rows, item)
	}
	return &result
}

func (r *billReview) decide(input *TransactionImportReconciliationRequest) (map[int]TransactionImportDecision, error) {
	choices := make(map[int]TransactionImportDecision)
	if input != nil {
		if input.Revision != r.summary.Revision {
			return nil, ErrTransactionImportState
		}
		for _, d := range input.Decisions {
			if _, exists := choices[d.Row]; exists {
				return nil, ErrTransactionImportDecision
			}
			choices[d.Row] = d
		}
	}
	linked := make(map[string]bool)
	checked := 0
	for _, line := range r.lines {
		d, ok := choices[line.row.Preview.Row]
		if !ok {
			if line.needsDecision() {
				return nil, ErrTransactionImportDecision
			}
			continue
		}
		checked++
		if !line.needsDecision() && line.state != "new" {
			return nil, ErrTransactionImportDecision
		}
		switch d.Action {
		case "link":
			tx := r.byID[d.TransactionID]
			if !line.canLink(tx) || linked[d.TransactionID] {
				return nil, ErrTransactionImportDecision
			}
			linked[d.TransactionID] = true
			d.linkTime = nextTransactionEditTime(time.Now(), tx.UpdatedAt)
			choices[d.Row] = d
		case "create", "skip":
			if d.TransactionID != "" {
				return nil, ErrTransactionImportDecision
			}
		default:
			return nil, ErrTransactionImportDecision
		}
	}
	if checked != len(choices) {
		return nil, ErrTransactionImportDecision
	}
	return choices, nil
}
