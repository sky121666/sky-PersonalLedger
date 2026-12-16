package service

import (
	"encoding/hex"
	"errors"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

const inventoryBackupVersion = "2.6"

// Only backups containing deletion evidence need the newer contract. Existing
// 2.6 backups remain readable and old readers reject 2.7 instead of losing retries.
const inventoryDeletionBackupVersion = "2.7"

func isInventoryBackupVersion(version string) bool {
	return version == inventoryBackupVersion || version == inventoryDeletionBackupVersion
}

// Explicit storage contract: API-hidden ownership and retry evidence are saved,
// while associations and future model fields cannot silently enter backups.
type inventoryBackupData struct {
	Categories  []backupInventoryCategory `json:"inventory_categories"`
	Items       []backupInventoryItem     `json:"inventory_items"`
	Batches     []backupInventoryBatch    `json:"inventory_batches"`
	Requests    []backupInventoryRequest  `json:"inventory_requests"`
	Initialized bool                      `json:"inventory_initialized"`
}
type backupInventoryCategory struct {
	ID         string                     `json:"id"`
	UserID     uint                       `json:"user_id"`
	Name       string                     `json:"name"`
	ParentID   *string                    `json:"parent_id"`
	Kind       string                     `json:"kind"`
	Appearance *model.InventoryAppearance `json:"appearance"`
	SortOrder  int                        `json:"sort_order"`
	Archived   bool                       `json:"archived"`
	Version    uint64                     `json:"version"`
}
type backupInventoryItem struct {
	Barcode     string                     `json:"barcode,omitempty"`
	NeedRestock bool                       `json:"need_restock,omitempty"`
	ID          string                     `json:"id"`
	UserID      uint                       `json:"user_id"`
	Name        string                     `json:"name"`
	Spec        string                     `json:"spec"`
	CategoryID  *string                    `json:"category_id"`
	Appearance  *model.InventoryAppearance `json:"appearance"`
	Archived    bool                       `json:"archived"`
	Version     uint64                     `json:"version"`
	CreatedAt   time.Time                  `json:"created_at"`
	UpdatedAt   time.Time                  `json:"updated_at"`
}
type backupInventoryBatch struct {
	Quantity    *float64 `json:"quantity,omitempty"`
	Unit        string   `json:"unit,omitempty"`
	OpenedOn    string   `json:"opened_on,omitempty"`
	ID          string   `json:"id"`
	UserID      uint     `json:"user_id"`
	ItemID      string   `json:"item_id"`
	Location    string   `json:"location"`
	Status      string   `json:"status"`
	ExpiresOn   string   `json:"expires_on"`
	ConfirmedOn string   `json:"confirmed_on"`
	Version     uint64   `json:"version"`
}
type backupInventoryRequest struct {
	CategoryID  string `json:"category_id"`
	UserID      uint   `json:"user_id"`
	KeyHash     string `json:"key_hash"`
	PayloadHash string `json:"payload_hash"`
	Operation   string `json:"operation"`
	ItemID      string `json:"item_id"`
	BatchID     string `json:"batch_id"`
}

func (c backupInventoryCategory) model(user uint) model.InventoryCategory {
	return model.InventoryCategory{ID: c.ID, UserID: user, Name: c.Name, ParentID: c.ParentID, Kind: c.Kind, Appearance: c.Appearance, SortOrder: c.SortOrder, Archived: c.Archived, Version: c.Version}
}
func (i backupInventoryItem) model(user uint) model.InventoryItem {
	return model.InventoryItem{ID: i.ID, UserID: user, Barcode: i.Barcode, Name: i.Name, Spec: i.Spec, CategoryID: i.CategoryID, Appearance: i.Appearance, Archived: i.Archived, NeedRestock: i.NeedRestock, Version: i.Version, CreatedAt: i.CreatedAt, UpdatedAt: i.UpdatedAt}
}
func (b backupInventoryBatch) model(user uint) model.InventoryBatch {
	return model.InventoryBatch{ID: b.ID, UserID: user, ItemID: b.ItemID, Quantity: normalizedInventoryQuantity(b.Quantity), Unit: b.Unit, OpenedOn: b.OpenedOn, Location: b.Location, Status: b.Status, ExpiresOn: b.ExpiresOn, ConfirmedOn: b.ConfirmedOn, Version: b.Version}
}
func (r backupInventoryRequest) model(user uint) model.InventoryRequest {
	return model.InventoryRequest{UserID: user, KeyHash: r.KeyHash, PayloadHash: r.PayloadHash, Operation: r.Operation, CategoryID: r.CategoryID, ItemID: r.ItemID, BatchID: r.BatchID}
}
func captureInventoryBackup(tx *gorm.DB, user uint, b *FullBackupData) error {
	var cats []model.InventoryCategory
	var items []model.InventoryItem
	var batches []model.InventoryBatch
	var requests []model.InventoryRequest
	var states []model.InventoryState
	for _, rows := range []any{&cats, &items, &batches, &requests, &states} {
		if e := tx.Where("user_id = ?", user).Find(rows).Error; e != nil {
			return e
		}
	}
	// Users who have never used inventory retain the existing financial format.
	// Once initialized, even an empty inventory is an authoritative 2.6 snapshot.
	if len(cats)+len(items)+len(batches)+len(requests)+len(states) == 0 {
		return nil
	}
	v := &inventoryBackupData{Categories: []backupInventoryCategory{}, Items: []backupInventoryItem{}, Batches: []backupInventoryBatch{}, Requests: []backupInventoryRequest{}}
	for _, c := range cats {
		v.Categories = append(v.Categories, backupInventoryCategory{c.ID, c.UserID, c.Name, c.ParentID, c.Kind, c.Appearance, c.SortOrder, c.Archived, c.Version})
	}
	for _, i := range items {
		v.Items = append(v.Items, backupInventoryItem{ID: i.ID, UserID: i.UserID, Barcode: i.Barcode, Name: i.Name, Spec: i.Spec, CategoryID: i.CategoryID, Appearance: i.Appearance, Archived: i.Archived, NeedRestock: i.NeedRestock, Version: i.Version, CreatedAt: i.CreatedAt, UpdatedAt: i.UpdatedAt})
	}
	for _, x := range batches {
		v.Batches = append(v.Batches, backupInventoryBatch{ID: x.ID, UserID: x.UserID, ItemID: x.ItemID, Location: x.Location, Status: x.Status, ExpiresOn: x.ExpiresOn, ConfirmedOn: x.ConfirmedOn, Version: x.Version, Quantity: x.Quantity, Unit: x.Unit, OpenedOn: x.OpenedOn})
	}
	for _, r := range requests {
		v.Requests = append(v.Requests, backupInventoryRequest{r.CategoryID, r.UserID, r.KeyHash, r.PayloadHash, r.Operation, r.ItemID, r.BatchID})
	}
	if len(states) > 0 {
		v.Initialized = states[0].Initialized
	}
	b.Inventory = v
	b.Version = inventoryBackupVersion
	for _, r := range requests {
		if r.Operation == "category_deleted" {
			b.Version = inventoryDeletionBackupVersion
			break
		}
	}
	return validateInventoryBackup(b)
}
func validateInventoryBackup(b *FullBackupData) error {
	fail := func() error { return invalidBackupOwnership(errors.New("invalid inventory backup graph or ownership")) }
	if b.Inventory == nil {
		if isInventoryBackupVersion(b.Version) {
			return fail()
		}
		return nil
	}
	v := b.Inventory
	if (!isInventoryBackupVersion(b.Version) && !hasBackupImportEvidence(b.Version)) || b.SourceUserID == 0 || v.Categories == nil || v.Items == nil || v.Batches == nil || v.Requests == nil {
		return fail()
	}
	validVersion := func(x uint64) bool { return x > 0 && x < 9007199254740991 }
	cats := map[string]bool{}
	rows := []model.InventoryCategory{}
	for _, c := range v.Categories {
		if !validInventoryID(c.ID) || cats[c.ID] || c.UserID != b.SourceUserID || !validVersion(c.Version) || !validInventoryCategory(InventoryCategoryInput{c.Name, c.ParentID, c.Kind, c.Appearance, c.SortOrder}) {
			return fail()
		}
		cats[c.ID] = true
		rows = append(rows, c.model(c.UserID))
	}
	if validateInventoryCategoryGraph(rows) != nil {
		return fail()
	}
	items := map[string]bool{}
	for _, i := range v.Items {
		if !inventoryText(i.Barcode, 64, false) || !validInventoryID(i.ID) || items[i.ID] || i.UserID != b.SourceUserID || !validVersion(i.Version) || !validInventoryItem(InventoryItemInput{Name: i.Name, Spec: i.Spec, CategoryID: i.CategoryID, Appearance: i.Appearance}) || (i.CategoryID != nil && !cats[*i.CategoryID]) || i.CreatedAt.IsZero() || i.UpdatedAt.IsZero() || i.UpdatedAt.Before(i.CreatedAt) {
			return fail()
		}
		items[i.ID] = true
	}
	batches := map[string]backupInventoryBatch{}
	counts := map[string]int{}
	for _, x := range v.Batches {
		if _, exists := batches[x.ID]; exists {
			return fail()
		}
		if !validInventoryID(x.ID) || x.UserID != b.SourceUserID || !items[x.ItemID] || !validVersion(x.Version) || !inventoryText(x.Unit, 20, false) || !validInventoryDate(x.OpenedOn, true) || !validInventoryBatch(InventoryBatchInput{Location: x.Location, Status: x.Status, ExpiresOn: x.ExpiresOn, Quantity: OptionalInventoryQuantity{Set: true, Value: x.Quantity}}) || !validInventoryDate(x.ConfirmedOn, false) {
			return fail()
		}
		batches[x.ID] = x
		counts[x.ItemID]++
	}
	for id := range items {
		if counts[id] == 0 {
			return fail()
		}
	}
	hashes := map[string]bool{}
	batchRequests := map[string]int{}
	itemRequests := map[string]int{}
	for _, r := range v.Requests {
		key, e1 := hex.DecodeString(r.KeyHash)
		payload, e2 := hex.DecodeString(r.PayloadHash)
		if r.UserID != b.SourceUserID || e1 != nil || e2 != nil || len(key) != 32 || len(payload) != 32 || hex.EncodeToString(key) != r.KeyHash || hex.EncodeToString(payload) != r.PayloadHash || hashes[r.KeyHash] {
			return fail()
		}
		switch r.Operation {
		case "category":
			if r.ItemID != "" || r.BatchID != "" || !cats[r.CategoryID] {
				return fail()
			}
		case "category_deleted":
			if (b.Version != inventoryDeletionBackupVersion && !hasBackupImportEvidence(b.Version)) || r.ItemID != "" || r.BatchID != "" || !validInventoryID(r.CategoryID) || cats[r.CategoryID] {
				return fail()
			}
		case "item", "batch":
			batchRequests[r.BatchID]++
			if r.Operation == "item" {
				itemRequests[r.ItemID]++
			}
			if r.CategoryID != "" || !items[r.ItemID] || batches[r.BatchID].ItemID != r.ItemID {
				return fail()
			}
		default:
			return fail()
		}
		hashes[r.KeyHash] = true
	}
	for id := range batches {
		if batchRequests[id] != 1 {
			return fail()
		}
	}
	for id := range items {
		if itemRequests[id] != 1 {
			return fail()
		}
	}
	return nil
}
func restoreInventoryBackupTx(tx *gorm.DB, user uint, b *FullBackupData) error {
	if b.Inventory == nil {
		return nil
	} // Legacy backups must not touch inventory.
	v := b.Inventory
	for _, check := range []struct {
		table string
		ids   []string
	}{
		{"inventory_categories", inventoryCategoryBackupIDs(v.Categories)},
		{"inventory_items", inventoryItemBackupIDs(v.Items)},
		{"inventory_batches", inventoryBatchBackupIDs(v.Batches)},
	} {
		if e := rejectOtherOwnerReferences(tx, check.table, user, check.ids); e != nil {
			return e
		}
	}
	for _, row := range []any{&model.InventoryRequest{}, &model.InventoryBatch{}, &model.InventoryItem{}, &model.InventoryCategory{}, &model.InventoryState{}} {
		if e := tx.Where("user_id = ?", user).Delete(row).Error; e != nil {
			return e
		}
	}
	for _, c := range v.Categories {
		row := c.model(user)
		if e := tx.Create(&row).Error; e != nil {
			return e
		}
	}
	for _, i := range v.Items {
		row := i.model(user)
		if e := tx.Create(&row).Error; e != nil {
			return e
		}
	}
	for _, x := range v.Batches {
		row := x.model(user)
		if e := tx.Create(&row).Error; e != nil {
			return e
		}
	}
	for _, r := range v.Requests {
		row := r.model(user)
		if e := tx.Create(&row).Error; e != nil {
			return e
		}
	}
	return tx.Create(&model.InventoryState{UserID: user, Initialized: v.Initialized}).Error
}
func inventoryCategoryBackupIDs(rows []backupInventoryCategory) []string {
	ids := make([]string, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.ID)
	}
	return ids
}
func inventoryItemBackupIDs(rows []backupInventoryItem) []string {
	ids := make([]string, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.ID)
	}
	return ids
}
func inventoryBatchBackupIDs(rows []backupInventoryBatch) []string {
	ids := make([]string, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.ID)
	}
	return ids
}

// Inventory writers and replace restores share the same SQLite serialization
// and server user lock, so restore cannot interleave an inventory write.
func inventoryRestoreTransaction(db *gorm.DB, fn func(*gorm.DB) error) error {
	return repository.FinanceWriteTransaction(db, fn)
}
