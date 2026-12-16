package service

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"image"
	"image/draw"
	"image/png"
	"math/big"
	"time"

	"github.com/sky/personal-ledger/internal/money"
)

type receiptProbe struct {
	merchant, date, status, currency string
	amount, balance                  int64 // cents
}

func newReceiptProbe(cents int64) (receiptProbe, error) {
	merchants := [...]string{"PINE CAFE", "MOON BAKERY", "LAKE DELI", "MINT TEA"}
	// Select independent merchant, day and nonzero balance offset in one draw.
	n, err := rand.Int(rand.Reader, big.NewInt(int64(len(merchants))*365*198))
	if err != nil {
		return receiptProbe{}, err
	}
	v := n.Int64()
	delta := v%198 - 99
	if delta >= 0 {
		delta++
	}
	day := time.Date(2024, 1, 1+int(v/198%365), 0, 0, 0, 0, time.UTC)
	return receiptProbe{merchant: merchants[v/198/365], date: day.Format(time.DateOnly), status: "PAID", currency: "CNY", amount: cents, balance: cents + delta}, nil
}

func (p receiptProbe) matches(answer string) bool {
	f, err := parseReceiptFacts(answer)
	if err != nil || p.status != "PAID" || f.Currency != p.currency || f.Uncertain || f.Confidence < 0.95 || f.Type != "expense" || f.Status != "paid" ||
		f.Merchant != p.merchant || f.Date != p.date || f.Reference != "" {
		return false
	}
	cents, err := money.CentsFromDecimalString(f.Amount)
	return err == nil && cents == p.amount
}

// Five bits per row, most significant pixel on the left.
var receiptGlyphs = map[byte][7]byte{
	' ': {}, '.': {0, 0, 0, 0, 0, 6, 6}, '-': {0, 0, 0, 31, 0, 0, 0},
	'0': {14, 17, 19, 21, 25, 17, 14}, '1': {4, 12, 4, 4, 4, 4, 14},
	'2': {14, 17, 1, 2, 4, 8, 31}, '3': {30, 1, 1, 14, 1, 1, 30},
	'4': {2, 6, 10, 18, 31, 2, 2}, '5': {31, 16, 16, 30, 1, 1, 30},
	'6': {6, 8, 16, 30, 17, 17, 14}, '7': {31, 1, 2, 4, 8, 8, 8},
	'8': {14, 17, 17, 14, 17, 17, 14}, '9': {14, 17, 17, 15, 1, 2, 12},
	'A': {14, 17, 17, 31, 17, 17, 17}, 'B': {30, 17, 17, 30, 17, 17, 30},
	'C': {14, 17, 16, 16, 16, 17, 14}, 'D': {30, 17, 17, 17, 17, 17, 30},
	'E': {31, 16, 16, 30, 16, 16, 31}, 'F': {31, 16, 16, 30, 16, 16, 16},
	'G': {14, 17, 16, 23, 17, 17, 15}, 'H': {17, 17, 17, 31, 17, 17, 17},
	'I': {14, 4, 4, 4, 4, 4, 14}, 'J': {7, 2, 2, 2, 2, 18, 12},
	'K': {17, 18, 20, 24, 20, 18, 17}, 'L': {16, 16, 16, 16, 16, 16, 31},
	'M': {17, 27, 21, 21, 17, 17, 17}, 'N': {17, 25, 25, 21, 19, 19, 17},
	'O': {14, 17, 17, 17, 17, 17, 14}, 'P': {30, 17, 17, 30, 16, 16, 16},
	'Q': {14, 17, 17, 17, 21, 18, 13}, 'R': {30, 17, 17, 30, 20, 18, 17},
	'S': {15, 16, 16, 14, 1, 1, 30}, 'T': {31, 4, 4, 4, 4, 4, 4},
	'U': {17, 17, 17, 17, 17, 17, 14}, 'V': {17, 17, 17, 17, 17, 10, 4},
	'W': {17, 17, 17, 21, 21, 21, 10}, 'X': {17, 17, 10, 4, 10, 17, 17},
	'Y': {17, 17, 10, 4, 4, 4, 4}, 'Z': {31, 1, 2, 4, 8, 16, 31},
}

func (p receiptProbe) imageURL() (string, error) {
	label := "PAID"
	if p.status != "PAID" {
		label = "AMOUNT"
	}
	lines := []string{
		"PAYMENT RECEIPT",
		"MERCHANT  " + p.merchant,
		"DATE      " + p.date,
		"STATUS    " + p.status,
		fmt.Sprintf("%-10s%s %d.%02d", label, p.currency, p.amount/100, p.amount%100),
		fmt.Sprintf("BALANCE   %s %d.%02d", p.currency, p.balance/100, p.balance%100),
	}
	const scale = 6
	canvas := image.NewGray(image.Rect(0, 0, 900, 504))
	draw.Draw(canvas, canvas.Bounds(), image.White, image.Point{}, draw.Src)
	for i, line := range lines {
		if len(line) > 23 {
			return "", ErrReceiptInput
		}
		for j := 0; j < len(line); j++ {
			glyph, ok := receiptGlyphs[line[j]]
			if !ok {
				return "", ErrReceiptInput
			}
			for y, row := range glyph {
				for x := 0; x < 5; x++ {
					if row&(16>>x) != 0 {
						origin := image.Pt(36+(j*6+x)*scale, 36+i*78+y*scale)
						draw.Draw(canvas, image.Rect(0, 0, scale, scale).Add(origin), image.Black, image.Point{}, draw.Src)
					}
				}
			}
		}
	}
	var out bytes.Buffer
	if err := png.Encode(&out, canvas); err != nil {
		return "", err
	}
	return receiptPNG + base64.StdEncoding.EncodeToString(out.Bytes()), nil
}
