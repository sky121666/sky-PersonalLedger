package service

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestNewPaymentStatisticsBudgetAndReversalKeepCashSeparate(t *testing.T) {
	for _, tc := range []struct {
		name, policy             string
		wantExpense, wantMaximum money.Amount
	}{
		{"legacy reads unchanged", "", 2020, 1020},
		{"repayment principal excluded", `,"spending_policy_version":1,"principal_spending_mode":"repayment","interest_spending_mode":"new_expense"`, 1020, 1000},
		{"explicit consumption on payment", `,"spending_policy_version":1,"principal_spending_mode":"on_payment","interest_spending_mode":"new_expense"`, 2020, 1020},
		{"interest explicitly recorded before", `,"spending_policy_version":1,"principal_spending_mode":"repayment","interest_spending_mode":"already_recorded"`, 1000, 1000},
	} {
		t.Run(tc.name, func(t *testing.T) {
			txs, repos, owner := newTransactionTestService(t)
			reminders, _ := repaymentServices(repos)
			cash := createAccountForTest(t, repos, owner, 5000)
			credit := createTypedAccountForTest(t, repos, owner, "credit", 0)
			now := time.Now()
			purchase, err := txs.Create(owner, CreateTransactionRequest{
				Type: "expense", Amount: 1000, AccountID: credit,
				TransactionDate: now.Format("2006-01-02T15:04:05"), Remark: "Already recorded purchase",
			})
			if err != nil {
				t.Fatal(err)
			}
			reminder, err := reminders.Create(owner, CreateReminderRequest{Name: "Repayment", AccountID: &credit, PaymentDay: 15})
			if err != nil {
				t.Fatal(err)
			}
			budgets := NewBudgetService(repos.Budget, repos.Transaction, repos.FamilyMember, repos.Category)
			if _, err := budgets.SetTotalBudget(owner, SetBudgetRequest{Amount: 5000}); err != nil {
				t.Fatal(err)
			}
			var request RecordPaymentRequest
			body := fmt.Sprintf(`{"amount":1020,"principal_amount":1000,"interest_amount":20,"account_id":%q,"idempotency_key":"same-payment"%s}`, cash, tc.policy)
			if err := json.Unmarshal([]byte(body), &request); err != nil {
				t.Fatal(err)
			}
			for attempt := 0; attempt < 2; attempt++ {
				if _, err := reminders.RecordPayment(reminder.ID, owner, request); err != nil {
					t.Fatal(err)
				}
			}
			cashAfter, err := repos.Account.GetByID(cash)
			if err != nil || cashAfter.CurrentBalance != 3980 {
				t.Fatalf("cash balance=%+v err=%v; want 3980", cashAfter, err)
			}
			debtAfter, err := repos.Account.GetByID(credit)
			if err != nil || debtAfter.CurrentBalance != 0 {
				t.Fatalf("debt balance=%+v err=%v; want 0", debtAfter, err)
			}
			statistics := NewStatisticsService(repos.Transaction, repos.Category, repos.Account, repos.AccountLog)
			overview, err := statistics.GetOverview(owner, now.Format("2006-01"))
			if err != nil || overview.Expense != tc.wantExpense {
				t.Fatalf("overview=%+v err=%v; want expense=%v", overview, err, tc.wantExpense)
			}
			budget, err := budgets.List(owner, now.Format("2006-01"))
			if err != nil || budget.TotalBudget == nil || budget.TotalBudget.Spent != tc.wantExpense {
				t.Fatalf("budget=%+v err=%v", budget, err)
			}
			report, err := NewExportService(repos.Transaction, repos.Category, repos.Account).GetYearlyReport(owner, now.Year())
			if err != nil || report.TotalExpense != tc.wantExpense || report.MaxSingleExpense != tc.wantMaximum {
				t.Fatalf("yearly report=%+v err=%v", report, err)
			}
			paymentID := findReminderTransactionID(t, repos, owner, reminder.ID)
			payment, err := repos.Transaction.GetByID(paymentID)
			if err != nil || payment.Amount != 1020 || payment.PrincipalAmount != 1000 || payment.InterestAmount != 20 {
				t.Fatalf("raw payment=%+v err=%v", payment, err)
			}
			reporter := NewAIReportService(repos.AIReport, repos.AIProvider, repos.Transaction, repos.Category, repos.FamilyMember, nil).
				WithBudgetRepository(repos.Budget).WithAccountRepository(repos.Account)
			start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
			snapshotJSON, err := reporter.buildSnapshotJSON(owner, start, start.AddDate(0, 1, 0).Add(-time.Nanosecond), false)
			if err != nil {
				t.Fatal(err)
			}
			var snapshot aiReportSnapshot
			if err := json.Unmarshal([]byte(snapshotJSON), &snapshot); err != nil || snapshot.ExpenseTotal != tc.wantExpense {
				t.Fatalf("AI expense=%v err=%v", snapshot.ExpenseTotal, err)
			}
			for _, change := range snapshot.AccountChanges {
				if change.AccountName == "Wallet cash" && change.BalanceDelta != -1020 {
					t.Fatalf("AI cash changes used consumption instead of payment: %+v", change)
				}
			}
			rawCSV, err := NewExportService(repos.Transaction, repos.Category, repos.Account).ExportTransactionsCSV(owner, ExportFilter{})
			if err != nil {
				t.Fatal(err)
			}
			csvRows, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(rawCSV), "\uFEFF"))).ReadAll()
			if err != nil {
				t.Fatal(err)
			}
			foundPayment := false
			for _, row := range csvRows[1:] {
				if row[5] == payment.Remark {
					foundPayment = true
					if row[3] != "1020.00" {
						t.Fatalf("CSV lost the real payment: %v", row)
					}
				}
			}
			if !foundPayment {
				t.Fatal("CSV omitted the payment")
			}
			if err := txs.Delete(paymentID, owner); err != nil {
				t.Fatal(err)
			}
			overview, err = statistics.GetOverview(owner, now.Format("2006-01"))
			if err != nil || overview.Expense != 1000 {
				t.Fatalf("reversed overview=%+v err=%v", overview, err)
			}
			cashAfter, _ = repos.Account.GetByID(cash)
			debtAfter, _ = repos.Account.GetByID(credit)
			if cashAfter.CurrentBalance != 5000 || debtAfter.CurrentBalance != 1000 {
				t.Fatalf("reversal cash=%v debt=%v", cashAfter.CurrentBalance, debtAfter.CurrentBalance)
			}
			if _, err := reminders.RecordPayment(reminder.ID, owner, request); err != nil {
				t.Fatal(err)
			}
			if _, err := repos.Transaction.GetByID(paymentID); err == nil {
				t.Fatal("a retried reversed payment was recreated")
			}
			unchanged, err := repos.Transaction.GetByID(purchase.ID)
			if err != nil || unchanged.Amount != purchase.Amount || !unchanged.TransactionDate.Equal(purchase.TransactionDate) {
				t.Fatal("original historical purchase was changed", err)
			}
		})
	}
}

func TestNewPaymentContributionUsesPaymentMonthWithoutRewritingPurchase(t *testing.T) {
	for _, tc := range []struct {
		name, mode                                string
		amount, principal, interest, contribution money.Amount
	}{
		{"repayment and new interest", model.PrincipalSpendingRepayment, 1020, 1000, 20, 20},
		{"cash basis principal", model.PrincipalSpendingOnPayment, 1020, 1000, 20, 1020},
		{"one cent new interest", model.PrincipalSpendingRepayment, 0.01, 0, 0.01, 0.01},
		{"zero consumption principal", model.PrincipalSpendingRepayment, 1000, 1000, 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			txs, repos, owner := newTransactionTestService(t)
			reminders, _ := repaymentServices(repos)
			cash := createAccountForTest(t, repos, owner, 5000)
			credit := createTypedAccountForTest(t, repos, owner, "credit", 0)
			now := time.Now()
			currentMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
			priorDate := currentMonth.AddDate(0, -1, 0).Add(12 * time.Hour)
			purchase, err := txs.Create(owner, CreateTransactionRequest{
				Type: "expense", Amount: 1000, AccountID: credit, TransactionDate: priorDate.Format(time.RFC3339),
			})
			if err != nil {
				t.Fatal(err)
			}
			before := TransactionEditVersion(purchase)
			reminder, err := reminders.Create(owner, CreateReminderRequest{Name: "Prior consumption", PaymentDay: 15, AccountID: &credit})
			if err != nil {
				t.Fatal(err)
			}
			_, err = reminders.RecordPayment(reminder.ID, owner, RecordPaymentRequest{
				Amount: tc.amount, PrincipalAmount: tc.principal, InterestAmount: tc.interest, AccountID: &cash,
				IdempotencyKey: "current-payment", SpendingPolicyVersion: model.SpendingPolicyVersionPayment,
				PrincipalSpendingMode: tc.mode, InterestSpendingMode: model.InterestSpendingNewExpense,
			})
			if err != nil {
				t.Fatal(err)
			}
			budgets := NewBudgetService(repos.Budget, repos.Transaction, repos.FamilyMember, repos.Category)
			if _, err := budgets.SetTotalBudget(owner, SetBudgetRequest{Amount: 5000}); err != nil {
				t.Fatal(err)
			}
			statistics := NewStatisticsService(repos.Transaction, repos.Category, repos.Account, repos.AccountLog)
			for month, want := range map[string]money.Amount{priorDate.Format("2006-01"): 1000, currentMonth.Format("2006-01"): tc.contribution} {
				result, err := statistics.GetOverview(owner, month)
				if err != nil || result.Expense != want {
					t.Fatalf("%s expense=%+v want=%v err=%v", month, result, want, err)
				}
				budget, err := budgets.List(owner, month)
				if err != nil || budget.TotalBudget == nil || budget.TotalBudget.Spent != want {
					t.Fatalf("%s budget=%+v err=%v", month, budget, err)
				}
			}
			rows, err := txs.List(owner, ListTransactionRequest{
				Type: "expense", Scope: "statistics", WithSummary: true,
				StartDate: currentMonth.Format("2006-01-02"), EndDate: currentMonth.AddDate(0, 1, 0).Add(-time.Nanosecond).Format("2006-01-02"),
			})
			if err != nil || rows.Summary == nil || rows.Summary.Expense != tc.contribution {
				t.Fatalf("drilldown=%+v err=%v", rows, err)
			}
			wantCount := int64(1)
			if tc.contribution == 0 {
				wantCount = 0
			}
			if rows.Total != wantCount {
				t.Fatalf("drilldown count=%d want=%d", rows.Total, wantCount)
			}
			unchanged, err := repos.Transaction.GetByID(purchase.ID)
			if err != nil || TransactionEditVersion(unchanged) != before {
				t.Fatal("a payment rewrote the prior purchase", err)
			}
			cashAfter, err := repos.Account.GetByID(cash)
			if err != nil || cashAfter.CurrentBalance != money.Amount(5000).Sub(tc.amount) {
				t.Fatalf("cash=%+v err=%v", cashAfter, err)
			}
		})
	}
}

func TestStandaloneNewPaymentRetainsConservativeReversalProtection(t *testing.T) {
	for _, tc := range []struct {
		name                                 string
		amount, principal, interest, expense money.Amount
		canReverse                           bool
	}{
		{"principal requires historical debt evidence", 1020, 1000, 20, 1020, false},
		{"interest only can reverse without adding principal", 20, 0, 20, 20, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			txs, repos, owner := newTransactionTestService(t)
			reminders, _ := repaymentServices(repos)
			cash := createAccountForTest(t, repos, owner, 5000)
			opening := money.Amount(2000)
			reminder, err := reminders.Create(owner, CreateReminderRequest{
				Name: "Standalone reminder", PaymentDay: 15,
				Principal: &opening, CurrentBalance: &opening,
			})
			if err != nil {
				t.Fatal(err)
			}
			_, err = reminders.RecordPayment(reminder.ID, owner, RecordPaymentRequest{
				Amount: tc.amount, PrincipalAmount: tc.principal, InterestAmount: tc.interest, AccountID: &cash,
				IdempotencyKey: "standalone-payment", SpendingPolicyVersion: model.SpendingPolicyVersionPayment,
				PrincipalSpendingMode: model.PrincipalSpendingOnPayment, InterestSpendingMode: model.InterestSpendingNewExpense,
			})
			if err != nil {
				t.Fatal(err)
			}
			id := findReminderTransactionID(t, repos, owner, reminder.ID)
			paid, err := repos.Reminder.GetByID(reminder.ID)
			if err != nil || paid.CurrentBalance == nil || *paid.CurrentBalance != opening.Sub(tc.principal) {
				t.Fatalf("paid reminder=%+v err=%v", paid, err)
			}
			paidSnapshot, err := json.Marshal(paid)
			if err != nil {
				t.Fatal(err)
			}
			statistics := NewStatisticsService(repos.Transaction, repos.Category, repos.Account, repos.AccountLog)
			month := time.Now().Format("2006-01")
			before, err := statistics.GetOverview(owner, month)
			if err != nil || before.Expense != tc.expense {
				t.Fatalf("expense=%+v err=%v", before, err)
			}
			err = txs.Delete(id, owner)
			if tc.canReverse {
				if err != nil {
					t.Fatal(err)
				}
				cashAfter, err := repos.Account.GetByID(cash)
				if err != nil || cashAfter.CurrentBalance != 5000 {
					t.Fatalf("reversed cash=%+v err=%v", cashAfter, err)
				}
				after, err := repos.Reminder.GetByID(reminder.ID)
				if err != nil || after.CurrentBalance == nil || *after.CurrentBalance != opening ||
					after.TotalPaid != 0 || after.InterestPaid != 0 {
					t.Fatalf("interest reversal changed principal: reminder=%+v err=%v", after, err)
				}
				overview, err := statistics.GetOverview(owner, month)
				if err != nil || overview.Expense != 0 {
					t.Fatalf("reversed expense=%+v err=%v", overview, err)
				}
				return
			}
			if !errors.Is(err, ErrReminderRollbackUnverified) {
				t.Fatalf("reversal error=%v; want missing historical evidence protection", err)
			}
			after, err := repos.Reminder.GetByID(reminder.ID)
			if err != nil {
				t.Fatal(err)
			}
			afterSnapshot, err := json.Marshal(after)
			if err != nil || string(afterSnapshot) != string(paidSnapshot) {
				t.Fatalf("blocked reversal changed reminder: %v", err)
			}
			cashAfter, err := repos.Account.GetByID(cash)
			if err != nil || cashAfter.CurrentBalance != money.Amount(5000).Sub(tc.amount) {
				t.Fatalf("blocked reversal changed cash=%+v err=%v", cashAfter, err)
			}
			retained, err := repos.Transaction.GetByID(id)
			if err != nil || retained.Amount != tc.amount || retained.SpendingAmount == nil ||
				*retained.SpendingAmount != tc.expense {
				t.Fatalf("blocked reversal changed payment=%+v err=%v", retained, err)
			}
			overview, err := statistics.GetOverview(owner, month)
			if err != nil || overview.Expense != tc.expense {
				t.Fatalf("blocked reversal changed expense=%+v err=%v", overview, err)
			}
		})
	}
}
