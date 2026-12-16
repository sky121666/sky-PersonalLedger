package database

import (
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm/schema"
)

func TestMoneyColumns(t *testing.T) {
	var cache sync.Map
	columns := make(map[string]string)
	for _, record := range []any{
		model.Account{}, model.AccountLog{}, model.Transaction{}, model.RecurringTransaction{},
		model.QuickTemplate{}, model.Reminder{}, model.Lending{}, model.LendingRecord{},
		model.Budget{}, model.BudgetRevision{}, model.DebtPlan{}, model.DebtOperation{}, model.DebtAllocation{},
	} {
		table, err := schema.Parse(record, &cache, schema.NamingStrategy{})
		if err != nil {
			t.Fatal(err)
		}
		for _, field := range table.Fields {
			name := table.Table + "." + field.DBName
			if field.IndirectFieldType != reflect.TypeFor[money.Amount]() {
				if strings.HasSuffix(field.DBName, "_cents") {
					t.Errorf("%s uses %v instead of money.Amount", name, field.FieldType)
				}
				continue
			}
			wire, _, _ := strings.Cut(field.Tag.Get("json"), ",")
			if wire == "" || wire == "-" || field.DBName != wire+"_cents" || field.DataType != "bigint" {
				t.Errorf("%s: unexpected SQL type %q or JSON name %q", name, field.DataType, wire)
			}
			columns[name] = wire
		}
	}
	for _, migration := range moneyColumnMigrations {
		name := migration.Table + "." + migration.Cents
		if columns[name] != migration.Legacy {
			t.Errorf("%s must keep the legacy JSON field %q", name, migration.Legacy)
		}
	}
}
