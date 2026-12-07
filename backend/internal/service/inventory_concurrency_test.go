package service

import (
	"errors"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

// Added after the core implementation to verify concurrent, rather than only
// sequential, retries and stale-version rejection across service instances.
func TestInventoryConcurrentRetriesAndVersionWrites(t *testing.T) {
	db, s, _, u := inventoryFixture(t)
	r := CreateInventoryItemRequest{InventoryItemInput: InventoryItemInput{Name: "同名独立物品"}, Batch: InventoryBatchInput{Status: "unknown"}, RequestID: "concurrent"}
	const workers = 12
	var wg sync.WaitGroup
	results := make(chan *model.InventoryItem, workers)
	errs := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); it, e := NewInventoryService(db).CreateItem(u, r); results <- it; errs <- e }()
	}
	wg.Wait()
	close(results)
	close(errs)
	for e := range errs {
		if e != nil {
			t.Fatal(e)
		}
	}
	id := ""
	for it := range results {
		if id == "" {
			id = it.ID
		}
		if it.ID != id {
			t.Fatal("concurrent retry duplicated item")
		}
	}
	snap, e := s.List(u)
	if e != nil || len(snap.Items) != 1 || len(snap.Items[0].Batches) != 1 {
		t.Fatalf("facts: %#v %v", snap, e)
	}
	var success, conflict atomic.Int32
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, e := NewInventoryService(db).UpdateItem(u, id, UpdateInventoryItemRequest{InventoryItemInput: InventoryItemInput{Name: "changed"}, Version: 1})
			if e == nil {
				success.Add(1)
			} else if errors.Is(e, ErrInventoryConflict) {
				conflict.Add(1)
			} else {
				t.Error(e)
			}
		}()
	}
	wg.Wait()
	if success.Load() != 1 || conflict.Load() != 11 {
		t.Fatalf("success=%d conflict=%d", success.Load(), conflict.Load())
	}
	r.RequestID = "different-request"
	second, e := s.CreateItem(u, r)
	if e != nil || second.ID == id {
		t.Fatal("implicit same-name merge")
	}
	r.RequestID = "same-name-new-key"
	sameName, e := s.CreateItem(u, r)
	if e != nil || sameName.ID == second.ID {
		t.Fatalf("same-name records merged: %v", e)
	}
	other := model.User{Username: "other-owner", PasswordHash: "hash"}
	if e := db.Create(&other).Error; e != nil {
		t.Fatal(e)
	}
	r.RequestID = "concurrent"
	third, e := s.CreateItem(other.ID, r)
	if e != nil || third.ID == id {
		t.Fatalf("idempotency not user scoped: %v", e)
	}
	_, e = s.UpdateBatch(u, id, second.Batches[0].ID, UpdateInventoryBatchRequest{InventoryBatchInput: InventoryBatchInput{Status: "none"}, Version: 1})
	if !errors.Is(e, ErrInventoryNotFound) {
		t.Fatalf("batch belongs to another item: %v", e)
	}
	_, e = s.UpdateBatch(u, id, third.Batches[0].ID, UpdateInventoryBatchRequest{InventoryBatchInput: InventoryBatchInput{Status: "none"}, Version: 1})
	if !errors.Is(e, ErrInventoryNotFound) {
		t.Fatalf("batch belongs to another owner: %v", e)
	}
}

func TestInventoryReadAndBackupHoldConsistentSnapshot(t *testing.T) {
	for _, backup := range []bool{false, true} {
		t.Run(map[bool]string{false: "list", true: "backup"}[backup], func(t *testing.T) {
			db, s, b, u := inventoryFixture(t)
			it, _ := inventorySeedItem(t, s, u)
			var wrote atomic.Bool
			var writeErr error
			name := "test:inventory-concurrent-snapshot"
			if e := db.Callback().Query().After("gorm:query").Register(name, func(q *gorm.DB) {
				if q.Statement.Table != "inventory_categories" || !wrote.CompareAndSwap(false, true) {
					return
				}
				_, writeErr = s.UpdateBatch(u, it.ID, it.Batches[0].ID, UpdateInventoryBatchRequest{InventoryBatchInput: InventoryBatchInput{Status: "none"}, Version: 1})
			}); e != nil {
				t.Fatal(e)
			}
			defer db.Callback().Query().Remove(name)
			if backup {
				saved, e := b.CreateBackup(u)
				if e != nil || saved.Inventory.Batches[0].Status != "have" {
					t.Fatalf("mixed backup snapshot: %v", e)
				}
			} else {
				snap, e := s.List(u)
				if e != nil || snap.Items[0].Batches[0].Status != "have" {
					t.Fatalf("mixed list snapshot: %v", e)
				}
			}
			if !wrote.Load() || writeErr != nil {
				t.Fatalf("concurrent write absent: %v", writeErr)
			}
			live, e := s.List(u)
			if e != nil || live.Items[0].Batches[0].Status != "none" {
				t.Fatalf("write did not commit: %v", e)
			}
		})
	}
}

func TestInventoryCategoryDeleteRacesWithItemReference(t *testing.T) {
	db, s, b, u := inventoryFixture(t)
	c, err := s.CreateCategory(u, CreateInventoryCategoryRequest{InventoryCategoryInput: InventoryCategoryInput{Name: "并发分类", Kind: "other"}, RequestID: "race-category"})
	if err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	created, deleted := make(chan error, 1), make(chan error, 1)
	go func() {
		<-start
		_, err := NewInventoryService(db).CreateItem(u, CreateInventoryItemRequest{InventoryItemInput: InventoryItemInput{Name: "并发物品", CategoryID: &c.ID}, Batch: InventoryBatchInput{Status: "have"}, RequestID: "race-item"})
		created <- err
	}()
	go func() { <-start; deleted <- NewInventoryService(db).DeleteCategory(u, c.ID, c.Version) }()
	close(start)
	createErr, deleteErr := <-created, <-deleted
	if !((createErr == nil && errors.Is(deleteErr, ErrInventoryCategoryInUse)) || (deleteErr == nil && errors.Is(createErr, ErrInventoryInvalid))) {
		t.Fatalf("expected one consistent winner: create=%v delete=%v", createErr, deleteErr)
	}
	if _, err := b.CreateBackup(u); err != nil {
		t.Fatalf("race left an inconsistent graph: %v", err)
	}
}
