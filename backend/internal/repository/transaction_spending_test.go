package repository

import (
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestPaymentSpendingContributionIsSharedByEveryAggregate(t *testing.T) {
	repos, owner, other := newRepositoryTestFixture(t)
	db := repos.Transaction.DB()
	// SQL fixture columns let this regression exercise the pre-change queries,
	// independently of the new payment writer.
	for name, definition := range map[string]string{
		"spending_policy_version": "INTEGER NOT NULL DEFAULT 0",
		"spending_amount_cents":   "INTEGER",
	} {
		if !db.Migrator().HasColumn("transactions", name) {
			if err := db.Exec("ALTER TABLE transactions ADD COLUMN " + name + " " + definition).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	category, member := "repayment-category", "household-member"
	if err := db.Create(&model.Account{ID: "spending-wallet", UserID: owner.ID, Type: "cash", Name: "Wallet"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Category{ID: category, UserID: owner.ID, Type: "expense", Name: "Repayment"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.FamilyMember{ID: member, UserID: owner.ID, Name: "Member"}).Error; err != nil {
		t.Fatal(err)
	}
	start := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	end := start.AddDate(0, 1, 0).Add(-time.Nanosecond)
	for _, row := range []struct {
		id           string
		owner        uint
		amount       money.Amount
		version      int
		contribution any
		day          int
	}{
		{"purchase", owner.ID, 1000, 0, nil, 0},
		{"legacy", owner.ID, 1020, 0, nil, 1},
		{"interest-only-contribution", owner.ID, 1020, 1, int64(2000), 2},
		{"pure-principal", owner.ID, 3000, 1, int64(0), 3},
		{"cash-basis", owner.ID, 55, 1, int64(5500), 4},
		{"other-owner", other.ID, 999999, 1, int64(999999), 5},
		{"deleted", owner.ID, 12300, 1, int64(300), 6},
	} {
		tx := &model.Transaction{ID: row.id, UserID: row.owner, AccountID: "spending-wallet", CategoryID: &category, MemberID: &member,
			Type: "expense", Amount: row.amount, Source: "reminder", TransactionDate: start.AddDate(0, 0, row.day)}
		if err := db.Create(tx).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Model(tx).Updates(map[string]any{"spending_policy_version": row.version, "spending_amount_cents": row.contribution}).Error; err != nil {
			t.Fatal(err)
		}
		if row.id == "deleted" {
			if err := db.Delete(tx).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	want := money.Amount(2095)
	t.Run("overview and periods", func(t *testing.T) {
		sum, err := repos.Transaction.SumByDateRange(owner.ID, start, end)
		if err != nil || sum.Expense != want || sum.Count != 4 {
			t.Fatalf("sum=%+v err=%v; want expense=%v count=4", sum, err, want)
		}
		for name, aggregate := range map[string]func(uint, time.Time, time.Time) ([]DailySum, error){
			"day": repos.Transaction.SumByDay, "month": repos.Transaction.SumByMonth, "year": repos.Transaction.SumByYear,
		} {
			rows, err := aggregate(owner.ID, start, end)
			var total money.Amount
			for _, row := range rows {
				total = total.Add(row.Expense)
			}
			if err != nil || total != want {
				t.Fatalf("%s total=%v err=%v", name, total, err)
			}
		}
	})
	t.Run("categories report and members", func(t *testing.T) {
		rows, err := repos.Transaction.SumByCategory(owner.ID, start, end, "expense")
		if err != nil || len(rows) != 1 || rows[0].Total != want || rows[0].Count != 4 {
			t.Fatalf("category=%+v err=%v", rows, err)
		}
		report, err := repos.Transaction.SumByCategoryForReport(owner.ID, start, end, "expense")
		if err != nil || len(report) != 1 || report[0].Total != want {
			t.Fatalf("report=%+v err=%v", report, err)
		}
		members, err := repos.Transaction.SumExpenseByMember(owner.ID, start, end)
		if err != nil || len(members) != 1 || members[0].Total != want {
			t.Fatalf("member=%+v err=%v", members, err)
		}
		combined, err := repos.Transaction.SumExpenseByMemberAndCategory(owner.ID, start, end)
		if err != nil || len(combined) != 1 || combined[0].Total != want {
			t.Fatalf("member/category=%+v err=%v", combined, err)
		}
		maximum, err := repos.Transaction.MaxExpenseForReport(owner.ID, start, end)
		if err != nil || maximum.Amount != 1020 {
			t.Fatalf("maximum=%+v err=%v", maximum, err)
		}
		days, err := repos.Transaction.CountDistinctDays(owner.ID, start, end)
		if err != nil || days != 4 {
			t.Fatalf("days=%d err=%v", days, err)
		}
	})
	t.Run("statistics drilldown and raw account statements", func(t *testing.T) {
		filter := TransactionFilter{UserID: owner.ID, StatisticsScope: true, Type: "expense", StartDate: &start, EndDate: &end, Page: 1, PageSize: 20}
		sum, err := repos.Transaction.FilterSummary(filter)
		if err != nil || sum.Expense != want {
			t.Fatalf("statistics summary=%+v err=%v", sum, err)
		}
		assertTransactionList(t, repos.Transaction, filter, 4, 4)
		minimum, maximum := money.Amount(19), money.Amount(21)
		filter.MinAmount, filter.MaxAmount = &minimum, &maximum
		rows, total, err := repos.Transaction.List(filter)
		if err != nil || total != 1 || len(rows) != 1 || rows[0].ID != "interest-only-contribution" || rows[0].Amount != 1020 {
			t.Fatalf("contribution filter list=%+v total=%d err=%v", rows, total, err)
		}
		filter.StatisticsScope, filter.MinAmount, filter.MaxAmount = false, nil, nil
		sum, err = repos.Transaction.FilterSummary(filter)
		if err != nil || sum.Expense != 6095 {
			t.Fatalf("raw statement summary=%+v err=%v; want 6095", sum, err)
		}
		assertTransactionList(t, repos.Transaction, filter, 5, 5)
		deltas, err := repos.Transaction.SumBalanceDeltaByAccount(owner.ID, start, end)
		if err != nil {
			t.Fatal(err)
		}
		assertBalanceDelta(t, deltas, "spending-wallet", -6095)
	})
}
