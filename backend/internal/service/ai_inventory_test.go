package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
)

func TestAIInventoryPrivateRecognition(t *testing.T) {
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, image.NewGray(image.Rect(0, 0, 4, 4)), nil); err != nil {
		t.Fatal(err)
	}
	raw := append([]byte{0xff, 0xd8, 0xff, 0xe1, 0, 14}, []byte("Exif\x00\x00secret")...)
	raw = append(raw, buf.Bytes()[2:]...)
	source := receiptJPEG + base64.StdEncoding.EncodeToString(raw)
	calls := 0
	svc, uid, id := receiptFixture(t, func(r *http.Request) (*http.Response, error) {
		calls++
		data, err := io.ReadAll(r.Body)
		if err != nil || bytes.Contains(data, []byte("private-")) {
			t.Fatal("local data leaked", err)
		}
		var body struct {
			Messages []struct{ Content json.RawMessage }
		}
		if json.Unmarshal(data, &body) != nil || len(body.Messages) != 2 {
			t.Fatal("invalid messages")
		}
		var prompt string
		if json.Unmarshal(body.Messages[0].Content, &prompt) != nil || !strings.HasPrefix(prompt, inventoryRecognizePrompt) || !validInventoryDate(strings.TrimPrefix(prompt, inventoryRecognizePrompt), false) {
			t.Fatal("unexpected prompt")
		}
		if calls == 1 {
			var content []struct {
				Image struct{ URL string } `json:"image_url"`
			}
			if json.Unmarshal(body.Messages[1].Content, &content) != nil || len(content) != 1 {
				t.Fatal("missing image")
			}
			decoded, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(content[0].Image.URL, receiptJPEG))
			if err != nil || bytes.Contains(decoded, []byte("secret")) {
				t.Fatal("metadata leaked")
			}
			if _, err := jpeg.Decode(bytes.NewReader(decoded)); err != nil {
				t.Fatal(err)
			}
			return receiptReply(`{"name":"milk","barcode":"001","kind":"food","production_date":"2024-02-28","shelf_life_days":2,"confidence":0.99,"uncertain":false}`)
		}
		return receiptReply(`{"name":"milk","barcode":"009","kind":"food","quantity":null,"confidence":0.4,"uncertain":true}`)
	})
	db := svc.repo.DB()
	for _, row := range []any{
		&model.InventoryCategory{ID: "root", Name: "private-category", Kind: "food", UserID: uid},
		&model.InventoryItem{ID: "a", Name: " MILK ", UserID: uid},
		&model.InventoryItem{ID: "b", Name: "private-item", Barcode: "001", UserID: uid},
		&model.InventoryBatch{ID: "x", ItemID: "b", Location: "private-location", UserID: uid, Status: "have"},
		&model.Account{ID: "cash", Name: "private-wallet", UserID: uid, Type: "cash"},
	} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	in := InventoryRecognizeInput{ProviderID: id, ImageDataURL: source, ExpectedProviderUpdatedAt: "stale"}
	if _, err := svc.RecognizeInventory(context.Background(), uid, in); err != ErrReceiptProviderChanged || calls != 0 {
		t.Fatal("stale model called", err)
	}
	in.ExpectedProviderUpdatedAt = ""
	c, err := svc.RecognizeInventory(context.Background(), uid, in)
	if err != nil || c.MatchReason != "barcode" || c.MatchedItemID != "b" || c.CategoryID != "root" || c.ExpiresOn != "2024-03-01" || len(c.Warnings) != 1 {
		t.Fatalf("%+v %v", c, err)
	}
	c, err = svc.RecognizeInventory(context.Background(), uid, InventoryRecognizeInput{ProviderID: id, Text: "一瓶牛奶"})
	if err != nil || c.MatchReason != "name" || c.MatchedItemID != "a" || len(c.Warnings) != 2 {
		t.Fatalf("%+v %v", c, err)
	}
	for row, want := range map[any]int64{&model.InventoryItem{}: 2, &model.InventoryBatch{}: 1} {
		var n int64
		if err := db.Model(row).Count(&n).Error; err != nil || n != want {
			t.Fatal("unexpected inventory write", err)
		}
	}
}

func TestAIInventoryStrictResult(t *testing.T) {
	for _, raw := range []string{`{}`, `{"name":"原文内容"}`, `{"barcode":"原文内容"}`, `{"name":"a","name":"b"}`, `{"name":"a","quantity":1.234}`, `{"name":"a","expires_on":"2025-02-29"}`, `{"name":"a","shelf_life_days":36501}`, `{"name":"a","category_id":"id"}`, `{"name":"a"}{}`} {
		if _, err := parseInventoryCandidate(raw, "原文内容"); err != ErrReceiptResult {
			t.Errorf("accepted %s", raw)
		}
	}
	c, err := parseInventoryCandidate(`{"name":"milk","expires_on":"2026-01-01","confidence":1,"uncertain":false}`, "")
	if err != nil || c.Warnings == nil || len(c.Warnings) != 0 {
		t.Fatal("expected empty warnings", err)
	}
}
