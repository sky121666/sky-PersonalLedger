package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

var fingerprintedWebAsset = regexp.MustCompile(`^.+-[A-Za-z0-9_-]{8,}\.(js|css)$`)

func immutableWebAssets(webPath string) map[string]bool {
	result := make(map[string]bool)
	content, err := os.ReadFile(filepath.Join(webPath, ".vite", "manifest.json"))
	if err != nil {
		return result
	}
	var manifest map[string]struct {
		File string   `json:"file"`
		CSS  []string `json:"css"`
	}
	if json.Unmarshal(content, &manifest) != nil {
		return result
	}
	for _, chunk := range manifest {
		for _, name := range append([]string{chunk.File}, chunk.CSS...) {
			if strings.HasPrefix(name, "assets/") && path.Clean(name) == name &&
				!strings.Contains(name, `\`) && fingerprintedWebAsset.MatchString(path.Base(name)) {
				result[strings.TrimPrefix(name, "assets/")] = true
			}
		}
	}
	return result
}

func serveRevalidatedFile(c *gin.Context, filename string) {
	c.Header("Cache-Control", "no-cache")
	content, err := os.ReadFile(filename)
	if err != nil {
		c.File(filename)
		return
	}
	c.Header("ETag", fmt.Sprintf(`"%x"`, sha256.Sum256(content)))
	// Content identity also handles same-timestamp builds and older rollbacks.
	// A zero modtime prevents If-Modified-Since from overriding this validator.
	http.ServeContent(c.Writer, c.Request, filepath.Base(filename), time.Time{}, bytes.NewReader(content))
}
