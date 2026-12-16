package service

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"image/jpeg"
	"image/png"
	"math/big"
	"strings"

	"github.com/sky/personal-ledger/internal/money"
)

const (
	receiptImageBytes  = 4 << 20
	receiptImagePixels = 16_000_000
	receiptPNG         = "data:image/png;base64,"
	receiptJPEG        = "data:image/jpeg;base64,"
)

// Only decode the declared format. Re-encoding from pixels strips ancillary
// chunks, EXIF, embedded thumbnails and any data after the image.
func cleanReceiptImage(input string) (string, error) {
	prefix := receiptPNG
	if strings.HasPrefix(input, receiptJPEG) {
		prefix = receiptJPEG
	}
	payload, ok := strings.CutPrefix(input, prefix)
	if !ok || len(payload) > base64.StdEncoding.EncodedLen(receiptImageBytes) || strings.ContainsAny(payload, "\r\n") {
		return "", ErrReceiptInput
	}
	data, err := base64.StdEncoding.Strict().DecodeString(payload)
	if err != nil || len(data) > receiptImageBytes {
		return "", ErrReceiptInput
	}
	config, decode := png.DecodeConfig, png.Decode
	if prefix == receiptJPEG {
		config, decode = jpeg.DecodeConfig, jpeg.Decode
	}
	cfg, err := config(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 8192 || cfg.Height > 8192 || cfg.Width > receiptImagePixels/cfg.Height {
		return "", ErrReceiptInput
	}
	img, err := decode(bytes.NewReader(data))
	if err != nil {
		return "", ErrReceiptInput
	}
	var out bytes.Buffer
	if prefix == receiptPNG {
		err = png.Encode(&out, img)
	} else {
		err = jpeg.Encode(&out, img, &jpeg.Options{Quality: 90})
	}
	if err != nil || out.Len() > receiptImageBytes {
		return "", ErrReceiptInput
	}
	return prefix + base64.StdEncoding.EncodeToString(out.Bytes()), nil
}

func (s *AIProviderService) ProbeReceipt(ctx context.Context, userID uint, providerID, kind string) (string, bool, error) {
	if kind != "text" && kind != "image" {
		return "", false, ErrReceiptInput
	}
	p, err := s.receiptProvider(userID, providerID)
	if err != nil {
		return "", false, err
	}
	n, err := rand.Int(rand.Reader, big.NewInt(900000))
	if err != nil {
		return p.Model, false, ErrReceiptProvider
	}
	const day = "2025-04-16"
	cents := n.Int64() + 100000
	if kind == "image" {
		sample, err := newReceiptProbe(cents)
		if err != nil {
			return p.Model, false, ErrReceiptProvider
		}
		url, err := sample.imageURL()
		if err != nil {
			return p.Model, false, ErrReceiptProvider
		}
		answer, err := s.receiptCompletion(ctx, p, receiptPrompt+day, "", url)
		return p.Model, err == nil && sample.matches(answer), err
	}
	sample := fmt.Sprintf("%s 测试餐馆，人民币实付 %d.%02d 元，支付成功。账户余额 12345.67 元。", day, cents/100, cents%100)
	answer, err := s.receiptCompletion(ctx, p, receiptPrompt+day, sample, "")
	if err != nil {
		return p.Model, false, err
	}
	f, err := parseReceiptFacts(answer)
	if err != nil {
		return p.Model, false, nil
	}
	got, err := money.CentsFromDecimalString(f.Amount)
	return p.Model, err == nil && got == cents && f.Type == "expense" && f.Date == day && f.Status == "paid", nil
}
