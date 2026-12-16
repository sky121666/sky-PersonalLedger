package service

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
)

const (
	maxBackupTotalRecordCount = 100_000
	maxBackupJSONDepth        = 64
	maxBackupTopLevelFields   = 128
)

var backupCollectionRecordLimits = map[string]int{
	"recurring_transactions": 10_000,

	"budget_revisions":    100_000,
	"net_worth_decisions": 100_000,

	"inventory_categories": 100_000,
	"inventory_items":      100_000,
	"inventory_batches":    100_000,
	"inventory_requests":   100_000,

	"debt_plans":         10_000,
	"debt_operations":    100_000,
	"debt_allocations":   100_000,
	"repayment_requests": 100_000,
	"accounts":           10_000,
	"categories":         10_000,
	"transactions":       100_000,
	"budgets":            10_000,
	"reminders":          10_000,
	"lendings":           10_000,
	"lending_records":    50_000,
	"templates":          10_000,
	"tags":               10_000,
	"family_members":     10_000,
	"ai_reports":         10_000,
	"account_logs":       100_000,
	"notification_logs":  100_000,
	"attachments":        maxBackupAttachmentCount,
}

var backupJSONTopLevelFields = map[string]string{
	"recurring_transactions": "recurring_transactions",

	"budget_revisions":    "budget_revisions",
	"net_worth_decisions": "net_worth_decisions",

	"inventory_categories":  "inventory_categories",
	"inventory_items":       "inventory_items",
	"inventory_batches":     "inventory_batches",
	"inventory_requests":    "inventory_requests",
	"inventory_initialized": "inventory_initialized",

	"debt_plans":              "debt_plans",
	"debt_operations":         "debt_operations",
	"debt_allocations":        "debt_allocations",
	"repayment_requests":      "repayment_requests",
	"repayment_request_count": "repayment_request_count",
	"version":                 "version",
	"exported_at":             "exported_at",
	"source_user_id":          "source_user_id",
	"user_profile":            "user_profile",
	"accounts":                "accounts",
	"categories":              "categories",
	"transactions":            "transactions",
	"budgets":                 "budgets",
	"reminders":               "reminders",
	"lendings":                "lendings",
	"lending_records":         "lending_records",
	"templates":               "templates",
	"tags":                    "tags",
	"family_members":          "family_members",
	"ai_reports":              "ai_reports",
	"account_logs":            "account_logs",
	"notification_logs":       "notification_logs",
	"notification_settings":   "notification_settings",
	"attachments":             "attachments",
}

var backupJSONStructFieldAliases = map[string]string{
	"RecurringTransactions": "recurring_transactions",

	"BudgetRevisions":   "budget_revisions",
	"NetWorthDecisions": "net_worth_decisions",

	"InventoryCategories":  "inventory_categories",
	"InventoryItems":       "inventory_items",
	"InventoryBatches":     "inventory_batches",
	"InventoryRequests":    "inventory_requests",
	"InventoryInitialized": "inventory_initialized",

	"DebtPlans":             "debt_plans",
	"DebtOperations":        "debt_operations",
	"DebtAllocations":       "debt_allocations",
	"RepaymentRequests":     "repayment_requests",
	"RepaymentRequestCount": "repayment_request_count",
	"Version":               "version",
	"ExportedAt":            "exported_at",
	"SourceUserID":          "source_user_id",
	"UserProfile":           "user_profile",
	"Accounts":              "accounts",
	"Categories":            "categories",
	"Transactions":          "transactions",
	"Budgets":               "budgets",
	"Reminders":             "reminders",
	"Lendings":              "lendings",
	"LendingRecords":        "lending_records",
	"Templates":             "templates",
	"Tags":                  "tags",
	"FamilyMembers":         "family_members",
	"AIReports":             "ai_reports",
	"AccountLogs":           "account_logs",
	"NotificationLogs":      "notification_logs",
	"NotificationSettings":  "notification_settings",
	"Attachments":           "attachments",
}

type backupAttachmentsJSONState uint8

const (
	backupAttachmentsMissing backupAttachmentsJSONState = iota
	backupAttachmentsNull
	backupAttachmentsArray
)

type backupJSONEnvelope struct {
	version                             string
	attachmentsState                    backupAttachmentsJSONState
	notificationCredentialFieldsPresent bool
}

// preflightBackupJSON tokenizes the envelope and every collection before the
// large model slices are allocated by json.Unmarshal. Counts are checked
// before each element is scanned, so dense arrays fail close to their limit.
func preflightBackupJSON(data []byte) (backupJSONEnvelope, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()

	opening, err := decoder.Token()
	if err != nil {
		return backupJSONEnvelope{}, invalidBackupJSON(err)
	}
	if delimiter, ok := opening.(json.Delim); !ok || delimiter != '{' {
		return backupJSONEnvelope{}, invalidBackupJSON(errors.New("backup root must be an object"))
	}

	envelope := backupJSONEnvelope{attachmentsState: backupAttachmentsMissing}
	seenKnownFields := make(map[string]struct{}, len(backupCollectionRecordLimits)+1)
	collectionStates := map[string]backupAttachmentsJSONState{}
	totalRecords := 0
	topLevelFields := 0
	spending := backupSpendingJSONState{}

	for decoder.More() {
		topLevelFields++
		if topLevelFields > maxBackupTopLevelFields {
			return backupJSONEnvelope{}, invalidBackupJSON(errors.New("too many top-level fields"))
		}

		keyToken, err := decoder.Token()
		if err != nil {
			return backupJSONEnvelope{}, invalidBackupJSON(err)
		}
		key, ok := keyToken.(string)
		if !ok {
			return backupJSONEnvelope{}, invalidBackupJSON(errors.New("invalid top-level field name"))
		}
		if canonicalKey, known := canonicalBackupJSONField(key); known {
			if key != canonicalKey {
				return backupJSONEnvelope{}, invalidBackupJSON(fmt.Errorf("non-canonical %s field", canonicalKey))
			}
			if _, duplicate := seenKnownFields[canonicalKey]; duplicate {
				return backupJSONEnvelope{}, invalidBackupJSON(fmt.Errorf("duplicate %s field", canonicalKey))
			}
			seenKnownFields[canonicalKey] = struct{}{}
		}

		collectionLimit, isCollection := backupCollectionRecordLimits[key]

		switch {
		case key == "version":
			versionToken, err := decoder.Token()
			if err != nil {
				return backupJSONEnvelope{}, invalidBackupJSON(err)
			}
			version, ok := versionToken.(string)
			if !ok || len(version) > 16 {
				return backupJSONEnvelope{}, invalidBackupJSON(errors.New("invalid backup version"))
			}
			envelope.version = version

		case key == "attachments":
			state, err := scanBackupCollection(decoder, key, collectionLimit, &totalRecords, &spending)
			if err != nil {
				return backupJSONEnvelope{}, err
			}
			envelope.attachmentsState = state

		case key == "inventory_initialized":
			token, err := decoder.Token()
			if err != nil {
				return backupJSONEnvelope{}, invalidBackupJSON(err)
			}
			if _, ok := token.(bool); !ok {
				return backupJSONEnvelope{}, invalidBackupJSON(errors.New("inventory_initialized must be a boolean"))
			}

		case key == "repayment_request_count":
			token, err := decoder.Token()
			if err != nil {
				return backupJSONEnvelope{}, invalidBackupJSON(err)
			}
			number, ok := token.(json.Number)
			if !ok {
				return backupJSONEnvelope{}, invalidBackupJSON(errors.New("repayment_request_count must be an integer"))
			}
			count, err := number.Int64()
			if err != nil || count < 0 || count > int64(backupCollectionRecordLimits["repayment_requests"]) {
				return backupJSONEnvelope{}, invalidBackupJSON(errors.New("invalid repayment_request_count"))
			}
			value := int(count)
			spending.declaredRequestCount = &value

		case key == "notification_settings":
			credentialsPresent, err := scanBackupNotificationSettings(decoder)
			if err != nil {
				return backupJSONEnvelope{}, err
			}
			envelope.notificationCredentialFieldsPresent = credentialsPresent

		case isCollection:
			state, err := scanBackupCollection(decoder, key, collectionLimit, &totalRecords, &spending)
			if err != nil {
				return backupJSONEnvelope{}, err
			}
			collectionStates[key] = state

		default:
			if err := skipBackupJSONValue(decoder, 1); err != nil {
				return backupJSONEnvelope{}, invalidBackupJSON(err)
			}
		}
	}

	closing, err := decoder.Token()
	if err != nil {
		return backupJSONEnvelope{}, invalidBackupJSON(err)
	}
	if delimiter, ok := closing.(json.Delim); !ok || delimiter != '}' {
		return backupJSONEnvelope{}, invalidBackupJSON(errors.New("invalid backup object"))
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		if err == nil {
			err = errors.New("trailing JSON value")
		}
		return backupJSONEnvelope{}, invalidBackupJSON(err)
	}

	switch envelope.version {
	case "2.1":
		if envelope.attachmentsState == backupAttachmentsArray {
			return backupJSONEnvelope{}, invalidBackupJSON(errors.New("backup version 2.1 cannot contain an attachment manifest"))
		}
	case "2.2":
		if envelope.attachmentsState != backupAttachmentsArray {
			return backupJSONEnvelope{}, invalidBackupJSON(errors.New("backup version 2.2 requires an attachment array"))
		}
	case "2.3", currentBackupVersion, managedDebtBackupVersion, inventoryBackupVersion, inventoryDeletionBackupVersion, importDedupBackupVersion, creationIntentBackupVersion, spendingBackupVersion, budgetNetBackupVersion:
		// Version 2.3 makes attachment inclusion explicit: null means the
		// backup did not include file data, while an array is an authoritative
		// attachment manifest (including an intentionally empty one).
		if envelope.attachmentsState == backupAttachmentsMissing {
			return backupJSONEnvelope{}, invalidBackupJSON(errors.New("backup requires an explicit attachment value"))
		}
		if envelope.notificationCredentialFieldsPresent {
			return backupJSONEnvelope{}, invalidBackupJSON(errors.New("backup cannot contain notification credentials"))
		}
	default:
		return backupJSONEnvelope{}, invalidBackupJSON(errors.New("unsupported backup version"))
	}
	if envelope.version != budgetNetBackupVersion {
		for _, field := range []string{"budget_revisions", "net_worth_decisions"} {
			if _, exists := seenKnownFields[field]; exists {
				return backupJSONEnvelope{}, invalidBackupJSON(fmt.Errorf("legacy backup cannot contain %s", field))
			}
		}
	}
	if hasBackupSpendingEvidence(envelope.version) {
		if spending.incomplete != nil {
			return backupJSONEnvelope{}, invalidBackupJSON(spending.incomplete)
		}
		if spending.declaredRequestCount == nil || *spending.declaredRequestCount != spending.repaymentRequestCount {
			return backupJSONEnvelope{}, invalidBackupJSON(errors.New("repayment request count is missing or inconsistent"))
		}
	} else if spending.present || spending.declaredRequestCount != nil {
		return backupJSONEnvelope{}, invalidBackupJSON(errors.New("legacy backup cannot contain spending policy fields"))
	}
	if state, present := collectionStates["recurring_transactions"]; present && (state != backupAttachmentsArray || !hasBackupImportEvidence(envelope.version)) {
		return backupJSONEnvelope{}, invalidBackupJSON(errors.New("invalid recurring transactions collection"))
	}
	// Every real 2.1 exporter emitted these nine collections, even when empty.
	// Family/AI collections and logs were added later without a 2.1 version
	// bump, so they cannot be required for the original 2.1 envelope.
	required := []string{"accounts", "categories", "transactions", "budgets", "reminders", "lendings", "lending_records", "templates", "tags"}
	if envelope.version == creationIntentBackupVersion || hasBackupSpendingEvidence(envelope.version) {
		required = append(required, "repayment_requests")
		if collectionStates["repayment_requests"] != backupAttachmentsArray {
			return backupJSONEnvelope{}, invalidBackupJSON(errors.New("creation intents must be an explicit array"))
		}
	}
	if envelope.version != "2.1" {
		required = append(required, "family_members", "ai_reports", "account_logs", "notification_logs")
	}
	if envelope.version == budgetNetBackupVersion {
		for _, field := range []string{"budget_revisions", "net_worth_decisions"} {
			required = append(required, field)
			if collectionStates[field] != backupAttachmentsArray {
				return backupJSONEnvelope{}, invalidBackupJSON(fmt.Errorf("%s must be an explicit array", field))
			}
		}
	}
	if envelope.version == managedDebtBackupVersion || isInventoryBackupVersion(envelope.version) || hasBackupImportEvidence(envelope.version) {
		required = append(required, "debt_plans", "debt_operations", "debt_allocations")
	} else {
		for _, field := range []string{"debt_plans", "debt_operations", "debt_allocations"} {
			if _, exists := seenKnownFields[field]; exists {
				return backupJSONEnvelope{}, invalidBackupJSON(errors.New("legacy backup cannot contain debt evidence"))
			}
		}
	}
	inventoryFields := []string{"inventory_categories", "inventory_items", "inventory_batches", "inventory_requests", "inventory_initialized"}
	inventoryPresent := false
	for _, field := range inventoryFields {
		if _, exists := seenKnownFields[field]; exists {
			inventoryPresent = true
		}
	}
	for _, field := range inventoryFields {
		if isInventoryBackupVersion(envelope.version) || (hasBackupImportEvidence(envelope.version) && inventoryPresent) {
			required = append(required, field)
			if field != "inventory_initialized" && collectionStates[field] != backupAttachmentsArray {
				return backupJSONEnvelope{}, invalidBackupJSON(fmt.Errorf("%s must be an explicit array", field))
			}
		} else if _, exists := seenKnownFields[field]; exists {
			return backupJSONEnvelope{}, invalidBackupJSON(fmt.Errorf("legacy backup cannot contain inventory"))
		}
	}
	for _, field := range required {
		if _, exists := seenKnownFields[field]; !exists {
			return backupJSONEnvelope{}, invalidBackupJSON(fmt.Errorf("backup version %s requires %s", envelope.version, field))
		}
	}

	return envelope, nil
}

func scanBackupNotificationSettings(decoder *json.Decoder) (bool, error) {
	opening, err := decoder.Token()
	if err != nil {
		return false, invalidBackupJSON(err)
	}
	if opening == nil {
		return false, nil
	}
	if delimiter, ok := opening.(json.Delim); !ok || delimiter != '{' {
		return false, invalidBackupJSON(errors.New("notification_settings must be an object or null"))
	}

	credentialsPresent := false
	for decoder.More() {
		keyToken, err := decoder.Token()
		if err != nil {
			return false, invalidBackupJSON(err)
		}
		key, ok := keyToken.(string)
		if !ok {
			return false, invalidBackupJSON(errors.New("invalid notification setting field name"))
		}
		if isNotificationCredentialBackupField(key) {
			credentialsPresent = true
		}
		if err := skipBackupJSONValue(decoder, 1); err != nil {
			return false, invalidBackupJSON(err)
		}
	}
	closing, err := decoder.Token()
	if err != nil {
		return false, invalidBackupJSON(err)
	}
	if delimiter, ok := closing.(json.Delim); !ok || delimiter != '}' {
		return false, invalidBackupJSON(errors.New("invalid notification_settings object"))
	}
	return credentialsPresent, nil
}

func isNotificationCredentialBackupField(value string) bool {
	for _, field := range []string{
		"wecom_webhook", "WecomWebhook",
		"dingtalk_webhook", "DingtalkWebhook",
		"dingtalk_secret", "DingtalkSecret",
		"smtp_password", "SmtpPassword",
		"webhook_url", "WebhookURL",
		"webhook_secret", "WebhookSecret",
	} {
		if strings.EqualFold(value, field) {
			return true
		}
	}
	return false
}

func canonicalBackupJSONField(value string) (string, bool) {
	if canonical, exists := backupJSONTopLevelFields[value]; exists {
		return canonical, true
	}
	for _, canonical := range backupJSONTopLevelFields {
		if strings.EqualFold(value, canonical) {
			return canonical, true
		}
	}
	for alias, canonical := range backupJSONStructFieldAliases {
		if strings.EqualFold(value, alias) {
			return canonical, true
		}
	}
	return "", false
}

func scanBackupCollection(decoder *json.Decoder, field string, limit int, totalRecords *int, spending *backupSpendingJSONState) (backupAttachmentsJSONState, error) {
	opening, err := decoder.Token()
	if err != nil {
		return backupAttachmentsMissing, invalidBackupJSON(err)
	}
	if opening == nil {
		return backupAttachmentsNull, nil
	}
	delimiter, ok := opening.(json.Delim)
	if !ok || delimiter != '[' {
		return backupAttachmentsMissing, invalidBackupJSON(fmt.Errorf("%s must be an array or null", field))
	}

	count := 0
	for decoder.More() {
		count++
		*totalRecords++
		if count > limit {
			return backupAttachmentsMissing, backupRecordLimitError(field, limit)
		}
		if *totalRecords > maxBackupTotalRecordCount {
			return backupAttachmentsMissing, backupRecordLimitError("total", maxBackupTotalRecordCount)
		}
		var err error
		if field == "transactions" || field == "reminders" {
			err = scanBackupSpendingRow(decoder, field, spending)
		} else if field == "budget_revisions" || field == "net_worth_decisions" {
			err = scanBackup211Row(decoder, field)
		} else {
			err = skipBackupJSONValue(decoder, 1)
		}
		if field == "repayment_requests" {
			spending.repaymentRequestCount++
		}
		if err != nil {
			return backupAttachmentsMissing, invalidBackupJSON(err)
		}
	}

	closing, err := decoder.Token()
	if err != nil {
		return backupAttachmentsMissing, invalidBackupJSON(err)
	}
	if delimiter, ok := closing.(json.Delim); !ok || delimiter != ']' {
		return backupAttachmentsMissing, invalidBackupJSON(fmt.Errorf("invalid %s array", field))
	}
	return backupAttachmentsArray, nil
}

func skipBackupJSONValue(decoder *json.Decoder, depth int) error {
	if depth > maxBackupJSONDepth {
		return errors.New("backup JSON is too deeply nested")
	}
	token, err := decoder.Token()
	if err != nil {
		return err
	}
	delimiter, ok := token.(json.Delim)
	if !ok {
		return nil
	}

	switch delimiter {
	case '{':
		for decoder.More() {
			key, err := decoder.Token()
			if err != nil {
				return err
			}
			if _, ok := key.(string); !ok {
				return errors.New("invalid object field name")
			}
			if err := skipBackupJSONValue(decoder, depth+1); err != nil {
				return err
			}
		}
		closing, err := decoder.Token()
		if err != nil {
			return err
		}
		if closing != json.Delim('}') {
			return errors.New("invalid JSON object")
		}
		return nil

	case '[':
		for decoder.More() {
			if err := skipBackupJSONValue(decoder, depth+1); err != nil {
				return err
			}
		}
		closing, err := decoder.Token()
		if err != nil {
			return err
		}
		if closing != json.Delim(']') {
			return errors.New("invalid JSON array")
		}
		return nil

	default:
		return errors.New("unexpected JSON delimiter")
	}
}

func invalidBackupJSON(cause error) error {
	return fmt.Errorf("%w: %v", ErrInvalidBackupFormat, cause)
}

func backupRecordLimitError(field string, limit int) error {
	return fmt.Errorf("%w: %w: %s exceeds %d records", ErrInvalidBackupFormat, ErrBackupRecordLimitExceeded, field, limit)
}
