package service

import (
	"errors"
	"sync"

	"github.com/sky/personal-ledger/internal/model"
)

// This persisted explanation also identifies interrupted periods to dispatch.
// Keep it stable across process restarts and backup restores.
const aiReportInterruptedMessage = "AI report generation was interrupted before its final state was saved. Retry manually after checking report status; no model request was automatically repeated."

var errAIReportInterruptedManualRetry = errors.New("AI report generation was interrupted; retry this period manually")

// Report UUIDs identify tasks across service wrappers and connection pools.
// This lifecycle belongs to the single Go writer, independently of task age.
var aiReportActivity = struct {
	sync.Mutex
	active map[string]struct{}
}{active: make(map[string]struct{})}

func (s *AIReportService) createActiveReport(report *model.AIReport) (func(), error) {
	aiReportActivity.Lock()
	defer aiReportActivity.Unlock()
	// Recovery cannot see the committed running row before it is registered.
	if err := s.repo.Create(report); err != nil {
		return nil, err
	}
	aiReportActivity.active[report.ID] = struct{}{}
	var once sync.Once
	return func() {
		once.Do(func() {
			aiReportActivity.Lock()
			delete(aiReportActivity.active, report.ID)
			aiReportActivity.Unlock()
		})
	}, nil
}

func (s *AIReportService) recoverInterruptedReports(userID *uint) error {
	aiReportActivity.Lock()
	defer aiReportActivity.Unlock()
	activeIDs := make([]string, 0)
	for id := range aiReportActivity.active {
		activeIDs = append(activeIDs, id)
	}
	// Keep registration blocked through the conditional database update.
	return s.repo.FailInterrupted(userID, activeIDs, aiReportInterruptedMessage)
}

func (s *AIReportService) deleteInactiveReport(report *model.AIReport) error {
	aiReportActivity.Lock()
	defer aiReportActivity.Unlock()
	_, active := aiReportActivity.active[report.ID]
	if active || report.Status == "running" || report.Status == "pending" {
		return ErrAIReportRunning
	}
	return s.repo.Delete(report)
}

func (s *AIReportService) checkInterruptedReportDispatch(userID uint, req GenerateAIReportRequest) error {
	start, end, err := parseAIReportPeriod(req.PeriodStart, req.PeriodEnd)
	if err != nil {
		return err
	}
	if err := s.recoverInterruptedReports(&userID); err != nil {
		return err
	}
	interrupted, err := s.repo.HasInterruptedPeriod(userID, req.ReportType, start, end, aiReportInterruptedMessage)
	if err != nil {
		return err
	}
	if interrupted {
		return errAIReportInterruptedManualRetry
	}
	return nil
}
