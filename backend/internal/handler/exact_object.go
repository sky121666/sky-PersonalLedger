package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
)

// Accept each exact field once. In particular, null must never turn into a
// missing operation or an instruction to clear tags.
func decodeExactObject(raw []byte, fields map[string]any) bool {
	d := json.NewDecoder(bytes.NewReader(raw))
	if token, err := d.Token(); err != nil || token != json.Delim('{') {
		return false
	}
	for d.More() {
		token, err := d.Token()
		key, ok := token.(string)
		if err != nil || !ok || fields[key] == nil {
			return false
		}
		var value json.RawMessage
		if d.Decode(&value) != nil || string(value) == "null" || json.Unmarshal(value, fields[key]) != nil {
			return false
		}
		delete(fields, key)
	}
	if token, err := d.Token(); err != nil || token != json.Delim('}') {
		return false
	}
	_, err := d.Token()
	return errors.Is(err, io.EOF)
}
