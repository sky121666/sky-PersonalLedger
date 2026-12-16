package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
)

const receiptExample = `{"type":"expense","amount":"12.30","date":"2025-04-16","merchant":"测试餐馆","currency":"CNY","category":"餐饮","reference":"A-20250416","status":"paid","single":true,"uncertain":false,"confidence":0.99}`

func TestAIReceiptFacts(t *testing.T) {
	for _, invalid := range []string{"0", "0.00", "-1", "+1", "1e2", "1.", " 1", "1.001", "01", ".01", "1,000", "90071992547409.92"} {
		if _, err := parseReceiptFacts(strings.Replace(receiptExample, "12.30", invalid, 1)); !errors.Is(err, ErrReceiptResult) {
			t.Errorf("accepted %q", invalid)
		}
	}
	for _, change := range [][2]string{
		{`"12.30"`, "12.30"}, {"2025-04-16", "2025-02-29"}, {"CNY", "USD"}, {"expense", "transfer"}, {"expense", "refund"}, {"expense", "unknown"}, {"paid", "unpaid"}, {"paid", "refunded"}, {"true", "false"}, {"0.99", "1.1"}, {"false", "null"},
		{"}", `,"account_id":"x"}`}, {"}", `,"amount":"1"}`}, {"}", "}{}"}, {"}", `,"Action":"write"}`},
	} {
		if _, err := parseReceiptFacts(strings.Replace(receiptExample, change[0], change[1], 1)); !errors.Is(err, ErrReceiptResult) {
			t.Errorf("accepted %v", change)
		}
	}
	for _, part := range []string{`"status":"paid",`, `"uncertain":false,`, `,"confidence":0.99`, "2025-04-16"} {
		f, err := parseReceiptFacts(strings.Replace(receiptExample, part, "", 1))
		if err != nil || !f.Uncertain || f.Confidence >= 0.95 {
			t.Errorf("unsafe when missing %q", part)
		}
	}
}

type receiptTransport func(*http.Request) (*http.Response, error)

func (fn receiptTransport) RoundTrip(req *http.Request) (*http.Response, error) { return fn(req) }

func receiptFixture(t *testing.T, transport receiptTransport) (*AIProviderService, uint, string) {
	t.Helper()
	_, repos, uid := newAIProviderTestService(t)
	svc := NewAIProviderService(repos.AIProvider, NewOpenAICompatibleClient(&http.Client{Transport: transport}), "synthetic-test-encryption")
	p, err := svc.Create(uid, SaveAIProviderRequest{Name: "private-name", Model: "deepseek-flash", BaseURL: "https://api.deepseek.com", APIKey: "synthetic-key", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	return svc, uid, p.ID
}

func receiptReply(content string) (*http.Response, error) {
	body := fmt.Sprintf(`{"choices":[{"finish_reason":"stop","message":{"content":%q}}]}`, content)
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
}

func TestAIReceiptExtraction(t *testing.T) {
	calls := 0
	sample := "支付成功 12.30 元"
	svc, uid, id := receiptFixture(t, func(r *http.Request) (*http.Response, error) {
		calls++
		data, err := io.ReadAll(r.Body)
		if err != nil || r.URL.String() != "https://api.deepseek.com/chat/completions" || r.Method != "POST" || r.Header.Get("Authorization") != "Bearer synthetic-key" {
			t.Fatal("unexpected request")
		}
		body := string(data)
		if strings.Contains(body, "private-name") || strings.Contains(body, "synthetic-key") || !strings.Contains(body, "deepseek-flash") || !strings.Contains(body, "2025-04-16") {
			t.Fatal("unexpected payload")
		}
		if calls == 1 && !strings.Contains(body, sample) {
			t.Fatal("missing text")
		}
		if calls == 2 && (!strings.Contains(body, receiptPNG) || strings.Contains(body, sample)) {
			t.Fatal("expected image alone")
		}
		return receiptReply(receiptExample)
	})
	img, err := (receiptProbe{"PINE CAFE", "2025-04-16", "PAID", "CNY", 1230, 1320}).imageURL()
	if err != nil {
		t.Fatal(err)
	}
	for _, pair := range [][2]string{{sample, ""}, {"", img}} {
		f, err := svc.extractReceipt(t.Context(), uid, QuickEntryInput{ProviderID: id, Text: pair[0], ImageDataURL: pair[1]}, "2025-04-16")
		if err != nil || f.Amount != "12.30" || f.Uncertain || f.Confidence != 0.99 || f.Reference != "A-20250416" {
			t.Fatal("invalid extraction", err)
		}
	}
	for _, pair := range [][2]string{{"", ""}, {" ", ""}, {sample, img}, {strings.Repeat("饭", 2049), ""}, {"", "data:image/gif;base64,AAAA"}} {
		if _, err := svc.extractReceipt(t.Context(), uid, QuickEntryInput{ProviderID: id, Text: pair[0], ImageDataURL: pair[1]}, "2025-04-16"); !errors.Is(err, ErrReceiptInput) {
			t.Error("invalid input accepted")
		}
	}
	if _, _, err := svc.ProbeReceipt(t.Context(), uid+1, id, "image"); !errors.Is(err, ErrAIProviderNotFound) {
		t.Error("foreign provider")
	}
	provider, err := svc.repo.GetByID(id)
	if err != nil {
		t.Fatal(err)
	}
	provider.Enabled = false
	if err := svc.repo.Update(provider); err != nil {
		t.Fatal(err)
	}
	if _, _, err := svc.ProbeReceipt(t.Context(), uid, id, "text"); !errors.Is(err, ErrAIProviderNotFound) {
		t.Error("disabled provider")
	}
	if calls != 2 {
		t.Fatal("unexpected outbound calls")
	}
}

func TestAIReceiptProviderErrors(t *testing.T) {
	calls := 0
	svc, uid, id := receiptFixture(t, func(r *http.Request) (*http.Response, error) {
		calls++
		switch calls {
		case 1:
			return nil, errors.New("synthetic-key")
		case 2:
			return &http.Response{StatusCode: 307, Header: http.Header{"Location": {"https://other.invalid/"}}, Body: http.NoBody}, nil
		case 3:
			return &http.Response{StatusCode: 429, Body: io.NopCloser(strings.NewReader("raw error"))}, nil
		case 4:
			return receiptReply(strings.Replace(receiptExample, "测试餐馆", "synthetic-key", 1))
		case 5:
			return receiptReply(strings.Replace(receiptExample, "测试餐馆", "private input", 1))
		default:
			return receiptReply("not JSON")
		}
	})
	for i, want := range []error{ErrReceiptProvider, ErrReceiptProvider, ErrReceiptProvider, ErrReceiptProvider, ErrReceiptResult, ErrReceiptResult} {
		_, err := svc.extractReceipt(context.Background(), uid, QuickEntryInput{ProviderID: id, Text: "private input"}, "2025-04-16")
		if err != want || calls != i+1 {
			t.Fatalf("unexpected error or retry at %d", i)
		}
	}
}

func TestAIReceiptCleanImage(t *testing.T) {
	var buf bytes.Buffer
	img := image.NewGray(image.Rect(0, 0, 4, 4))
	if err := jpeg.Encode(&buf, img, nil); err != nil {
		t.Fatal(err)
	}
	// Insert a JPEG comment marker after SOI.
	raw := append([]byte{0xff, 0xd8, 0xff, 0xfe, 0, 8}, []byte("secret")...)
	raw = append(raw, buf.Bytes()[2:]...)
	clean, err := cleanReceiptImage(receiptJPEG + base64.StdEncoding.EncodeToString(raw))
	decoded, _ := base64.StdEncoding.DecodeString(strings.TrimPrefix(clean, receiptJPEG))
	if err != nil || bytes.Contains(decoded, []byte("secret")) {
		t.Fatal("metadata retained")
	}
	buf.Reset()
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	header := buf.Bytes()
	binary.BigEndian.PutUint32(header[16:], 5000)
	binary.BigEndian.PutUint32(header[20:], 5000)
	binary.BigEndian.PutUint32(header[29:], crc32.ChecksumIEEE(header[12:29]))
	if _, err := png.DecodeConfig(bytes.NewReader(header)); err != nil {
		t.Fatal(err)
	}
	for _, input := range []string{receiptPNG + base64.StdEncoding.EncodeToString(header), receiptPNG + base64.StdEncoding.EncodeToString(raw), receiptPNG + strings.Repeat("A", base64.StdEncoding.EncodedLen(receiptImageBytes)+4)} {
		if _, err := cleanReceiptImage(input); !errors.Is(err, ErrReceiptInput) {
			t.Fatal("bad image accepted")
		}
	}
}

// Decode the six printed lines from pixels alone.
func readReceiptLines(t *testing.T, url string) [6]string {
	t.Helper()
	if _, err := cleanReceiptImage(url); err != nil {
		t.Fatal(err)
	}
	data, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(url, receiptPNG))
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	alphabet := map[[7]byte]byte{}
	for c, g := range receiptGlyphs {
		if _, ok := alphabet[g]; ok {
			t.Fatal("ambiguous glyph")
		}
		alphabet[g] = c
	}
	var lines [6]string
	for i := range lines {
		for j := 0; j < 23; j++ {
			var glyph [7]byte
			for y := range glyph {
				for x := 0; x < 5; x++ {
					r, _, _, _ := img.At(39+j*36+x*6, 39+i*78+y*6).RGBA()
					if r == 0 {
						glyph[y] |= 16 >> x
					}
				}
			}
			c, ok := alphabet[glyph]
			if !ok {
				t.Fatal("unreadable glyph")
			}
			lines[i] += string(c)
		}
		lines[i] = strings.TrimRight(lines[i], " ")
	}
	return lines
}

func TestAIReceiptProbe(t *testing.T) {
	calls := 0
	svc, uid, id := receiptFixture(t, func(r *http.Request) (*http.Response, error) {
		calls++
		var req struct {
			Messages []struct {
				Content json.RawMessage `json:"content"`
			} `json:"messages"`
		}
		if json.NewDecoder(r.Body).Decode(&req) != nil || len(req.Messages) != 2 {
			t.Fatal("invalid probe request")
		}
		if calls == 1 {
			amount := regexp.MustCompile(`实付 ([0-9]+\.[0-9]{2}) 元`).FindSubmatch(req.Messages[1].Content)
			if len(amount) != 2 {
				t.Fatal("missing synthetic amount")
			}
			return receiptReply(strings.Replace(receiptExample, "12.30", string(amount[1]), 1))
		}
		var parts []struct {
			Type  string
			Image struct{ URL string } `json:"image_url"`
		}
		if json.Unmarshal(req.Messages[1].Content, &parts) != nil || len(parts) != 1 || parts[0].Type != "image_url" {
			t.Fatal("invalid image probe")
		}
		var prompt string
		if json.Unmarshal(req.Messages[0].Content, &prompt) != nil || prompt != receiptPrompt+"2025-04-16" {
			t.Fatal("unexpected prompt")
		}
		lines := readReceiptLines(t, parts[0].Image.URL)
		merchant := strings.TrimPrefix(lines[1], "MERCHANT  ")
		date := strings.TrimPrefix(lines[2], "DATE      ")
		amount := strings.TrimPrefix(lines[4], "PAID      CNY ")
		balance := strings.TrimPrefix(lines[5], "BALANCE   CNY ")
		if lines[0] != "PAYMENT RECEIPT" || lines[3] != "STATUS    PAID" || amount == balance || date == "2025-04-16" || !receiptAmount.MatchString(balance) {
			t.Fatal(lines)
		}
		switch calls {
		case 3:
			return receiptReply("ok")
		case 4:
			amount = balance
		case 5:
			return nil, errors.New("offline")
		}
		return receiptReply(strings.NewReplacer("测试餐馆", merchant, "2025-04-16", date, "12.30", amount, "A-20250416", "").Replace(receiptExample))
	})
	for i, kind := range []string{"text", "image", "image", "image", "image"} {
		model, ok, err := svc.ProbeReceipt(t.Context(), uid, id, kind)
		var wantErr error
		if i == 4 {
			wantErr = ErrReceiptProvider
		}
		if err != wantErr || ok != (i < 2) || model != "deepseek-flash" || calls != i+1 {
			t.Fatalf("probe %d: %t %v, calls %d", i, ok, err, calls)
		}
	}
	if _, _, err := svc.ProbeReceipt(t.Context(), uid, id, "unknown"); !errors.Is(err, ErrReceiptInput) || calls != 5 {
		t.Fatal("unexpected probe")
	}
}

func TestAIReceiptProbeMismatch(t *testing.T) {
	sample := receiptProbe{"PINE CAFE", "2025-04-16", "PAID", "CNY", 1230, 1231}
	answer := strings.NewReplacer("测试餐馆", sample.merchant, "A-20250416", "").Replace(receiptExample)
	if !sample.matches(strings.Replace(answer, "12.30", "12.3", 1)) {
		t.Fatal("equivalent cents rejected")
	}
	for _, pair := range [][2]string{
		{"12.30", "12.31"}, {"expense", "income"}, {"paid", "unknown"}, {"paid", "refunded"}, {"CNY", "USD"},
		{"2025-04-16", "2025-04-15"}, {"PINE CAFE", "PINE"}, {"false", "true"}, {"true", "false"}, {"0.99", "0.94"},
		{`"reference":""`, `"reference":"fake"`}, {`"uncertain":false,`, ""}, {"}", `,"amount":"12.30"}`},
	} {
		if sample.matches(strings.Replace(answer, pair[0], pair[1], 1)) {
			t.Errorf("false positive %v", pair)
		}
	}
}
