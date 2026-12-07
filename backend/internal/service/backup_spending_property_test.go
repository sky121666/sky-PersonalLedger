package service

import (
	"math/rand/v2"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func makeSpendingBackupTx(principal, interest, amount, spending money.Amount) *FullBackupData {
	reminderID := "rem-1"
	spendingCopy := spending
	return &FullBackupData{
		Version: spendingBackupVersion,
		Transactions: []model.Transaction{
			{
				ID:                    "tx-1",
				AccountID:             "acc-1",
				Type:                  "expense",
				Source:                "reminder",
				ReminderID:            &reminderID,
				Amount:                amount,
				PrincipalAmount:       principal,
				InterestAmount:        interest,
				SpendingPolicyVersion: model.SpendingPolicyVersionPayment,
				SpendingAmount:        &spendingCopy,
				PrincipalSpendingMode: model.PrincipalSpendingOnPayment,
				InterestSpendingMode:  model.InterestSpendingNewExpense,
			},
		},
	}
}

func TestValidateBackupSpendingRejectsAllExactFloatRoundingSplitCounterexample(t *testing.T) {
	principal := money.FromCents(3518437208883200)
	interest := money.FromCents(2)
	inflated := money.FromCents(3518437208883203)
	for name, v := range map[string]money.Amount{
		"principal": principal, "interest": interest, "inflated": inflated,
	} {
		if !exactBackupSpendingMoney(v) {
			t.Fatalf("fixture %s expected to be individually exact", name)
		}
	}
	if err := validateBackupSpending(makeSpendingBackupTx(principal, interest, inflated, inflated)); err == nil {
		t.Fatal("accepted payment split where principal + interest != amount (3518437208883200 + 2 != 3518437208883203)")
	}
}

func TestValidateBackupSpendingPropertyExactIntegerConservation(t *testing.T) {
	rng := rand.New(rand.NewPCG(20261207, 2))
	bases := []int64{0, 1000, 3518437208883190}
	for i := 0; i < 1500; i++ {
		base := bases[i%len(bases)]
		pCents := base + rng.Int64N(50)
		iCents := rng.Int64N(50)
		drift := rng.Int64N(3) - 1 // -1, 0, +1
		aCents := pCents + iCents + drift
		if aCents <= 0 {
			continue
		}
		pMinor, errP := money.NewMinor(pCents)
		iMinor, errI := money.NewMinor(iCents)
		aMinor, errA := money.NewMinor(aCents)
		if errP != nil || errI != nil || errA != nil {
			continue
		}
		pAmt, errP := money.FromMinor(pMinor)
		iAmt, errI := money.FromMinor(iMinor)
		aAmt, errA := money.FromMinor(aMinor)
		if errP != nil || errI != nil || errA != nil {
			continue
		}
		err := validateBackupSpending(makeSpendingBackupTx(pAmt, iAmt, aAmt, aAmt))
		wantOK := drift == 0
		if wantOK && err != nil {
			t.Fatalf("valid split (%d + %d = %d) rejected: %v", pCents, iCents, aCents, err)
		}
		if !wantOK && err == nil {
			t.Fatalf("invalid split (%d + %d != %d) accepted", pCents, iCents, aCents)
		}
	}
}
