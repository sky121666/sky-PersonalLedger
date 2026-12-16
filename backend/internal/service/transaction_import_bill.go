package service

import (
	"bytes"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/sky/personal-ledger/internal/money"
	"golang.org/x/text/encoding/simplifiedchinese"
)

type billTable struct {
	format   string
	columns  map[string]int
	rows     []transactionImportCandidate
	skipped  map[string][]int
	reasons  []string
	count    int
	workbook bool
}

var normalizeBillHeader = strings.NewReplacer("（", "(", "）", ")", " ", "", "\ufeff", "")

func parseBillCSV(data []byte) (string, []transactionImportCandidate, error) {
	if !utf8.Valid(data) {
		decoded, err := simplifiedchinese.GBK.NewDecoder().Bytes(data)
		if err != nil || bytes.Contains(decoded, []byte("\ufffd")) {
			return "", nil, ErrTransactionImportFormat
		}
		data = decoded
	}
	// Explanatory lines can contain unescaped quotes. Start CSV parsing at the actual header.
	for line := 1; line <= 100 && len(data) > 0; line++ {
		raw, rest, _ := bytes.Cut(data, []byte("\n"))
		if (bytes.Contains(raw, []byte("收/支")) || bytes.Contains(raw, []byte("收支"))) && bytes.Contains(raw, []byte("状态")) {
			if len(raw) > 8192 {
				return "", nil, ErrTransactionImportFormat
			}
			data = bytes.TrimPrefix(data, []byte("\ufeff"))
			reader := csv.NewReader(bytes.NewReader(data))
			reader.FieldsPerRecord = -1
			reader.TrimLeadingSpace = true
			header, err := reader.Read()
			if err != nil {
				return "", nil, ErrTransactionImportFormat
			}
			var table billTable
			if err = table.header(header); err != nil {
				return "", nil, err
			}
			if table.format != "" {
				if bytes.Count(data, []byte(",")) > 64*(transactionImportMaxRows+200) {
					return "", nil, ErrTransactionImportRowsLimit
				}
				for {
					record, err := reader.Read()
					if err == io.EOF {
						break
					}
					if err != nil {
						return "", nil, ErrTransactionImportFormat
					}
					n, _ := reader.FieldPos(0)
					if err = table.add(line+n-1, record); err != nil {
						return "", nil, err
					}
				}
				return table.finish()
			}
		}
		data = rest
	}
	return "", nil, nil
}

func (b *billTable) header(record []string) error {
	cols := map[string]int{}
	duplicate := false
	for i, name := range record {
		key := normalizeBillHeader.Replace(strings.TrimSpace(name))
		switch key {
		case "交易时间", "交易创建时间":
			key = "date"
		case "交易类型", "交易分类", "类型":
			key = "kind"
		case "交易对方":
			key = "party"
		case "商品", "商品说明", "商品名称":
			key = "item"
		case "收/支", "收支":
			key = "direction"
		case "金额(元)", "金额":
			key = "amount"
		case "当前状态", "交易状态":
			key = "status"
		case "成功退款(元)":
			key = "refund"
		case "交易单号", "交易订单号", "交易号":
			key = "order"
		default:
			continue
		}
		if _, ok := cols[key]; ok {
			duplicate = true
		}
		cols[key] = i
		if key == "status" {
			if strings.TrimSpace(name) == "当前状态" {
				b.format = "wechat"
			} else {
				b.format = "alipay"
			}
		}
	}
	if _, ok := cols["direction"]; !ok || b.format == "" {
		b.format = ""
		return nil
	}
	if duplicate || (b.workbook && b.format != "wechat") {
		return ErrTransactionImportFormat
	}
	for _, key := range []string{"date", "direction", "amount", "kind", "status"} {
		if _, ok := cols[key]; !ok {
			return ErrTransactionImportFormat
		}
	}
	b.columns = cols
	b.skipped = make(map[string][]int)
	return nil
}

var stripBillCurrency = strings.NewReplacer("¥", "", "￥", "", ",", "", "元", "")
var billAmount = regexp.MustCompile(`^[¥￥]?\s*([0-9]+|[0-9]{1,3}(,[0-9]{3})+)(\.[0-9]{1,2})?元?$`)
var billOrder = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
var billFooter = regexp.MustCompile(`^(-{3,}|={3,}|说明[:：]|注[:：]|温馨提示|共[ 0-9]+笔|共计|合计|交易笔数|已?(收入|支出)[:：]|不计收支[:：]|导出时间[:：]|[0-9]+[.、])`)

func billDate(value string, workbook bool) string {
	for _, layout := range []string{"2006-1-2 15:04:05", "2006-1-2 15:04", "2006-1-2"} {
		if d, err := time.Parse(layout, strings.ReplaceAll(value, "/", "-")); err == nil {
			return d.Format("2006-01-02 15:04:05")
		}
	}
	if workbook {
		if serial, err := strconv.ParseFloat(value, 64); err == nil && serial >= 36526 && serial < 73051 {
			return time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC).Add(time.Duration(serial*86400+0.5) * time.Second).Format("2006-01-02 15:04:05")
		}
	}
	return ""
}

func billSkipReason(kind, status, direction, item string) string {
	for _, word := range []string{"退款", "退回", "退还", "转账", "转帐", "提现", "余额充值", "还款", "失败", "关闭", "撤销", "取消", "不计收支", "不计入收支"} {
		if strings.Contains(kind, word) || strings.Contains(status, word) || strings.Contains(direction, word) || ((word == "退款" || word == "转账") && strings.HasPrefix(item, word)) {
			return word
		}
	}
	if kind == "充值" {
		return "充值"
	}
	if direction == "/" || direction == "其他" {
		return "不计收支"
	}
	return ""
}

func (b *billTable) add(n int, record []string) error {
	if len(record) > 64 {
		return ErrTransactionImportFormat
	}
	for _, field := range record {
		if len(field) > 16384 || strings.ContainsRune(field, 0) {
			return ErrTransactionImportFormat
		}
	}
	if csvRecordIsEmpty(record) {
		return nil
	}
	if b.format == "" {
		return b.header(record)
	}
	get := func(key string) string { return importCSVValue(record, b.columns, key) }
	if billFooter.MatchString(strings.TrimSpace(record[0])) && get("direction") == "" && get("amount") == "" {
		return nil
	}
	b.count++
	if b.count > transactionImportMaxRows {
		return ErrTransactionImportRowsLimit
	}
	kind, status, direction, item := get("kind"), get("status"), get("direction"), get("item")
	reason := billSkipReason(kind, status, direction, item)
	if refund := get("refund"); refund != "" && refund != "/" {
		if cents, err := money.CentsFromDecimalString(stripBillCurrency.Replace(refund)); !billAmount.MatchString(refund) || err != nil || cents != 0 {
			reason = "退款"
		}
	}
	if reason != "" {
		if len(b.skipped[reason]) == 0 {
			b.reasons = append(b.reasons, reason)
		}
		b.skipped[reason] = append(b.skipped[reason], n)
		return nil
	}
	c := transactionImportCandidate{Row: n, Channel: true}
	input := &c.Input
	input.TransactionDate = billDate(get("date"), b.workbook)
	switch direction {
	case "收入":
		input.Type = "income"
	case "支出":
		input.Type = "expense"
	default:
		c.ParseErrors = append(c.ParseErrors, "收支方向不明确")
	}
	switch status {
	case "交易成功", "交易完成", "已完成":
	case "支付成功", "已支付", "付款成功", "已付款":
		if direction != "支出" {
			c.ParseErrors = append(c.ParseErrors, "付款状态与收支方向不符")
		}
	case "收款成功", "已收款", "已到账", "已入账":
		if direction != "收入" {
			c.ParseErrors = append(c.ParseErrors, "收款状态与收支方向不符")
		}
	default:
		c.ParseErrors = append(c.ParseErrors, "交易状态未确认完成")
	}
	if kind == "" || kind == "/" || kind == "未知" {
		c.ParseErrors = append(c.ParseErrors, "交易类型不明确")
	}
	raw := get("amount")
	if billAmount.MatchString(raw) {
		cents, err := money.CentsFromDecimalString(stripBillCurrency.Replace(raw))
		if err == nil && cents > 0 {
			if amount := money.FromCents(cents); amount.IsValid() && amount.Cents() == cents {
				input.Amount = amount
			}
		}
	}
	if input.Amount <= 0 {
		c.ParseErrors = append(c.ParseErrors, "金额须为正数，最多两位小数")
	}
	c.Party = get("party")
	input.Remark = strings.Join(uniqueStringsInOrder([]string{c.Party, item}), " ")
	order := strings.TrimPrefix(get("order"), "'")
	if billOrder.MatchString(order) && strings.Trim(order, "0-_") != "" && !strings.EqualFold(order, "null") && !strings.EqualFold(order, "none") && !strings.EqualFold(order, "NA") {
		hash := sha256.Sum256([]byte(b.format + ":" + order))
		c.OrderHash = hex.EncodeToString(hash[:])
	} else {
		c.Warnings = append(c.Warnings, "缺少可靠交易单号，仅能识别原文件原行重复，请核对")
	}
	b.rows = append(b.rows, c)
	return nil
}

func (b *billTable) finish() (string, []transactionImportCandidate, error) {
	if b.count == 0 {
		return "", nil, ErrTransactionImportFormat
	}
	if len(b.rows) == 0 {
		b.rows = append(b.rows, transactionImportCandidate{SummaryOnly: true, Channel: true, Row: b.skipped[b.reasons[0]][0], ParseErrors: []string{"没有可导入的已完成收支"}})
	}
	// Keep the summary on a row that survives the invalid-first preview cap.
	target := 0
	for i, row := range b.rows {
		if len(row.ParseErrors) > 0 || row.Input.TransactionDate == "" {
			target = i
			break
		}
	}
	for _, reason := range b.reasons {
		lines := b.skipped[reason]
		b.rows[target].Warnings = append(b.rows[target].Warnings, fmt.Sprintf("已跳过%s记录 %d 笔（原文件行号 %v）", reason, len(lines), lines[:min(5, len(lines))]))
	}
	return b.format, b.rows, nil
}
