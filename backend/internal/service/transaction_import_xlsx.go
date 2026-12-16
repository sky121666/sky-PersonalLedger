package service

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"strconv"
	"strings"
)

// Only the single-sheet, 1900-date-system WeChat export is supported. No
// relationships are followed and no archive members are written to disk.
func parseBillWorkbook(data []byte) (string, []transactionImportCandidate, error) {
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil || len(archive.File) > 128 {
		return "", nil, ErrTransactionImportFormat
	}
	files := map[string]*zip.File{}
	budget := uint64(32 << 20)
	for _, f := range archive.File {
		if f.UncompressedSize64 > budget {
			return "", nil, ErrTransactionImportTooLarge
		}
		budget -= f.UncompressedSize64
		if files[f.Name] != nil || (strings.HasPrefix(f.Name, "xl/worksheets/") && strings.HasSuffix(f.Name, ".xml") && f.Name != "xl/worksheets/sheet1.xml") {
			return "", nil, ErrTransactionImportFormat
		}
		files[f.Name] = f
	}
	var sheet billSheet
	sheet.table.workbook = true
	for _, name := range []string{"xl/workbook.xml", "xl/sharedStrings.xml", "xl/worksheets/sheet1.xml"} {
		if f := files[name]; f != nil {
			if err := sheet.readXML(f); err != nil {
				return "", nil, err
			}
		}
	}
	return sheet.table.finish()
}

type billSheet struct {
	table    billTable
	shared   []string
	expanded int
}

func billAttr(el xml.StartElement, key string) string {
	for _, a := range el.Attr {
		if a.Name.Local == key {
			return a.Value
		}
	}
	return ""
}

func billColumn(ref string, row int) int {
	col := 0
	for i, c := range ref {
		if c < 'A' || c > 'Z' {
			if ref[i:] == strconv.Itoa(row) {
				return col - 1
			}
			break
		}
		col = col*26 + int(c-'A') + 1
		if col > 64 {
			break
		}
	}
	return -1
}

func (s *billSheet) readXML(f *zip.File) error {
	stream, err := f.Open()
	if err != nil {
		return ErrTransactionImportFormat
	}
	defer stream.Close()
	decoder := xml.NewDecoder(io.LimitReader(stream, int64(f.UncompressedSize64)+1))
	var value strings.Builder
	var record []string
	var cellType string
	var row, col, depth, roots, rows int
	var inCell, inString, inText, hasValue bool
	shared := f.Name == "xl/sharedStrings.xml"
	sheet := f.Name == "xl/worksheets/sheet1.xml"
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			if roots != 1 || depth != 0 {
				return ErrTransactionImportFormat
			}
			return nil
		}
		if err != nil {
			return ErrTransactionImportFormat
		}
		switch el := token.(type) {
		case xml.Directive:
			return ErrTransactionImportFormat
		case xml.StartElement:
			depth++
			if depth > 48 || len(el.Attr) > 128 {
				return ErrTransactionImportTooLarge
			}
			if depth == 1 {
				roots++
				if (sheet && el.Name.Local != "worksheet") || (shared && el.Name.Local != "sst") {
					return ErrTransactionImportFormat
				}
			}
			switch el.Name.Local {
			case "workbookPr":
				if v := billAttr(el, "date1904"); v != "" && v != "0" && v != "false" {
					return ErrTransactionImportFormat
				}
			case "si":
				if !shared || inString {
					return ErrTransactionImportFormat
				}
				inString = true
				value.Reset()
			case "row":
				if !sheet || record != nil {
					return ErrTransactionImportFormat
				}
				rows++
				if rows > transactionImportMaxRows+200 {
					return ErrTransactionImportRowsLimit
				}
				next := row + 1
				if r := billAttr(el, "r"); r != "" {
					next, _ = strconv.Atoi(r)
				}
				if next <= row || next > 1048576 {
					return ErrTransactionImportFormat
				}
				row = next
				record = make([]string, 0, 16)
			case "c":
				if record == nil || inCell {
					return ErrTransactionImportFormat
				}
				col = len(record)
				if ref := billAttr(el, "r"); ref != "" {
					col = billColumn(ref, row)
				}
				if col < len(record) || col >= 64 {
					return ErrTransactionImportFormat
				}
				inCell = true
				hasValue = false
				cellType = billAttr(el, "t")
				value.Reset()
			case "f":
				return ErrTransactionImportFormat
			case "t", "v":
				if inText || hasValue && inCell || (el.Name.Local == "v" && (!inCell || value.Len() != 0)) {
					return ErrTransactionImportFormat
				}
				if el.Name.Local == "v" {
					hasValue = true
				}
				inText = inCell || inString
			}
		case xml.CharData:
			if depth == 0 && len(bytes.TrimSpace(bytes.TrimPrefix(el, []byte("\ufeff")))) != 0 {
				return ErrTransactionImportFormat
			}
			if inText {
				if value.Len()+len(el) > 16384 {
					return ErrTransactionImportTooLarge
				}
				value.Write(el)
			}
		case xml.EndElement:
			depth--
			switch el.Name.Local {
			case "t", "v":
				inText = false
			case "si":
				if len(s.shared) >= 150000 {
					return ErrTransactionImportTooLarge
				}
				s.shared = append(s.shared, value.String())
				inString = false
			case "c":
				v := value.String()
				switch cellType {
				case "s":
					i, err := strconv.Atoi(v)
					if err != nil || i < 0 || i >= len(s.shared) {
						return ErrTransactionImportFormat
					}
					v = s.shared[i]
				case "", "n":
					// Excel numeric cells preserve at most 15 significant digits.
					if order, ok := s.table.columns["order"]; ok && col == order && len(v) > 15 {
						v = ""
					}
				case "str", "inlineStr", "d":
				default:
					return ErrTransactionImportFormat
				}
				s.expanded += len(v)
				if s.expanded > 12<<20 {
					return ErrTransactionImportTooLarge
				}
				for len(record) < col {
					record = append(record, "")
				}
				record = append(record, v)
				inCell = false
			case "row":
				if err := s.table.add(row, record); err != nil {
					return err
				}
				record = nil
			}
		}
	}
}
