package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

var ErrInventoryInvalid = errors.New("invalid inventory request")
var ErrInventoryNotFound = errors.New("inventory record not found")
var ErrInventoryCategoryInUse = errors.New("inventory category is referenced")
var ErrInventoryConflict = errors.New("inventory version or request payload conflict")

type InventoryService struct{ db *gorm.DB }

func NewInventoryService(db *gorm.DB) *InventoryService { return &InventoryService{db: db} }

type InventorySnapshot struct {
	Categories []model.InventoryCategory `json:"categories"`
	Items      []model.InventoryItem     `json:"items"`
}
type InventoryItemInput struct {
	Barcode     *string                    `json:"barcode,omitempty"`
	NeedRestock *bool                      `json:"need_restock,omitempty"`
	Name        string                     `json:"name"`
	Spec        string                     `json:"spec"`
	CategoryID  *string                    `json:"category_id"`
	Appearance  *model.InventoryAppearance `json:"appearance"`
}
type OptionalInventoryQuantity struct {
	Set   bool
	Value *float64
}

func (q *OptionalInventoryQuantity) UnmarshalJSON(data []byte) error {
	var value *float64
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	*q = OptionalInventoryQuantity{Set: true, Value: value}
	return nil
}

func (q OptionalInventoryQuantity) MarshalJSON() ([]byte, error) { return json.Marshal(q.Value) }

// Preserve the original request hash for clients that omit quantity.
func (q OptionalInventoryQuantity) IsZero() bool { return !q.Set }

func validInventoryQuantity(v *float64) bool {
	if v == nil {
		return true
	}
	scaled := *v * 100
	return !math.IsNaN(*v) && !math.IsInf(*v, 0) && *v > 0 && *v <= 1000000 && math.Round(scaled) > 0 && math.Abs(scaled-math.Round(scaled)) < 1e-6
}

func normalizedInventoryQuantity(v *float64) *float64 {
	if v == nil {
		return nil
	}
	n := math.Round(*v*100) / 100
	return &n
}

func inventoryOptionalText(v *string, fallback string) string {
	if v == nil {
		return fallback
	}
	return strings.TrimSpace(*v)
}

type InventoryBatchInput struct {
	Quantity  OptionalInventoryQuantity `json:"quantity,omitempty,omitzero"`
	Unit      *string                   `json:"unit,omitempty"`
	OpenedOn  *string                   `json:"opened_on,omitempty"`
	Location  string                    `json:"location"`
	Status    string                    `json:"status"`
	ExpiresOn string                    `json:"expires_on"`
}
type CreateInventoryItemRequest struct {
	InventoryItemInput
	Batch     InventoryBatchInput `json:"batch"`
	RequestID string              `json:"request_id"`
}
type UpdateInventoryItemRequest struct {
	InventoryItemInput
	Archived bool   `json:"archived"`
	Version  uint64 `json:"version"`
}
type CreateInventoryBatchRequest struct {
	InventoryBatchInput
	RequestID string `json:"request_id"`
}
type UpdateInventoryBatchRequest struct {
	InventoryBatchInput
	Version uint64 `json:"version"`
}
type InventoryCategoryInput struct {
	Name       string                     `json:"name"`
	ParentID   *string                    `json:"parent_id"`
	Kind       string                     `json:"kind"`
	Appearance *model.InventoryAppearance `json:"appearance"`
	SortOrder  int                        `json:"sort_order"`
}
type CreateInventoryCategoryRequest struct {
	InventoryCategoryInput
	RequestID string `json:"request_id"`
}

type UpdateInventoryCategoryRequest struct {
	InventoryCategoryInput
	Archived bool   `json:"archived"`
	Version  uint64 `json:"version"`
}

func inventoryText(v string, max int, required bool) bool {
	if !utf8.ValidString(v) || utf8.RuneCountInString(v) > max || (required && strings.TrimSpace(v) == "") {
		return false
	}
	for _, r := range v {
		if unicode.IsControl(r) {
			return false
		}
	}
	return true
}

var inventoryColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
var inventoryIconID = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:-[a-z0-9]+)*$`)

func validInventoryAppearance(a *model.InventoryAppearance) bool {
	if a == nil {
		return true
	}
	if !inventoryColor.MatchString(a.Color) {
		return false
	}
	if a.Kind == "icon" {
		return len(a.Value) <= 120 && inventoryIconID.MatchString(a.Value)
	}
	if a.Kind != "emoji" || !inventoryText(a.Value, 16, true) {
		return false
	}
	// Restrict to pictographic emoji, modifiers, variation selectors and joiners;
	// reject arbitrary text/URLs, orphan modifiers and incomplete joiner sequences.
	rs := []rune(a.Value)
	base := false
	join := false
	for i, r := range rs {
		if r == 0xFE0F || (r >= 0x1F3FB && r <= 0x1F3FF) {
			if !base || join {
				return false
			}
			continue
		}
		if r == 0x200D {
			if !base || join || i == len(rs)-1 {
				return false
			}
			join = true
			continue
		}
		if !((r >= 0x1F300 && r <= 0x1FAFF) || (r >= 0x2600 && r <= 0x27BF) || (r >= 0x1F1E6 && r <= 0x1F1FF)) {
			return false
		}
		if base && !join { // only a regional indicator pair is an unjoined sequence
			if !(len(rs) == 2 && rs[0] >= 0x1F1E6 && rs[0] <= 0x1F1FF && r >= 0x1F1E6 && r <= 0x1F1FF) {
				return false
			}
		}
		base = true
		join = false
	}
	return base && !join
}
func validInventoryDate(v string, empty bool) bool {
	if v == "" {
		return empty
	}
	if len(v) != 10 || v < "0001-01-01" {
		return false
	}
	d, e := time.Parse("2006-01-02", v)
	return e == nil && d.Format("2006-01-02") == v
}
func validInventoryItem(r InventoryItemInput) bool {
	return inventoryText(inventoryOptionalText(r.Barcode, ""), 64, false) && inventoryText(r.Name, 200, true) && inventoryText(r.Spec, 200, false) && validInventoryAppearance(r.Appearance) && (r.CategoryID == nil || validInventoryID(*r.CategoryID))
}
func validInventoryID(s string) bool { _, e := uuid.Parse(s); return e == nil && len(s) == 36 }
func validInventoryBatch(r InventoryBatchInput) bool {
	return validInventoryQuantity(r.Quantity.Value) && inventoryText(inventoryOptionalText(r.Unit, ""), 20, false) && validInventoryDate(inventoryOptionalText(r.OpenedOn, ""), true) && inventoryText(r.Location, 100, false) && validInventoryDate(r.ExpiresOn, true) && (r.Status == "have" || r.Status == "low" || r.Status == "none" || r.Status == "unknown")
}
func validInventoryCategory(r InventoryCategoryInput) bool {
	return inventoryText(r.Name, 100, true) && validInventoryAppearance(r.Appearance) && r.SortOrder >= 0 && r.SortOrder <= 1000000 && (r.ParentID == nil || validInventoryID(*r.ParentID)) && inventoryKinds[r.Kind]
}

var inventoryKinds = map[string]bool{"food": true, "daily": true, "maternal": true, "medicine": true, "durable": true, "pet": true, "other": true}

func (s *InventoryService) write(user uint, fn func(*gorm.DB) error) error {
	return repository.FinanceWriteTransaction(s.db, func(tx *gorm.DB) error {
		if _, e := repository.NewUserRepository(tx).GetByIDForUpdate(user); e != nil {
			return e
		}
		return fn(tx)
	})
}
func inventorySnapshotTx(tx *gorm.DB, user uint) (*InventorySnapshot, error) {
	out := &InventorySnapshot{Categories: []model.InventoryCategory{}, Items: []model.InventoryItem{}}
	if e := tx.Where("user_id = ?", user).Order("sort_order, id").Find(&out.Categories).Error; e != nil {
		return nil, e
	}
	if e := tx.Where("user_id = ?", user).Order("created_at, id").Find(&out.Items).Error; e != nil {
		return nil, e
	}
	var batches []model.InventoryBatch
	if e := tx.Where("user_id = ?", user).Order("id").Find(&batches).Error; e != nil {
		return nil, e
	}
	byItem := map[string][]model.InventoryBatch{}
	for _, b := range batches {
		byItem[b.ItemID] = append(byItem[b.ItemID], b)
	}
	for i := range out.Items {
		out.Items[i].Batches = byItem[out.Items[i].ID]
		if out.Items[i].Batches == nil {
			out.Items[i].Batches = []model.InventoryBatch{}
		}
	}
	return out, nil
}
func (s *InventoryService) List(user uint) (out *InventorySnapshot, err error) {
	err = withConsistentReadSnapshot(s.db, func(tx *gorm.DB) error { out, err = inventorySnapshotTx(tx, user); return err })
	return
}
func inventoryItemTx(tx *gorm.DB, user uint, id string) (*model.InventoryItem, error) {
	var out model.InventoryItem
	if e := tx.First(&out, "user_id = ? AND id = ?", user, id).Error; e != nil {
		if errors.Is(e, gorm.ErrRecordNotFound) {
			return nil, ErrInventoryNotFound
		}
		return nil, e
	}
	out.Batches = []model.InventoryBatch{}
	if e := tx.Where("user_id = ? AND item_id = ?", user, id).Order("id").Find(&out.Batches).Error; e != nil {
		return nil, e
	}
	return &out, nil
}
func inventoryCategoryReference(tx *gorm.DB, user uint, id *string) error {
	if id == nil {
		return nil
	}
	var n int64
	if e := tx.Model(&model.InventoryCategory{}).Where("user_id = ? AND id = ?", user, *id).Count(&n).Error; e != nil {
		return e
	}
	if n != 1 {
		return ErrInventoryInvalid
	}
	return nil
}
func (s *InventoryService) Initialize(user uint) (out *InventorySnapshot, err error) {
	err = s.write(user, func(tx *gorm.DB) error {
		var state model.InventoryState
		e := tx.First(&state, "user_id = ?", user).Error
		if e != nil && !errors.Is(e, gorm.ErrRecordNotFound) {
			return e
		}
		if !state.Initialized {
			ids := map[string]string{}
			for _, d := range inventoryDefaults {
				ids[d.Key] = uuid.NewString()
			}
			for i, d := range inventoryDefaults {
				var parent *string
				if d.Parent != "" {
					v := ids[d.Parent]
					parent = &v
				}
				c := model.InventoryCategory{ID: ids[d.Key], UserID: user, Name: d.Name, ParentID: parent, Kind: d.Kind, Appearance: &model.InventoryAppearance{Kind: "icon", Value: "mdi:" + d.Icon, Color: "#2563eb"}, SortOrder: i, Version: 1}
				if e := tx.Create(&c).Error; e != nil {
					return e
				}
			}
			if e := tx.Save(&model.InventoryState{UserID: user, Initialized: true}).Error; e != nil {
				return e
			}
		}
		out, e = inventorySnapshotTx(tx, user)
		return e
	})
	return
}
func (s *InventoryService) create(user uint, op, target, key string, payload any, build func(*gorm.DB) (*model.InventoryItem, string, error)) (out *model.InventoryItem, err error) {
	if !inventoryText(key, 128, true) {
		return nil, ErrInventoryInvalid
	}
	raw, e := json.Marshal(payload)
	if e != nil {
		return nil, e
	}
	ks := sha256.Sum256([]byte(op + "\x00" + target + "\x00" + key))
	ps := sha256.Sum256(raw)
	kh, ph := hex.EncodeToString(ks[:]), hex.EncodeToString(ps[:])
	err = s.write(user, func(tx *gorm.DB) error {
		var saved model.InventoryRequest
		e := tx.First(&saved, "user_id = ? AND key_hash = ?", user, kh).Error
		if e == nil {
			if saved.PayloadHash != ph {
				return ErrInventoryConflict
			}
			out, e = inventoryItemTx(tx, user, saved.ItemID)
			return e
		}
		if !errors.Is(e, gorm.ErrRecordNotFound) {
			return e
		}
		var batchID string
		out, batchID, e = build(tx)
		if e != nil {
			return e
		}
		return tx.Create(&model.InventoryRequest{UserID: user, KeyHash: kh, PayloadHash: ph, Operation: op, ItemID: out.ID, BatchID: batchID}).Error
	})
	return
}
func insertInventoryBatch(tx *gorm.DB, user uint, id string, r InventoryBatchInput) (string, error) {
	b := model.InventoryBatch{Unit: inventoryOptionalText(r.Unit, ""), OpenedOn: inventoryOptionalText(r.OpenedOn, ""), ID: uuid.NewString(), UserID: user, ItemID: id, Location: r.Location, Status: r.Status, ExpiresOn: r.ExpiresOn, ConfirmedOn: time.Now().Format("2006-01-02"), Version: 1}
	if r.Quantity.Set {
		b.Quantity = normalizedInventoryQuantity(r.Quantity.Value)
	}
	return b.ID, tx.Create(&b).Error
}
func (s *InventoryService) CreateItem(user uint, r CreateInventoryItemRequest) (*model.InventoryItem, error) {
	if !validInventoryItem(r.InventoryItemInput) || !validInventoryBatch(r.Batch) {
		return nil, ErrInventoryInvalid
	}
	return s.create(user, "item", "", r.RequestID, r, func(tx *gorm.DB) (*model.InventoryItem, string, error) {
		if e := inventoryCategoryReference(tx, user, r.CategoryID); e != nil {
			return nil, "", e
		}
		it := model.InventoryItem{Barcode: inventoryOptionalText(r.Barcode, ""), NeedRestock: r.NeedRestock != nil && *r.NeedRestock, ID: uuid.NewString(), UserID: user, Name: r.Name, Spec: r.Spec, CategoryID: r.CategoryID, Appearance: r.Appearance, Version: 1}
		if e := tx.Create(&it).Error; e != nil {
			return nil, "", e
		}
		bid, e := insertInventoryBatch(tx, user, it.ID, r.Batch)
		if e != nil {
			return nil, "", e
		}
		out, e := inventoryItemTx(tx, user, it.ID)
		return out, bid, e
	})
}

func updateInventoryBatchParent(tx *gorm.DB, item *model.InventoryItem, restocked bool) error {
	q := tx.Model(&model.InventoryItem{}).Where("user_id = ? AND id = ?", item.UserID, item.ID)
	now := time.Now()
	if !restocked || !item.NeedRestock {
		return q.Update("updated_at", now).Error
	}
	result := q.Where("version = ?", item.Version).Updates(map[string]any{"need_restock": false, "version": item.Version + 1, "updated_at": now})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrInventoryConflict
	}
	return nil
}

func (s *InventoryService) AddBatch(user uint, id string, r CreateInventoryBatchRequest) (*model.InventoryItem, error) {
	if !validInventoryBatch(r.InventoryBatchInput) {
		return nil, ErrInventoryInvalid
	}
	return s.create(user, "batch", id, r.RequestID, r, func(tx *gorm.DB) (*model.InventoryItem, string, error) {
		item, e := inventoryItemTx(tx, user, id)
		if e != nil {
			return nil, "", e
		}
		bid, e := insertInventoryBatch(tx, user, id, r.InventoryBatchInput)
		if e != nil {
			return nil, "", e
		}
		if e := updateInventoryBatchParent(tx, item, r.Status == "have"); e != nil {
			return nil, "", e
		}
		out, e := inventoryItemTx(tx, user, id)
		return out, bid, e
	})
}
func (s *InventoryService) UpdateItem(user uint, id string, r UpdateInventoryItemRequest) (out *model.InventoryItem, err error) {
	if !validInventoryItem(r.InventoryItemInput) || r.Version == 0 || r.Version >= 9007199254740991 {
		return nil, ErrInventoryInvalid
	}
	err = s.write(user, func(tx *gorm.DB) error {
		old, e := inventoryItemTx(tx, user, id)
		if e != nil {
			return e
		}
		if old.Version != r.Version {
			return ErrInventoryConflict
		}
		if e := inventoryCategoryReference(tx, user, r.CategoryID); e != nil {
			return e
		}
		old.Name = r.Name
		old.Spec = r.Spec
		old.Barcode = inventoryOptionalText(r.Barcode, old.Barcode)
		old.CategoryID = r.CategoryID
		old.Appearance = r.Appearance
		old.Archived = r.Archived
		if r.NeedRestock != nil {
			old.NeedRestock = *r.NeedRestock
		}
		old.Version++
		result := tx.Model(&model.InventoryItem{}).Where("id = ? AND user_id = ? AND version = ?", id, user, r.Version).Select("name", "spec", "barcode", "category_id", "appearance", "archived", "need_restock", "version", "updated_at").Updates(old)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrInventoryConflict
		}
		out, e = inventoryItemTx(tx, user, id)
		return e
	})
	return
}
func (s *InventoryService) UpdateBatch(user uint, id, bid string, r UpdateInventoryBatchRequest) (out *model.InventoryItem, err error) {
	if !validInventoryBatch(r.InventoryBatchInput) || r.Version == 0 || r.Version >= 9007199254740991 {
		return nil, ErrInventoryInvalid
	}
	err = s.write(user, func(tx *gorm.DB) error {
		item, e := inventoryItemTx(tx, user, id)
		if e != nil {
			return e
		}
		var b model.InventoryBatch
		if e := tx.First(&b, "user_id = ? AND item_id = ? AND id = ?", user, id, bid).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return ErrInventoryNotFound
			}
			return e
		}
		if b.Version != r.Version {
			return ErrInventoryConflict
		}
		if r.Quantity.Set {
			b.Quantity = normalizedInventoryQuantity(r.Quantity.Value)
		}
		result := tx.Model(&model.InventoryBatch{}).Where("user_id = ? AND id = ? AND version = ?", user, bid, r.Version).Updates(map[string]any{"quantity": b.Quantity, "unit": inventoryOptionalText(r.Unit, b.Unit), "opened_on": inventoryOptionalText(r.OpenedOn, b.OpenedOn), "location": r.Location, "status": r.Status, "expires_on": r.ExpiresOn, "confirmed_on": time.Now().Format("2006-01-02"), "version": r.Version + 1})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrInventoryConflict
		}
		if e := updateInventoryBatchParent(tx, item, b.Status != "have" && r.Status == "have"); e != nil {
			return e
		}
		out, e = inventoryItemTx(tx, user, id)
		return e
	})
	return
}
func validateInventoryCategoryGraph(rows []model.InventoryCategory) error {
	byID := map[string]model.InventoryCategory{}
	for _, c := range rows {
		byID[c.ID] = c
	}
	for _, c := range rows {
		if c.ParentID != nil {
			p, ok := byID[*c.ParentID]
			if !ok || p.ParentID != nil || p.ID == c.ID || p.Kind != c.Kind {
				return ErrInventoryInvalid
			}
		}
	}
	return nil
}
func (s *InventoryService) saveCategory(user uint, id string, r InventoryCategoryInput, archived bool, version uint64) (out *model.InventoryCategory, err error) {
	if !validInventoryCategory(r) || (id != "" && (version == 0 || version >= 9007199254740991)) {
		return nil, ErrInventoryInvalid
	}
	err = s.write(user, func(tx *gorm.DB) error {
		var e error
		out, e = saveInventoryCategoryTx(tx, user, id, r, archived, version)
		return e
	})
	return
}
func saveInventoryCategoryTx(tx *gorm.DB, user uint, id string, r InventoryCategoryInput, archived bool, version uint64) (out *model.InventoryCategory, err error) {
	err = func() error {
		var rows []model.InventoryCategory
		if e := tx.Where("user_id = ?", user).Find(&rows).Error; e != nil {
			return e
		}
		c := model.InventoryCategory{ID: id, UserID: user, Name: r.Name, ParentID: r.ParentID, Kind: r.Kind, Appearance: r.Appearance, SortOrder: r.SortOrder, Archived: archived, Version: version + 1}
		if id == "" {
			c.ID = uuid.NewString()
			rows = append(rows, c)
		} else {
			found := false
			for i, old := range rows {
				if old.ID == id {
					found = true
					if old.Version != version {
						return ErrInventoryConflict
					}
					rows[i] = c
				}
			}
			if !found {
				return ErrInventoryNotFound
			}
		}
		if e := validateInventoryCategoryGraph(rows); e != nil {
			return e
		}
		if id == "" {
			if e := tx.Create(&c).Error; e != nil {
				return e
			}
		} else {
			result := tx.Model(&model.InventoryCategory{}).Where("id = ? AND user_id = ? AND version = ?", id, user, version).Select("name", "parent_id", "kind", "appearance", "sort_order", "archived", "version").Updates(&c)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrInventoryConflict
			}
		}
		out = &c
		return nil
	}()
	return
}
func (s *InventoryService) CreateCategory(user uint, r CreateInventoryCategoryRequest) (out *model.InventoryCategory, err error) {
	if !validInventoryCategory(r.InventoryCategoryInput) || !inventoryText(r.RequestID, 128, true) {
		return nil, ErrInventoryInvalid
	}
	raw, e := json.Marshal(r)
	if e != nil {
		return nil, e
	}
	key := sha256.Sum256([]byte("category\x00\x00" + r.RequestID))
	payload := sha256.Sum256(raw)
	kh, ph := hex.EncodeToString(key[:]), hex.EncodeToString(payload[:])
	err = s.write(user, func(tx *gorm.DB) error {
		var existing model.InventoryRequest
		e := tx.First(&existing, "user_id = ? AND key_hash = ?", user, kh).Error
		if e == nil {
			if existing.PayloadHash != ph {
				return ErrInventoryConflict
			}
			if existing.Operation == "category_deleted" {
				return ErrInventoryNotFound
			}
			var c model.InventoryCategory
			if e := tx.First(&c, "user_id = ? AND id = ?", user, existing.CategoryID).Error; e != nil {
				return e
			}
			out = &c
			return nil
		}
		if !errors.Is(e, gorm.ErrRecordNotFound) {
			return e
		}
		out, e = saveInventoryCategoryTx(tx, user, "", r.InventoryCategoryInput, false, 0)
		if e != nil {
			return e
		}
		return tx.Create(&model.InventoryRequest{UserID: user, KeyHash: kh, PayloadHash: ph, Operation: "category", CategoryID: out.ID}).Error
	})
	return
}
func (s *InventoryService) UpdateCategory(user uint, id string, r UpdateInventoryCategoryRequest) (*model.InventoryCategory, error) {
	return s.saveCategory(user, id, r.InventoryCategoryInput, r.Archived, r.Version)
}

// Delete only unused categories; archived references are still real references.
// Keep create-request tombstones so delayed retries cannot recreate a deletion.
func (s *InventoryService) DeleteCategory(user uint, id string, version uint64) error {
	if !validInventoryID(id) || version == 0 || version >= 9007199254740991 {
		return ErrInventoryInvalid
	}
	return s.write(user, func(tx *gorm.DB) error {
		var c model.InventoryCategory
		if e := tx.First(&c, "user_id = ? AND id = ?", user, id).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return ErrInventoryNotFound
			}
			return e
		}
		if c.Version != version {
			return ErrInventoryConflict
		}
		var items, children int64
		if e := tx.Model(&model.InventoryItem{}).Where("user_id = ? AND category_id = ?", user, id).Count(&items).Error; e != nil {
			return e
		}
		if e := tx.Model(&model.InventoryCategory{}).Where("user_id = ? AND parent_id = ?", user, id).Count(&children).Error; e != nil {
			return e
		}
		if items > 0 || children > 0 {
			return ErrInventoryCategoryInUse
		}
		if e := tx.Model(&model.InventoryRequest{}).Where("user_id = ? AND category_id = ? AND operation = ?", user, id, "category").Update("operation", "category_deleted").Error; e != nil {
			return e
		}
		result := tx.Where("user_id = ? AND id = ? AND version = ?", user, id, version).Delete(&model.InventoryCategory{})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrInventoryConflict
		}
		return nil
	})
}
