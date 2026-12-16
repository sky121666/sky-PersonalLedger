package service

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"golang.org/x/text/encoding/simplifiedchinese"
)

const wxHeader = "交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注\n"
const wxExpense = "2026-06-15 11:30:00,商户消费,茶馆,茶,支出,￥12.30,零钱,支付成功,42000000000000000001\t,001,/\n"
const wxIncome = "2026/6/15 11:35,二维码收款,朋友,午餐,收入,5.60,零钱,已收款,42000000000000000002,002,/\n"

func TestTransactionImportBillLifecycle(t *testing.T) {
	f := newTransactionImportFixture(t)
	preview := func(data string) *TransactionImportPreview {
		p, err := f.service.Preview(f.user.ID, "微信.csv", strings.NewReader(data), f.account.ID)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	data := "\ufeff微信支付账单明细\n说明：仅供核对\n" + wxHeader + wxExpense + wxIncome + wxExpense
	for _, word := range []string{"已退款", "交易关闭", "支付失败", "转账", "不计收支"} {
		data += strings.Replace(wxExpense, "支付成功", word, 1)
	}
	p := preview(data + "------------------\n共8笔记录\n")
	if p.Format != "wechat" || p.ValidRows != 3 || p.DuplicateRows != 1 || p.Rows[0].Row != 4 || len(p.Rows[0].Warnings) != 5 || p.Rows[0].Amount.Cents() != 1230 {
		t.Fatalf("%+v", p)
	}
	stale := preview(wxHeader + wxIncome + wxExpense)
	if _, err := f.service.Validate(f.user.ID, p.ID); err != nil {
		t.Fatal(err)
	}
	committed, err := f.service.Commit(f.user.ID, p.ID)
	if err != nil || committed.CreatedRows != 2 {
		t.Fatalf("%+v %v", committed, err)
	}
	assertTransactionImportHasNoMutation(t, f, 93.30, 2)
	second, err := f.service.Commit(f.user.ID, stale.ID)
	if err != nil || second.CreatedRows != 0 || second.DuplicateRows != 2 {
		t.Fatalf("%+v %v", second, err)
	}
	if _, err = f.service.Rollback(f.user.ID, p.ID); err != nil {
		t.Fatal(err)
	}
	assertTransactionImportHasNoMutation(t, f, 100, 0)
	// Rollback leaves tombstones that continue to reserve the original fingerprints.
	if next := preview(wxHeader + wxIncome + wxExpense); next.DuplicateRows != 2 {
		t.Fatalf("%+v", next)
	}
}

func TestTransactionImportBillAccountAndInvalidRows(t *testing.T) {
	f := newTransactionImportFixture(t)
	for _, tc := range []struct {
		owner   uint
		account string
	}{{f.user.ID, ""}, {f.other.ID, f.account.ID}, {f.user.ID, "missing"}} {
		if _, err := f.service.Preview(tc.owner, "a.csv", strings.NewReader(wxHeader+wxExpense), tc.account); !errors.Is(err, ErrTransactionImportAccount) {
			t.Fatal(err)
		}
	}
	for _, bad := range []string{strings.Replace(wxExpense, "支付成功", "待确认", 1), strings.Replace(wxExpense, "12.30", "12.301", 1), strings.Replace(wxExpense, "支出", "未知", 1), strings.Replace(wxExpense, "支付成功", "已退款", 1), wxExpense + strings.Replace(wxExpense, "12.30", "12.31", 1)} {
		p, err := f.service.Preview(f.user.ID, "a.csv", strings.NewReader(wxHeader+bad), f.account.ID)
		if err != nil || p.InvalidRows == 0 {
			t.Fatalf("%+v %v", p, err)
		}
		if _, err = f.service.Commit(f.user.ID, p.ID); !errors.Is(err, ErrTransactionImportInvalidRows) {
			t.Fatal(err)
		}
	}
	p, err := f.service.Preview(f.user.ID, "a.csv", strings.NewReader(wxHeader+wxExpense), f.account.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err = f.repos.Transaction.DB().Model(f.account).Update("is_archived", true).Error; err != nil {
		t.Fatal(err)
	}
	if _, err = f.service.Commit(f.user.ID, p.ID); !errors.Is(err, ErrTransactionImportAccount) {
		t.Fatal(err)
	}
	if _, err = f.service.Preview(f.user.ID, "a.csv", strings.NewReader(wxHeader+wxExpense), f.account.ID); !errors.Is(err, ErrTransactionImportAccount) {
		t.Fatal(err)
	}
	assertTransactionImportHasNoMutation(t, f, 100, 0)
}

func TestTransactionImportBillGBKAndManual(t *testing.T) {
	f := newTransactionImportFixture(t)
	_, err := f.service.transactions.Create(f.user.ID, CreateTransactionRequest{Type: "expense", AccountID: f.account.ID, TransactionDate: "2026-06-15", Amount: 12.31, Remark: "餐厅"})
	if err != nil {
		t.Fatal(err)
	}
	header := "支付宝交易记录明细查询\n交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额（元）,收/付款方式,交易状态,交易订单号,商家订单号,备注\n"
	row := "2026-06-15 12:00:00,餐饮美食,餐厅,/,午餐,支出,12.30,余额,交易成功,/,111,/\n"
	data, err := simplifiedchinese.GBK.NewEncoder().String(header + row + row)
	if err != nil {
		t.Fatal(err)
	}
	p, err := f.service.Preview(f.user.ID, "ali.csv", strings.NewReader(data), f.account.ID)
	if err != nil || p.Format != "alipay" || p.ValidRows != 2 || p.DuplicateRows != 0 || !strings.Contains(strings.Join(p.Rows[0].Warnings, ""), "手记") {
		t.Fatalf("%+v %v", p, err)
	}
	if _, err := f.service.Commit(f.user.ID, p.ID); !errors.Is(err, ErrTransactionImportDecision) {
		t.Fatalf("unreviewed commit: %v", err)
	}
	assertTransactionImportHasNoMutation(t, f, 87.69, 0)
	review, err := f.service.Reconciliation(f.user.ID, p.ID, 0, 40)
	if err != nil || review.ReviewRows != 2 || review.Rows[0].State != "different" || len(review.Rows[0].Matches) != 1 || review.Rows[0].Matches[0].Linkable {
		t.Fatalf("%+v %v", review, err)
	}
	result, err := f.service.CommitReconciliation(f.user.ID, p.ID, TransactionImportReconciliationRequest{Revision: review.Revision, Decisions: []TransactionImportDecision{{Row: review.Rows[0].Row, Action: "create"}, {Row: review.Rows[1].Row, Action: "create"}}})
	if err != nil || result.CreatedRows != 2 {
		t.Fatalf("%+v %v", result, err)
	}
}

func TestTransactionImportBillRestore(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	original := seedBackupImport(t, f)
	_, imports := backupImportServices(f)
	p, err := imports.Preview(f.user.ID, "wx.csv", strings.NewReader(wxHeader+wxExpense), original.AccountID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = imports.Commit(f.user.ID, p.ID); err != nil {
		t.Fatal(err)
	}
	backup, err := f.service.CreateBackup(f.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(backup)
	if err != nil {
		t.Fatal(err)
	}
	if err = f.service.RestoreBackup(f.user.ID, writeRawBackupFile(t, payload)); err != nil {
		t.Fatal(err)
	}
	p, err = imports.Preview(f.user.ID, "different.csv", strings.NewReader(wxHeader+wxIncome+wxExpense), original.AccountID)
	if err != nil || p.DuplicateRows != 1 || !p.Rows[1].Duplicate {
		t.Fatalf("%+v %v", p, err)
	}
}

func billZip(t *testing.T, sheet, shared string) []byte {
	t.Helper()
	var buf bytes.Buffer
	writer := zip.NewWriter(&buf)
	for name, body := range map[string]string{"xl/worksheets/sheet1.xml": sheet, "xl/sharedStrings.xml": shared} {
		entry, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = entry.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestTransactionImportBillWorkbook(t *testing.T) {
	var sheet strings.Builder
	sheet.WriteString(`<worksheet><sheetData><row r="17">`)
	for _, key := range strings.Split(strings.TrimSpace(wxHeader), ",") {
		fmt.Fprintf(&sheet, `<c t="inlineStr"><is><t>%s</t></is></c>`, key)
	}
	sheet.WriteString(`</row><row r="18"><c><v>46000.5</v></c><c t="s"><v>0</v></c><c r="E18" t="str"><v>支出</v></c><c><v>12.30</v></c><c r="H18" t="str"><v>支付成功</v></c><c t="str"><v>42000000000000000001</v></c></row></sheetData></worksheet>`)
	shared := "<sst><si><r><t>商户</t></r><r><t>消费</t></r></si></sst>"
	f := newTransactionImportFixture(t)
	p, err := f.service.Preview(f.user.ID, "bill.xlsx", bytes.NewReader(billZip(t, sheet.String(), shared)), f.account.ID)
	if err != nil || p.Format != "wechat" || p.ValidRows != 1 || p.Rows[0].Row != 18 || !strings.Contains(p.Rows[0].TransactionDate, "T12:00:00") {
		t.Fatalf("%+v %v", p, err)
	}
	if _, err = f.service.Commit(f.user.ID, p.ID); err != nil {
		t.Fatal(err)
	}
	p, err = f.service.Preview(f.user.ID, "bill.csv", strings.NewReader(wxHeader+wxExpense), f.account.ID)
	if err != nil || p.DuplicateRows != 1 {
		t.Fatalf("%+v %v", p, err)
	}
	for _, bad := range []string{sheet.String() + "<", strings.Replace(sheet.String(), "E18", "XFD18", 1), strings.Replace(sheet.String(), "<v>0", "<v>123", 1), strings.Replace(sheet.String(), "<v>12.30", "<f>1+1</f><v>12.30", 1)} {
		if _, _, err = parseBillWorkbook(billZip(t, bad, shared)); !errors.Is(err, ErrTransactionImportFormat) {
			t.Fatal(err)
		}
	}
	if _, _, err = parseBillWorkbook(billZip(t, sheet.String(), "<sst><si><t>"+strings.Repeat("a", 16385)+"</t></si></sst>")); !errors.Is(err, ErrTransactionImportTooLarge) {
		t.Fatal(err)
	}
	if _, _, err = parseBillCSV([]byte(wxHeader + strings.Repeat(wxExpense, 10001))); !errors.Is(err, ErrTransactionImportRowsLimit) {
		t.Fatal(err)
	}
}

func TestTransactionImportBillHeaderBoundaries(t *testing.T) {
	generic := "日期,类型,金额,账户,备注\n2026-06-15,支出,1.23,现金,\"原始导出\n" + wxHeader + "\"\n"
	format, rows, err := parseTransactionImportFile("generic.csv", []byte(generic))
	if err != nil || format != "csv" || len(rows) != 1 {
		t.Fatalf("%s %+v %v", format, rows, err)
	}
	old := "交易号,商家订单号,交易创建时间,类型,交易对方,商品名称,金额（元）,收/支,交易状态,成功退款（元）,备注\n" +
		"123456,111,2026-06-15 12:00:00,消费,咖啡店,咖啡,12.30,支出,交易成功,2.30,/\n" +
		"123457,112,2026-06-15 12:00:00,消费,超市,水果,\"￥1,000.10\",支出,交易成功,0.00,/\n已支出：两笔\n"
	format, rows, err = parseBillCSV([]byte(old))
	if err != nil || format != "alipay" || len(rows) != 1 || rows[0].Input.Amount.Cents() != 100010 || len(rows[0].Warnings) != 1 {
		t.Fatalf("%s %+v %v", format, rows, err)
	}
	for _, data := range []string{wxHeader + "\"bad", strings.Replace(wxHeader, "支付方式", "收/支", 1) + wxExpense, wxHeader} {
		if _, _, err = parseBillCSV([]byte(data)); !errors.Is(err, ErrTransactionImportFormat) {
			t.Fatalf("%q: %v", data, err)
		}
	}
}
