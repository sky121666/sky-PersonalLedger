// Package finance owns the shared financial write boundary. It deliberately
// does not depend on HTTP handlers, business services, or repositories.
package finance

import (
	"sync"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var sqliteWriteMu sync.Mutex

// WriteTransaction preserves the supported single-writer SQLite deployment.
// Callers must keep the intent, projections and account logs in this transaction.
func WriteTransaction(db *gorm.DB, fn func(*gorm.DB) error) error {
	if db.Dialector.Name() == "sqlite" {
		sqliteWriteMu.Lock()
		defer sqliteWriteMu.Unlock()
	}
	return db.Transaction(fn)
}

func QueryForUpdate(db *gorm.DB) *gorm.DB {
	switch db.Dialector.Name() {
	case "postgres", "mysql":
		return db.Clauses(clause.Locking{Strength: "UPDATE"})
	default:
		return db
	}
}
