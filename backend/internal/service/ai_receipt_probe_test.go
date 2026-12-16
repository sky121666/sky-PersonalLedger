package service

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAIReceiptProbeSamples(t *testing.T) {
	cases := []receiptProbe{
		{"MOON BAKERY", "2025-02-14", "PAID", "CNY", 1805, 1850},
		{"LAKE DELI", "2024-02-29", "PAID", "CNY", 7090, 7900},
		{"MINT TEA", "2025-03-09", "REFUNDED", "CNY", 2680, 2608},
		{"PINE CAFE", "2025-01-31", "PAID", "USD", 1204, 1240},
		{"MINT TEA", "2024-11-08", "UNPAID", "CNY", 901, 910},
		{"PINE CAFE", "2025-04-15", "PAID", "CNY", 100001, 100010},
	}
	// Only export when explicitly requested. Never overwrite a previous set.
	dir := os.Getenv("RECEIPT_PROBE_SAMPLE_DIR")
	answers := map[string]map[string]string{}
	for i, p := range cases {
		url, err := p.imageURL()
		if err != nil {
			t.Fatal(err)
		}
		lines := readReceiptLines(t, url)
		label := "AMOUNT"
		if p.status == "PAID" {
			label = "PAID"
		}
		amount := fmt.Sprintf("%d.%02d", p.amount/100, p.amount%100)
		balance := fmt.Sprintf("%d.%02d", p.balance/100, p.balance%100)
		if strings.Join(strings.Fields(strings.Join(lines[:], " ")), " ") != strings.Join([]string{
			"PAYMENT RECEIPT MERCHANT", p.merchant, "DATE", p.date, "STATUS", p.status, label, p.currency, amount, "BALANCE", p.currency, balance}, " ") {
			t.Fatal(lines)
		}
		// Even an otherwise plausible paid-CNY answer must fail for a negative fixture.
		answer := strings.NewReplacer("测试餐馆", p.merchant, "2025-04-16", p.date, "12.30", amount, "A-20250416", "").Replace(receiptExample)
		if p.matches(answer) != (p.status == "PAID" && p.currency == "CNY") {
			t.Fatal(lines)
		}
		if dir == "" {
			continue
		}
		name := fmt.Sprintf("%d.png", i+1)
		data, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(url, receiptPNG))
		if err != nil {
			t.Fatal(err)
		}
		writeReceiptSample(t, filepath.Join(dir, name), data)
		answers[name] = map[string]string{}
		if p.status == "PAID" && p.currency == "CNY" {
			answers[name] = map[string]string{"amount": amount, "currency": p.currency, "date": p.date, "merchant": p.merchant, "type": "expense", "status": "paid"}
		}
	}
	if dir != "" {
		data, err := json.MarshalIndent(answers, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		writeReceiptSample(t, filepath.Join(dir, "answers.json"), append(data, '\n'))
	}
}

func writeReceiptSample(t *testing.T, path string, data []byte) {
	t.Helper()
	f, err := os.OpenFile(path, os.O_EXCL|os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil {
		t.Fatal(err)
	}
	_, err = f.Write(data)
	if closeErr := f.Close(); closeErr != nil {
		t.Fatal(closeErr)
	}
	if err != nil {
		t.Fatal(err)
	}
}
