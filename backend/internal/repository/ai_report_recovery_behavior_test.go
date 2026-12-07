package repository

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
)

func TestAIReportRecoveryPreservesActiveTerminalAndOtherUserTasks(t *testing.T) {
	repos, owner, other := newBehaviorFixture(t)
	start := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	end := start.AddDate(0, 1, 0)
	for _, row := range []model.AIReport{
		{ID: "running", UserID: owner.ID, Status: "running"},
		{ID: "pending", UserID: owner.ID, Status: "pending"},
		{ID: "active", UserID: owner.ID, Status: "running"},
		{ID: "completed", UserID: owner.ID, Status: "completed"},
		{ID: "failed", UserID: owner.ID, Status: "failed"},
		{ID: "deleted", UserID: owner.ID, Status: "running"},
		{ID: "foreign", UserID: other.ID, Status: "pending"},
	} {
		row.ReportType, row.PeriodStart, row.PeriodEnd = "monthly", start, end
		row.SnapshotJSON, row.ContentJSON, row.ErrorMessage = `{"expense":123}`, "original content", "original message"
		if err := repos.AIReport.Create(&row); err != nil {
			t.Fatal(err)
		}
		if row.ID == "deleted" {
			if err := repos.AIReport.Delete(&row); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := repos.AIReport.FailInterrupted(&owner.ID, []string{"active"}, "restart interrupted task"); err != nil {
		t.Fatal(err)
	}
	var stored []model.AIReport
	if err := repos.AIReport.db.Unscoped().Find(&stored).Error; err != nil {
		t.Fatal(err)
	}
	wantStatus := map[string]string{"running": "failed", "pending": "failed", "active": "running", "completed": "completed", "failed": "failed", "deleted": "running", "foreign": "pending"}
	if len(stored) != len(wantStatus) {
		t.Fatalf("recovery inserted or removed history: %+v", stored)
	}
	for _, row := range stored {
		message := "original message"
		if row.ID == "running" || row.ID == "pending" {
			message = "restart interrupted task"
		}
		if row.Status != wantStatus[row.ID] || row.ErrorMessage != message || row.ContentJSON != "original content" || row.SnapshotJSON != `{"expense":123}` {
			t.Fatalf("recovery changed protected task/payload: %+v", row)
		}
	}
	// Remove interrupted tasks from the active list. The history must still
	// prevent redispatch; deleting a report does not authorize another request.
	for _, id := range []string{"running", "pending"} {
		if err := repos.AIReport.Delete(&model.AIReport{ID: id}); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		name, reportType, message string
		user                      uint
		start, end                time.Time
		want                      bool
	}{
		{"deleted history", "monthly", "restart interrupted task", owner.ID, start, end, true},
		{"other user", "monthly", "restart interrupted task", other.ID, start, end, false},
		{"other type", "weekly", "restart interrupted task", owner.ID, start, end, false},
		{"other start", "monthly", "restart interrupted task", owner.ID, start.Add(time.Second), end, false},
		{"other end", "monthly", "restart interrupted task", owner.ID, start, end.Add(time.Second), false},
		{"other cause", "monthly", "provider error", owner.ID, start, end, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			blocked, err := repos.AIReport.HasInterruptedPeriod(tc.user, tc.reportType, tc.start, tc.end, tc.message)
			if err != nil || blocked != tc.want {
				t.Fatalf("redispatch block=%v want=%v err=%v", blocked, tc.want, err)
			}
		})
	}
	if err := repos.AIReport.FailInterrupted(nil, nil, "global restart"); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"active", "foreign"} {
		row, err := repos.AIReport.GetByID(id)
		if err != nil || row.Status != "failed" || row.ErrorMessage != "global restart" {
			t.Fatalf("global recovery missed task: %+v %v", row, err)
		}
	}
}

func TestAIReportCancelledRecoveryAndCompletionPreserveRunningTask(t *testing.T) {
	repos, owner, _ := newBehaviorFixture(t)
	report := &model.AIReport{ID: "cancelled-report", UserID: owner.ID, Status: "running", ReportType: "monthly", PeriodStart: time.Now(), PeriodEnd: time.Now(), SnapshotJSON: `{"expense":123}`}
	if err := repos.AIReport.Create(report); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	repo := NewAIReportRepository(repos.AIReport.db.WithContext(ctx))
	if err := repo.FailInterrupted(nil, nil, "cancelled recovery"); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled recovery=%v", err)
	}
	if blocked, err := repo.HasInterruptedPeriod(owner.ID, "monthly", report.PeriodStart, report.PeriodEnd, "cancelled recovery"); !errors.Is(err, context.Canceled) || blocked {
		t.Fatalf("cancelled guard returned block=%v err=%v", blocked, err)
	}
	report.Status, report.ContentJSON = "completed", "late content"
	if err := repo.Update(report); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled completion=%v", err)
	}
	stored, err := repos.AIReport.GetByID(report.ID)
	if err != nil || stored.Status != "running" || stored.ErrorMessage != "" || stored.ContentJSON != "" || !stored.UpdatedAt.Equal(report.UpdatedAt) {
		t.Fatalf("cancelled writes changed task: %+v %v", stored, err)
	}
}
