package service

import (
	"encoding/json"
	"errors"
	"math"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func inventoryFixture(t *testing.T) (*gorm.DB, *InventoryService, *BackupService, uint) {
	t.Helper()
	db, e := database.Init(filepath.Join(t.TempDir(), "inventory.db"))
	if e != nil {
		t.Fatal(e)
	}
	sql, _ := db.DB()
	t.Cleanup(func() { _ = sql.Close() })
	repos := repository.NewRepositories(db)
	u := model.User{Username: "inventory-owner", PasswordHash: "hash"}
	if e := repos.User.Create(&u); e != nil {
		t.Fatal(e)
	}
	b := NewBackupService(db, repos.Account, repos.Category, repos.Transaction, repos.Budget, repos.Reminder, repos.Lending, repos.Template, repos.Notification, repos.Tag, repos.User, repos.FamilyMember, repos.AIReport)
	return db, NewInventoryService(db), b, u.ID
}
func inventorySeedItem(t *testing.T, s *InventoryService, u uint) (*model.InventoryItem, CreateInventoryItemRequest) {
	t.Helper()
	snap, e := s.Initialize(u)
	if e != nil {
		t.Fatal(e)
	}
	r := CreateInventoryItemRequest{InventoryItemInput: InventoryItemInput{Name: "牛奶", Spec: "250ml", CategoryID: &snap.Categories[0].ID}, Batch: InventoryBatchInput{Location: "冷藏", Status: "have", ExpiresOn: "2020-01-01"}, RequestID: "create-milk"}
	item, e := s.CreateItem(u, r)
	if e != nil {
		t.Fatal(e)
	}
	return item, r
}
func TestInventoryBackupRoundTripAndLegacyPreservation(t *testing.T) {
	db, s, b, u := inventoryFixture(t)
	item, req := inventorySeedItem(t, s, u)
	acc := model.Account{ID: "finance-fixture", UserID: u, Name: "cash", Type: "cash", InitialBalance: 123, CurrentBalance: 123}
	if e := db.Create(&acc).Error; e != nil {
		t.Fatal(e)
	}
	saved, e := b.CreateBackup(u)
	if e != nil {
		t.Fatal(e)
	}
	raw, e := json.Marshal(saved)
	if e != nil {
		t.Fatal(e)
	}
	var wire map[string]json.RawMessage
	_ = json.Unmarshal(raw, &wire)
	if len(wire["inventory_requests"]) == 0 || len(wire["inventory_batches"]) == 0 {
		t.Fatalf("backup omitted inventory facts/requests: %s", raw)
	}
	if string(wire["version"]) != `"2.8"` {
		t.Fatalf("inventory backup version=%s", wire["version"])
	}
	before, e := s.List(u)
	if e != nil {
		t.Fatal(e)
	}
	if _, e := s.UpdateBatch(u, item.ID, item.Batches[0].ID, UpdateInventoryBatchRequest{InventoryBatchInput: InventoryBatchInput{Status: "none"}, Version: 1}); e != nil {
		t.Fatal(e)
	}
	legacy26 := *saved
	legacy26.Version = "2.6"
	if e := b.RestoreBackup(u, writeBackupFile(t, &legacy26)); e != nil {
		t.Fatalf("restore legacy inventory 2.6: %v", e)
	}
	for i := 0; i < 2; i++ {
		if e := b.RestoreBackup(u, writeRawBackupFile(t, raw)); e != nil {
			t.Fatal(e)
		}
	}
	after, e := s.List(u)
	if e != nil || !reflect.DeepEqual(before, after) {
		t.Fatalf("facts not restored: %v\n%#v\n%#v", e, before, after)
	}
	retry, e := s.CreateItem(u, req)
	if e != nil || retry.ID != item.ID {
		t.Fatalf("retry after restore duplicated: %#v %v", retry, e)
	}
	req.Spec = "500ml"
	if _, e := s.CreateItem(u, req); !errors.Is(e, ErrInventoryConflict) {
		t.Fatalf("payload mismatch after restore=%v", e)
	}
	var actual model.Account
	if e := db.First(&actual, "id = ?", acc.ID).Error; e != nil || actual.CurrentBalance != 123 {
		t.Fatalf("finance changed: %v %#v", e, actual)
	}
	// Explicitly old exporter shape has no inventory; it must not clear current facts.
	saved.Version = "2.4"
	legacy, e := json.Marshal(saved)
	if e != nil {
		t.Fatal(e)
	}
	if e := b.RestoreBackup(u, writeRawBackupFile(t, legacy)); e != nil {
		t.Fatal(e)
	}
	preserved, _ := s.List(u)
	if !reflect.DeepEqual(before, preserved) {
		t.Fatal("legacy restore cleared inventory")
	}
}
func TestInventoryBackupRemapsOwnerAndRejectsMalformedGraphAtomically(t *testing.T) {
	_, s, b, u := inventoryFixture(t)
	item, req := inventorySeedItem(t, s, u)
	backup, e := b.CreateBackup(u)
	if e != nil {
		t.Fatal(e)
	}
	raw, _ := json.Marshal(backup)
	var base map[string]any
	_ = json.Unmarshal(raw, &base)
	if base["inventory_categories"] == nil {
		t.Fatal("inventory omitted from backup")
	}
	targetDB, target, targetBackup, _ := inventoryFixture(t)
	targetUser := model.User{Username: "target", PasswordHash: "hash"}
	if e := targetDB.Create(&targetUser).Error; e != nil {
		t.Fatal(e)
	}
	if e := targetBackup.RestoreBackup(targetUser.ID, writeRawBackupFile(t, raw)); e != nil {
		t.Fatal(e)
	}
	retry, e := target.CreateItem(targetUser.ID, req)
	if e != nil || retry.ID != item.ID {
		t.Fatalf("owner remap retry=%#v %v", retry, e)
	}
	old, _ := target.List(targetUser.ID)
	cases := map[string]func(map[string]any){
		"invalid barcode": func(v map[string]any) {
			v["inventory_items"].([]any)[0].(map[string]any)["barcode"] = strings.Repeat("x", 65)
		},
		"invalid quantity": func(v map[string]any) { v["inventory_batches"].([]any)[0].(map[string]any)["quantity"] = 1.001 },
		"invalid unit": func(v map[string]any) {
			v["inventory_batches"].([]any)[0].(map[string]any)["unit"] = strings.Repeat("盒", 21)
		},
		"invalid opened date":  func(v map[string]any) { v["inventory_batches"].([]any)[0].(map[string]any)["opened_on"] = "2025-02-29" },
		"cross owner category": func(v map[string]any) { v["inventory_categories"].([]any)[0].(map[string]any)["user_id"] = 999 },
		"missing batch item": func(v map[string]any) {
			v["inventory_batches"].([]any)[0].(map[string]any)["item_id"] = "00000000-0000-0000-0000-000000000001"
		},
		"invalid expiry": func(v map[string]any) {
			v["inventory_batches"].([]any)[0].(map[string]any)["expires_on"] = "2025-02-29"
		},
		"invalid confirmation": func(v map[string]any) { v["inventory_batches"].([]any)[0].(map[string]any)["confirmed_on"] = "" },
		"self cycle": func(v map[string]any) {
			c := v["inventory_categories"].([]any)[0].(map[string]any)
			c["parent_id"] = c["id"]
		},
		"missing category": func(v map[string]any) {
			v["inventory_items"].([]any)[0].(map[string]any)["category_id"] = "00000000-0000-0000-0000-000000000002"
		},
		"request mismatched batch": func(v map[string]any) {
			v["inventory_requests"].([]any)[0].(map[string]any)["batch_id"] = "00000000-0000-0000-0000-000000000003"
		},
		"partial envelope": func(v map[string]any) { delete(v, "inventory_requests") },
		"null collection":  func(v map[string]any) { v["inventory_batches"] = nil },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			var v map[string]any
			_ = json.Unmarshal(raw, &v)
			mutate(v)
			bad, _ := json.Marshal(v)
			if e := targetBackup.RestoreBackup(targetUser.ID, writeRawBackupFile(t, bad)); e == nil {
				t.Fatal("accepted corrupt inventory backup")
			}
			now, e := target.List(targetUser.ID)
			if e != nil || !reflect.DeepEqual(old, now) {
				t.Fatalf("failed restore changed facts: %v", e)
			}
		})
	}
	// A restore cannot replace globally identified facts belonging to another user.
	if e := targetBackup.RestoreBackup(1, writeRawBackupFile(t, raw)); e == nil {
		t.Fatal("cross-owner ID collision accepted")
	}
	now, _ := target.List(targetUser.ID)
	if !reflect.DeepEqual(old, now) {
		t.Fatal("collision changed original owner")
	}
}

func TestInventoryPublicIconLibrariesRoundTrip(t *testing.T) {
	_, s, b, u := inventoryFixture(t)
	for _, id := range []string{"game-icons:carrot", "tabler:carrot", "lucide:package", "arbitrary-public-library:icon-123"} {
		cat, e := s.CreateCategory(u, CreateInventoryCategoryRequest{InventoryCategoryInput: InventoryCategoryInput{Name: id, Kind: "food", Appearance: &model.InventoryAppearance{Kind: "icon", Value: id, Color: "#007aff"}}, RequestID: id})
		if e != nil {
			t.Fatalf("public icon %s rejected: %v", id, e)
		}
		_, e = s.CreateItem(u, CreateInventoryItemRequest{InventoryItemInput: InventoryItemInput{Name: id, CategoryID: &cat.ID, Appearance: cat.Appearance}, Batch: InventoryBatchInput{Status: "have"}, RequestID: id})
		if e != nil {
			t.Fatal(e)
		}
	}
	saved, e := b.CreateBackup(u)
	if e != nil {
		t.Fatal(e)
	}
	before, _ := s.List(u)
	if e := b.RestoreBackup(u, writeBackupFile(t, saved)); e != nil {
		t.Fatal(e)
	}
	after, _ := s.List(u)
	if !reflect.DeepEqual(before, after) {
		t.Fatal("icon library IDs lost through backup")
	}
	for _, id := range []string{"https://evil.test/icon", "mdi:../carrot", "mdi:carrot?x=1", "mdi:carrot#x", "mdi:carrot.svg", "mdi:carrot/child", "mdi::carrot", "mdi:-carrot", "mdi:carrot--bad", strings.Repeat("a", 119) + ":b"} {
		_, e := s.CreateCategory(u, CreateInventoryCategoryRequest{InventoryCategoryInput: InventoryCategoryInput{Name: "invalid", Kind: "food", Appearance: &model.InventoryAppearance{Kind: "icon", Value: id, Color: "#007aff"}}, RequestID: "invalid"})
		if !errors.Is(e, ErrInventoryInvalid) {
			t.Fatalf("unsafe icon %q accepted: %v", id, e)
		}
	}
}

func TestInventoryCategoryRequestSurvivesOwnerRemap(t *testing.T) {
	_, s, b, u := inventoryFixture(t)
	req := CreateInventoryCategoryRequest{InventoryCategoryInput: InventoryCategoryInput{Name: "蔬菜", Kind: "food", Appearance: &model.InventoryAppearance{Kind: "icon", Value: "game-icons:carrot", Color: "#007aff"}}, RequestID: "category-lost-response"}
	original, e := s.CreateCategory(u, req)
	if e != nil {
		t.Fatal(e)
	}
	saved, e := b.CreateBackup(u)
	if e != nil {
		t.Fatal(e)
	}
	db, other, restore, _ := inventoryFixture(t)
	target := model.User{Username: "restore-other", PasswordHash: "hash"}
	if e := db.Create(&target).Error; e != nil {
		t.Fatal(e)
	}
	if e := restore.RestoreBackup(target.ID, writeBackupFile(t, saved)); e != nil {
		t.Fatal(e)
	}
	retry, e := other.CreateCategory(target.ID, req)
	if e != nil || retry.ID != original.ID {
		t.Fatalf("category replay after restore: %#v %v", retry, e)
	}
	req.Name = "不同内容"
	if _, e := other.CreateCategory(target.ID, req); !errors.Is(e, ErrInventoryConflict) {
		t.Fatalf("category replay mismatch=%v", e)
	}
	var rows []model.InventoryRequest
	if e := db.Where("user_id = ?", target.ID).Find(&rows).Error; e != nil {
		t.Fatal(e)
	}
	if len(rows) != 1 || rows[0].CategoryID != original.ID || rows[0].ItemID != "" || rows[0].BatchID != "" {
		t.Fatalf("ambiguous category request target: %#v", rows)
	}
}

func TestInventoryManagedDebtBackupCompatibility(t *testing.T) {
	f := newDebtFixture(t)
	s := NewInventoryService(f.repos.User.DB())
	_, req := inventorySeedItem(t, s, f.user)
	b := debtBackupService(f)
	saved, e := b.CreateBackup(f.user)
	if e != nil {
		t.Fatal(e)
	}
	if saved.Version != "2.8" || len(saved.DebtPlans) == 0 {
		t.Fatal("inventory lost managed debt evidence")
	}
	if e := b.RestoreBackup(f.user, writeBackupFile(t, saved)); e != nil {
		t.Fatal(e)
	}
	debtAssert(t, f, 1000, 2000, 600, 300, 100, 0)
	if _, e := s.CreateItem(f.user, req); e != nil {
		t.Fatal(e)
	}
}

func TestInventoryEmptyAuthoritativeSnapshotAndMissingEvidence(t *testing.T) {
	_, s, b, u := inventoryFixture(t)
	inventorySeedItem(t, s, u)
	saved, e := b.CreateBackup(u)
	if e != nil {
		t.Fatal(e)
	}
	raw, _ := json.Marshal(saved)
	var v map[string]any
	_ = json.Unmarshal(raw, &v)
	v["inventory_requests"] = []any{}
	corrupt, _ := json.Marshal(v)
	if e := b.RestoreBackup(u, writeRawBackupFile(t, corrupt)); e == nil {
		t.Fatal("backup silently lost batch creation idempotency evidence")
	}
	_ = json.Unmarshal(raw, &v)
	v["inventory_initialized"] = nil
	corrupt, _ = json.Marshal(v)
	if e := b.RestoreBackup(u, writeRawBackupFile(t, corrupt)); e == nil {
		t.Fatal("accepted null initialization flag")
	}
	_ = json.Unmarshal(raw, &v)
	for _, key := range []string{"inventory_categories", "inventory_items", "inventory_batches", "inventory_requests"} {
		v[key] = []any{}
	}
	v["inventory_initialized"] = true
	empty, _ := json.Marshal(v)
	if e := b.RestoreBackup(u, writeRawBackupFile(t, empty)); e != nil {
		t.Fatal(e)
	}
	snap, e := s.List(u)
	if e != nil || len(snap.Items) != 0 || len(snap.Categories) != 0 {
		t.Fatalf("explicit empty snapshot not authoritative: %v", e)
	}
	snap, e = s.Initialize(u)
	if e != nil || len(snap.Categories) != 0 {
		t.Fatal("restore lost initialization state and reseeded")
	}
}

func TestInventoryDeletedCategoryBackupAndRetry(t *testing.T) {
	_, s, b, u := inventoryFixture(t)
	req := CreateInventoryCategoryRequest{InventoryCategoryInput: InventoryCategoryInput{Name: "空分类", Kind: "other"}, RequestID: "deleted-category"}
	c, err := s.CreateCategory(u, req)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteCategory(u, c.ID, c.Version); err != nil {
		t.Fatal(err)
	}
	saved, err := b.CreateBackup(u)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Version != "2.8" {
		t.Fatalf("deleted-request contract needs a distinct version: %s", saved.Version)
	}
	legacy27 := *saved
	legacy27.Version = "2.7"
	if err := b.RestoreBackup(u, writeBackupFile(t, &legacy27)); err != nil {
		t.Fatalf("restore legacy inventory deletion 2.7: %v", err)
	}
	raw, err := json.Marshal(saved)
	if err != nil {
		t.Fatal(err)
	}
	if err := b.RestoreBackup(u, writeRawBackupFile(t, raw)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateCategory(u, req); !errors.Is(err, ErrInventoryNotFound) {
		t.Fatalf("old retry must not resurrect: %v", err)
	}
	snapshot, err := s.List(u)
	if err != nil || len(snapshot.Categories) != 0 {
		t.Fatalf("deletion lost after restore: %v", err)
	}
	// A tombstone may not point at a live category, nor be disguised as v2.6.
	for _, change := range []func(*FullBackupData){
		func(v *FullBackupData) { v.Version = "2.6" },
		func(v *FullBackupData) { v.Inventory.Requests[0].CategoryID = "bad-id" },
		func(v *FullBackupData) {
			v.Inventory.Categories = append(v.Inventory.Categories, backupInventoryCategory{ID: c.ID, UserID: u, Name: c.Name, Kind: c.Kind, Version: 1})
		},
	} {
		var invalid FullBackupData
		if err := json.Unmarshal(raw, &invalid); err != nil {
			t.Fatal(err)
		}
		change(&invalid)
		if err := validateInventoryBackup(&invalid); err == nil {
			t.Fatal("invalid deletion evidence accepted")
		}
	}
	req.RequestID = "new-category"
	if _, err := s.CreateCategory(u, req); err != nil {
		t.Fatal(err)
	}
}

func TestInventoryRestockTransitionsAndRetry(t *testing.T) {
	_, s, backup, u := inventoryFixture(t)
	if _, err := s.Initialize(u); err != nil {
		t.Fatal(err)
	}
	input := InventoryItemInput{Name: "牛奶", NeedRestock: new(true)}
	item, err := s.CreateItem(u, CreateInventoryItemRequest{InventoryItemInput: input, Batch: InventoryBatchInput{Status: "low"}, RequestID: "milk"})
	if err != nil || !item.NeedRestock {
		t.Fatalf("create=%+v err=%v", item, err)
	}
	low := item.Batches[0]
	saved, err := backup.CreateBackup(u)
	if err != nil {
		t.Fatal(err)
	}
	add := CreateInventoryBatchRequest{InventoryBatchInput: InventoryBatchInput{Status: "have"}, RequestID: "buy"}
	item, err = s.AddBatch(u, item.ID, add)
	if err != nil || item.NeedRestock || item.Version != 2 {
		t.Fatalf("add=%+v err=%v", item, err)
	}
	for _, flag := range []*bool{new(true), nil, new(false), new(true)} {
		input.NeedRestock = flag
		item, err = s.UpdateItem(u, item.ID, UpdateInventoryItemRequest{InventoryItemInput: input, Version: item.Version})
		if err != nil || item.NeedRestock != (flag == nil || *flag) {
			t.Fatalf("update=%+v err=%v", item, err)
		}
	}
	item, err = s.AddBatch(u, item.ID, add)
	if err != nil || !item.NeedRestock || item.Version != 6 || len(item.Batches) != 2 {
		t.Fatalf("retry=%+v err=%v", item, err)
	}
	item, err = s.UpdateBatch(u, item.ID, low.ID, UpdateInventoryBatchRequest{InventoryBatchInput: add.InventoryBatchInput, Version: low.Version})
	if err != nil || item.NeedRestock || item.Version != 7 {
		t.Fatalf("restock=%+v err=%v", item, err)
	}
	for _, want := range []bool{true, false} {
		if !want {
			saved.Inventory.Items[0].NeedRestock = false
		} // omitempty reproduces a legacy archive
		if err := backup.RestoreBackup(u, writeBackupFile(t, saved)); err != nil {
			t.Fatal(err)
		}
		snap, err := s.List(u)
		if err != nil || len(snap.Items) != 1 || snap.Items[0].NeedRestock != want {
			t.Fatalf("restore want=%v got=%+v err=%v", want, snap, err)
		}
	}
}

func TestInventoryDetailsAndBackup(t *testing.T) {
	_, s, b, u := inventoryFixture(t)
	if _, err := s.Initialize(u); err != nil {
		t.Fatal(err)
	}
	var req CreateInventoryItemRequest
	if err := json.Unmarshal([]byte(`{"request_id":"details","name":"牛奶","barcode":" 001 ","batch":{"status":"low","quantity":1.25,"unit":" 盒 ","opened_on":" 2024-02-29 "}}`), &req); err != nil {
		t.Fatal(err)
	}
	item, err := s.CreateItem(u, req)
	if err != nil {
		t.Fatal(err)
	}
	if retry, err := s.CreateItem(u, req); err != nil || retry.ID != item.ID {
		t.Fatal("retry failed", err)
	}
	check := func(i *model.InventoryItem) {
		t.Helper()
		x := i.Batches[0]
		if i.Barcode != "001" || x.Quantity == nil || *x.Quantity != 1.25 || x.Unit != "盒" || x.OpenedOn != "2024-02-29" {
			t.Fatalf("details lost: %+v %+v", i, x)
		}
	}
	check(item)
	item, err = s.UpdateItem(u, item.ID, UpdateInventoryItemRequest{InventoryItemInput: InventoryItemInput{Name: "鲜奶"}, Version: item.Version})
	if err != nil {
		t.Fatal(err)
	}
	bid := item.Batches[0].ID
	item, err = s.UpdateBatch(u, item.ID, bid, UpdateInventoryBatchRequest{InventoryBatchInput: InventoryBatchInput{Status: "have"}, Version: 1})
	if err != nil {
		t.Fatal(err)
	}
	check(item)
	saved, err := b.CreateBackup(u)
	if err != nil {
		t.Fatal(err)
	}
	var clear UpdateInventoryBatchRequest
	if err := json.Unmarshal([]byte(`{"version":2,"status":"have","quantity":null,"unit":"","opened_on":""}`), &clear); err != nil {
		t.Fatal(err)
	}
	item, err = s.UpdateBatch(u, item.ID, bid, clear)
	if err != nil || item.Batches[0].Quantity != nil || item.Batches[0].Unit != "" || item.Batches[0].OpenedOn != "" {
		t.Fatalf("clear: %+v %v", item, err)
	}
	if err := b.RestoreBackup(u, writeBackupFile(t, saved)); err != nil {
		t.Fatal(err)
	}
	items, err := s.List(u)
	if err != nil {
		t.Fatal(err)
	}
	check(&items.Items[0])
}

func TestInventoryInvalidDetails(t *testing.T) {
	for _, x := range []float64{-1, 0, 0.001, 1000000.01, math.NaN(), math.Inf(1)} {
		if validInventoryBatch(InventoryBatchInput{Status: "have", Quantity: OptionalInventoryQuantity{Set: true, Value: &x}}) {
			t.Errorf("accepted %v", x)
		}
	}
	long := strings.Repeat("a", 65)
	badDate := "2025-02-29"
	if validInventoryItem(InventoryItemInput{Name: "x", Barcode: &long}) || validInventoryBatch(InventoryBatchInput{Status: "have", Unit: &long}) || validInventoryBatch(InventoryBatchInput{Status: "have", OpenedOn: &badDate}) {
		t.Fatal("accepted invalid details")
	}
	raw, err := json.Marshal(InventoryBatchInput{Status: "have"})
	if err != nil || string(raw) != `{"location":"","status":"have","expires_on":""}` {
		t.Fatalf("legacy request hash changed: %s %v", raw, err)
	}
}
