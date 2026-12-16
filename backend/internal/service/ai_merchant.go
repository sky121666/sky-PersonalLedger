package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"gorm.io/gorm/logger"
)

type MerchantPair struct {
	AccountID  string `json:"account_id"`
	CategoryID string `json:"category_id"`
}
type MerchantPreference struct {
	Action, Merchant, Type string
	MerchantPair
}
type MerchantSuggestion struct {
	MerchantPair
	Source string `json:"source"`
	Count  int64  `json:"count"`
}

var ErrMerchantPreference = errors.New("invalid merchant preference")

const merchantLimit = 512
const merchantMuted = "off"

// 3 + 13 base36 digits + separator + 32 hex digits <= 50 bytes.
func merchantKey(uid uint, kind, name string) (string, string) {
	prefix := "mp:" + strconv.FormatUint(uint64(uid), 36) + ":"
	hash := sha256.Sum256([]byte(prefix + kind + "\x00" + name))
	return prefix, prefix + hex.EncodeToString(hash[:16])
}

func merchantDB(db *gorm.DB) *gorm.DB {
	// Even a slow query or failed write must not log the merchant or references.
	return db.Session(&gorm.Session{Logger: logger.Discard})
}

func merchantSetting(db *gorm.DB, key string) (model.SystemSetting, error) {
	var row model.SystemSetting
	err := db.Where(&model.SystemSetting{Key: key}).Limit(1).Find(&row).Error
	return row, err
}

// Start with the indexed owner/direction and return at most two combinations.
// Keep exact equality even on MySQL's case/accent-insensitive collations.
func merchantMatches(db *gorm.DB, uid uint, kind, name string, pair *MerchantPair) (*MerchantSuggestion, error) {
	match := "t.remark = ?"
	if db.Dialector.Name() == "mysql" {
		match = "BINARY t.remark = BINARY ?"
	}
	q := db.Table("transactions AS t").
		Select("t.account_id, t.category_id, a.type AS account_type, COUNT(*) AS n").
		Joins("JOIN accounts AS a ON a.id = t.account_id AND a.user_id = t.user_id AND a.deleted_at IS NULL AND a.is_archived = ? AND a.debt_tracking_mode = ?", false, model.DebtModeLegacy).
		Joins("JOIN categories AS c ON c.id = t.category_id AND c.user_id = t.user_id AND c.deleted_at IS NULL AND c.type = t.type").
		Where("t.user_id = ? AND t.type = ? AND t.deleted_at IS NULL AND t.amount_cents > 0 AND t.to_account_id IS NULL AND t.debt_operation_id IS NULL AND t.lending_id IS NULL AND t.source <> ?", uid, kind, "system").
		Where(match, name)
	if pair != nil {
		q = q.Where("t.account_id = ? AND t.category_id = ?", pair.AccountID, pair.CategoryID)
	}
	var rows []struct {
		MerchantPair
		AccountType string
		N           int64
	}
	if err := q.Group("t.account_id, t.category_id, a.type").Limit(2).Scan(&rows).Error; err != nil {
		return nil, err
	}
	if len(rows) != 1 {
		return nil, nil
	}
	r := rows[0]
	if !adjustableAsset(r.AccountType) || kind == "income" && r.AccountType == "prepaid" || r.AccountID == "" || r.CategoryID == "" {
		return nil, nil
	}
	source := "history"
	if pair != nil {
		if r.MerchantPair != *pair {
			return nil, nil
		}
		source = "remembered"
	} else if r.N < 2 {
		return nil, nil
	}
	return &MerchantSuggestion{MerchantPair: r.MerchantPair, Source: source, Count: r.N}, nil
}

func merchantSuggestion(db *gorm.DB, uid uint, kind, name string) (*MerchantSuggestion, error) {
	if name == "" || uid == 0 {
		return nil, nil
	}
	db = merchantDB(db)
	_, key := merchantKey(uid, kind, name)
	row, err := merchantSetting(db, key)
	if err != nil || row.Value == merchantMuted {
		return nil, err
	}
	if row.ID != 0 {
		var pair MerchantPair
		if json.Unmarshal([]byte(row.Value), &pair) != nil || pair.AccountID == "" || pair.CategoryID == "" {
			return nil, ErrMerchantPreference
		}
		got, err := merchantMatches(db, uid, kind, name, &pair)
		if err != nil || got != nil {
			return got, err
		}
	}
	return merchantMatches(db, uid, kind, name, nil)
}

func (s *AIProviderService) SetMerchantPreference(ctx context.Context, uid uint, in MerchantPreference) error {
	if uid == 0 || in.Type != "expense" && in.Type != "income" || in.Merchant == "" || strings.TrimSpace(in.Merchant) != in.Merchant || !utf8.ValidString(in.Merchant) || utf8.RuneCountInString(in.Merchant) > 80 || strings.IndexFunc(in.Merchant, func(r rune) bool { return !unicode.IsPrint(r) }) >= 0 {
		return ErrMerchantPreference
	}
	switch in.Action {
	case "remember":
		for _, id := range []string{in.AccountID, in.CategoryID} {
			if id == "" || len(id) > 36 || strings.TrimSpace(id) != id {
				return ErrMerchantPreference
			}
		}
	case "forget":
		if in.MerchantPair != (MerchantPair{}) {
			return ErrMerchantPreference
		}
	default:
		return ErrMerchantPreference
	}
	prefix, key := merchantKey(uid, in.Type, in.Merchant)
	return merchantDB(s.repo.DB().WithContext(ctx)).Transaction(func(tx *gorm.DB) error {
		// Serialize quota checks and changes for a single owner.
		if _, err := repository.NewUserRepository(tx).GetByIDForUpdate(uid); err != nil {
			return err
		}
		row, err := merchantSetting(tx, key)
		if err != nil {
			return err
		}
		value := merchantMuted
		if in.Action == "forget" {
			if row.ID == 0 {
				return ErrMerchantPreference
			}
		} else {
			if row.ID == 0 {
				var n int64
				if err := tx.Model(&model.SystemSetting{}).Where(clause.Gte{Column: clause.Column{Name: "key"}, Value: prefix + "0"}).Where(clause.Lt{Column: clause.Column{Name: "key"}, Value: prefix + "g"}).Count(&n).Error; err != nil {
					return err
				}
				if n >= merchantLimit {
					return ErrMerchantPreference
				}
			}
			got, err := merchantMatches(tx, uid, in.Type, in.Merchant, &in.MerchantPair)
			if err != nil {
				return err
			}
			if got == nil {
				return ErrMerchantPreference
			}
			data, err := json.Marshal(got.MerchantPair)
			if err != nil {
				return err
			}
			value = string(data)
		}
		if row.ID == 0 {
			return tx.Create(&model.SystemSetting{Key: key, Value: value}).Error
		}
		if row.Value == value {
			return nil
		}
		return tx.Model(&row).Update("value", value).Error
	})
}
