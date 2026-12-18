package database

import (
	"bytes"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/model"

	"gorm.io/gorm"
)

func TestInitWithConfigPostgresIntegration(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("LEDGER_TEST_POSTGRES_DSN"))
	if dsn == "" {
		t.Skip("set LEDGER_TEST_POSTGRES_DSN to run PostgreSQL integration test")
	}

	db, err := InitWithConfig(config.DatabaseConfig{
		Driver:       "postgres",
		DSN:          dsn,
		MaxOpenConns: 2,
		MaxIdleConns: 1,
	})
	if err != nil {
		t.Fatalf("init postgres: %v", err)
	}

	assertMigratedLedgerSchema(t, db)
	assertCurrentSchemaVersion(t, db)
	assertAPITokenScopesRoundTrip(t, db)
	assertTransactionImportBatchRoundTrip(t, db)
	assertAIReportProviderRevisionRoundTrip(t, db)
	assertInventoryV19RoundTrip(t, db)
}

func TestInitWithConfigMySQLIntegration(t *testing.T) {
	dsn := strings.TrimSpace(os.Getenv("LEDGER_TEST_MYSQL_DSN"))
	if dsn == "" {
		t.Skip("set LEDGER_TEST_MYSQL_DSN to run MySQL integration test")
	}

	db, err := InitWithConfig(config.DatabaseConfig{
		Driver:       "mysql",
		DSN:          dsn,
		MaxOpenConns: 2,
		MaxIdleConns: 1,
	})
	if err != nil {
		t.Fatalf("init mysql: %v", err)
	}

	assertMigratedLedgerSchema(t, db)
	assertCurrentSchemaVersion(t, db)
	assertAPITokenScopesRoundTrip(t, db)
	assertTransactionImportBatchRoundTrip(t, db)
	assertAIReportProviderRevisionRoundTrip(t, db)
	assertInventoryV19RoundTrip(t, db)
}

func assertAIReportProviderRevisionRoundTrip(t *testing.T, db *gorm.DB) {
	t.Helper()
	id := "provider-revision-" + db.Dialector.Name()
	if err := db.Unscoped().Where("id = ?", id).Delete(&model.AIReport{}).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Unscoped().Where("id = ?", id).Delete(&model.AIReport{}).Error; err != nil {
			t.Errorf("clean provider revision fixture: %v", err)
		}
	})
	now := time.Now().UTC().Truncate(time.Second)
	report := model.AIReport{ID: id, UserID: 42, ReportType: "weekly", PeriodStart: now.AddDate(0, 0, -6),
		PeriodEnd: now, Status: "completed", ProviderRevision: strings.Repeat("a", 64)}
	if err := db.Create(&report).Error; err != nil {
		t.Fatalf("persist provider revision: %v", err)
	}
	var got model.AIReport
	if err := db.First(&got, "id = ?", id).Error; err != nil {
		t.Fatal(err)
	}
	if got.ProviderRevision != report.ProviderRevision {
		t.Fatal("provider revision did not round-trip through the matrix database")
	}
}

func assertAPITokenScopesRoundTrip(t *testing.T, db *gorm.DB) {
	t.Helper()

	tokenDigest := strings.Repeat(db.Dialector.Name()[:1], 64)
	if err := db.Where("token = ?", tokenDigest).Delete(&model.APIToken{}).Error; err != nil {
		t.Fatalf("clear previous api token: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Where("token = ?", tokenDigest).Delete(&model.APIToken{}).Error; err != nil {
			t.Errorf("clean api token: %v", err)
		}
	})

	wantScopes := `["ledger:read","report:read"]`
	want := model.APIToken{
		UserID:      42,
		Name:        "matrix-scopes",
		Token:       tokenDigest,
		TokenPrefix: "matrix_scope",
		Scopes:      wantScopes,
	}
	if err := db.Create(&want).Error; err != nil {
		t.Fatalf("create api token: %v", err)
	}

	var got model.APIToken
	if err := db.First(&got, "token = ?", tokenDigest).Error; err != nil {
		t.Fatalf("read api token: %v", err)
	}
	if got.Scopes != wantScopes {
		t.Fatalf("api token scopes = %q, want %q", got.Scopes, wantScopes)
	}
}

func assertTransactionImportBatchRoundTrip(t *testing.T, db *gorm.DB) {
	t.Helper()

	id := "matrix-" + db.Dialector.Name()
	if err := db.Where("id = ?", id).Delete(&model.TransactionImportBatch{}).Error; err != nil {
		t.Fatalf("clear previous transaction import batch: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Where("id = ?", id).Delete(&model.TransactionImportBatch{}).Error; err != nil {
			t.Errorf("clean transaction import batch: %v", err)
		}
	})

	now := time.Now().UTC().Truncate(time.Second)
	wantPayload := []byte(`{"version":1,"rows":[{"amount":"12.34"}]}`)
	want := model.TransactionImportBatch{
		ID:            id,
		UserID:        42,
		Filename:      "matrix.csv",
		Format:        "csv",
		FileDigest:    strings.Repeat("a", 64),
		Status:        "validated",
		TotalRows:     2,
		ValidRows:     1,
		InvalidRows:   1,
		DuplicateRows: 0,
		Payload:       wantPayload,
		CreatedAt:     now,
		UpdatedAt:     now,
		ExpiresAt:     now.Add(24 * time.Hour),
	}
	if err := db.Create(&want).Error; err != nil {
		t.Fatalf("create transaction import batch: %v", err)
	}

	var got model.TransactionImportBatch
	if err := db.First(&got, "id = ?", id).Error; err != nil {
		t.Fatalf("read transaction import batch: %v", err)
	}
	if !bytes.Equal(got.Payload, wantPayload) {
		t.Fatalf("transaction import payload = %q, want %q", got.Payload, wantPayload)
	}
	if got.TotalRows != want.TotalRows || got.ValidRows != want.ValidRows || got.InvalidRows != want.InvalidRows {
		t.Fatalf(
			"transaction import summary = (%d, %d, %d), want (%d, %d, %d)",
			got.TotalRows,
			got.ValidRows,
			got.InvalidRows,
			want.TotalRows,
			want.ValidRows,
			want.InvalidRows,
		)
	}
}

func assertMigratedLedgerSchema(t *testing.T, db *gorm.DB) {
	t.Helper()

	migrator := db.Migrator()
	for _, table := range []interface{}{
		&model.User{},
		&model.Account{},
		&model.Transaction{},
		&model.TransactionImportBatch{},
		&model.SystemSetting{},
		&model.InventoryCategory{},
		&model.InventoryItem{},
		&model.InventoryBatch{},
		&model.DebtPlan{},
		&model.BudgetRevision{},
		&schemaMigration{},
	} {
		if !migrator.HasTable(table) {
			t.Fatalf("expected migrated table for %T", table)
		}
	}
	for _, column := range []struct {
		model any
		name  string
	}{
		{model: &model.Account{}, name: "current_balance_cents"},
		{model: &model.Transaction{}, name: "amount_cents"},
		{model: &model.Budget{}, name: "amount_cents"},
		{model: &model.Reminder{}, name: "current_balance_cents"},
		{model: &model.Lending{}, name: "principal_cents"},
		{model: &model.AccountLog{}, name: "balance_after_cents"},
		{model: &model.InventoryItem{}, name: "barcode"},
		{model: &model.InventoryItem{}, name: "need_restock"},
		{model: &model.InventoryBatch{}, name: "quantity"},
		{model: &model.InventoryBatch{}, name: "unit"},
		{model: &model.InventoryBatch{}, name: "opened_on"},
	} {
		if !migrator.HasColumn(column.model, column.name) {
			t.Fatalf("expected integer money column %s for %T", column.name, column.model)
		}
	}
}

func assertInventoryV19RoundTrip(t *testing.T, db *gorm.DB) {
	t.Helper()
	suffix := db.Dialector.Name()
	catID := "inv-cat-" + suffix
	itemID := "inv-item-" + suffix
	batchID := "inv-batch-" + suffix
	cleanup := func() error {
		for _, stmt := range []struct {
			model any
			id    string
		}{
			{model: &model.InventoryBatch{}, id: batchID},
			{model: &model.InventoryItem{}, id: itemID},
			{model: &model.InventoryCategory{}, id: catID},
		} {
			if err := db.Unscoped().Where("id = ?", stmt.id).Delete(stmt.model).Error; err != nil {
				return err
			}
		}
		return nil
	}
	if err := cleanup(); err != nil {
		t.Fatalf("clear previous inventory v19 fixture: %v", err)
	}
	t.Cleanup(func() {
		if err := cleanup(); err != nil {
			t.Errorf("clean inventory v19 fixture: %v", err)
		}
	})

	if err := db.Create(&model.InventoryCategory{
		ID: catID, UserID: 42, Name: "Matrix Meds", Kind: "medical", Version: 1,
	}).Error; err != nil {
		t.Fatalf("create inventory category: %v", err)
	}
	if err := db.Create(&model.InventoryItem{
		ID: itemID, UserID: 42, Name: "Ibuprofen", Spec: "200mg",
		Barcode: "6901234567890", NeedRestock: true, CategoryID: &catID, Version: 1,
	}).Error; err != nil {
		t.Fatalf("create inventory item: %v", err)
	}
	qty := 1.25
	if err := db.Create(&model.InventoryBatch{
		ID: batchID, UserID: 42, ItemID: itemID, Location: "Cabinet", Status: "active",
		ExpiresOn: "2027-06-01", ConfirmedOn: "2026-12-01",
		Quantity: &qty, Unit: "盒", OpenedOn: "2026-12-01", Version: 1,
	}).Error; err != nil {
		t.Fatalf("create inventory batch: %v", err)
	}

	var gotItem model.InventoryItem
	if err := db.First(&gotItem, "id = ?", itemID).Error; err != nil {
		t.Fatalf("read inventory item: %v", err)
	}
	if gotItem.Barcode != "6901234567890" || !gotItem.NeedRestock {
		t.Fatalf("unexpected inventory item v19 fields: %+v", gotItem)
	}
	var gotBatch model.InventoryBatch
	if err := db.First(&gotBatch, "id = ?", batchID).Error; err != nil {
		t.Fatalf("read inventory batch: %v", err)
	}
	if gotBatch.Quantity == nil || *gotBatch.Quantity != 1.25 || gotBatch.Unit != "盒" || gotBatch.OpenedOn != "2026-12-01" {
		t.Fatalf("unexpected inventory batch v19 fields: %+v", gotBatch)
	}
}

func assertCurrentSchemaVersion(t *testing.T, db *gorm.DB) {
	t.Helper()

	version, err := latestSchemaVersion(db)
	if err != nil {
		t.Fatalf("read schema version: %v", err)
	}
	if version != currentSchemaVersion {
		t.Fatalf("schema version = %d, want %d", version, currentSchemaVersion)
	}
}
