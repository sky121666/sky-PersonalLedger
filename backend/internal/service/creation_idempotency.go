package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrCreationRequestUnavailable = errors.New("原记录已删除或不可用，本次不会重复创建，请先核对记录")

// Claim the intent in the same transaction as its effects. Operation separates
// account/lending creation and template applications from repayment and manual entries.
func claimCreationRequest(tx *gorm.DB, userID uint, operation, clientKey string, payloadValue any) (string, bool, error) {
	if len(clientKey) == 0 || len(clientKey) > 128 {
		return "", false, ErrInvalidIdempotencyKey
	}
	payload, err := json.Marshal(payloadValue)
	if err != nil {
		return "", false, err
	}
	keyHash, payloadHash := sha256.Sum256([]byte(clientKey)), sha256.Sum256(payload)
	key, fingerprint := hex.EncodeToString(keyHash[:]), hex.EncodeToString(payloadHash[:])
	var existing model.RepaymentRequest
	query := tx.Where("user_id = ? AND operation = ? AND key_hash = ?", userID, operation, key)
	err = query.First(&existing).Error
	if err == nil {
		if existing.PayloadHash != fingerprint {
			return "", false, ErrTransactionIdempotencyConflict
		}
		return existing.TargetID, true, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return "", false, err
	}
	// Concurrent first attempts derive the same target and contend on the
	// existing primary key. This does not deduplicate equal transaction content.
	target := uuid.NewSHA1(uuid.NameSpaceOID, []byte("create:"+operation+":"+strconv.FormatUint(uint64(userID), 10)+":"+key)).String()
	claim := model.RepaymentRequest{UserID: userID, Operation: operation, TargetID: target,
		KeyHash: key, PayloadHash: fingerprint}
	result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&claim)
	if result.Error != nil {
		return "", false, result.Error
	}
	if result.RowsAffected != 0 {
		return target, false, nil
	}
	// A locking read also observes the winner under MySQL REPEATABLE READ.
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		First(&existing, "user_id = ? AND operation = ? AND target_id = ? AND key_hash = ?", userID, operation, target, key).Error; err != nil {
		return "", false, err
	}
	if existing.PayloadHash != fingerprint {
		return "", false, ErrTransactionIdempotencyConflict
	}
	return existing.TargetID, true, nil
}
