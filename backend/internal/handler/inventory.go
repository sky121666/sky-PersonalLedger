package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

type InventoryHandler struct{ service *service.InventoryService }

func NewInventoryHandler(s *service.InventoryService) *InventoryHandler {
	return &InventoryHandler{service: s}
}
func inventoryBind(c *gin.Context, v any) bool {
	raw, err := io.ReadAll(io.LimitReader(c.Request.Body, (64<<10)+1))
	fail := func() bool {
		response.BadRequest(c, "物品信息无效，请检查名称、分类、日期和外观设置")
		return false
	}
	if err != nil || len(raw) > 64<<10 {
		return fail()
	}
	scan := json.NewDecoder(bytes.NewReader(raw))
	token, err := scan.Token()
	if err != nil || token != json.Delim('{') {
		return fail()
	}
	if err := inventoryUniqueObject(scan, 0); err != nil {
		return fail()
	}
	if _, err := scan.Token(); !errors.Is(err, io.EOF) {
		return fail()
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		return fail()
	}
	return true
}

// Reject duplicate fields before decoding; silent last-field-wins would make
// request payload identity ambiguous. Request bodies contain only objects.
func inventoryUniqueObject(d *json.Decoder, depth int) error {
	if depth > 8 {
		return errors.New("request too deep")
	}
	seen := map[string]bool{}
	for d.More() {
		token, err := d.Token()
		if err != nil {
			return err
		}
		key, ok := token.(string)
		if !ok {
			return errors.New("invalid field")
		}
		key = strings.ToLower(key)
		if seen[key] {
			return errors.New("duplicate field")
		}
		seen[key] = true
		value, err := d.Token()
		if err != nil {
			return err
		}
		if delim, ok := value.(json.Delim); ok {
			if delim != '{' {
				return errors.New("unexpected array")
			}
			if err := inventoryUniqueObject(d, depth+1); err != nil {
				return err
			}
		}
	}
	close, err := d.Token()
	if err != nil {
		return err
	}
	if close != json.Delim('}') {
		return errors.New("invalid object")
	}
	return nil
}
func inventoryResponse(c *gin.Context, v any, e error, created bool) {
	if e != nil {
		switch {
		case errors.Is(e, service.ErrInventoryInvalid):
			response.BadRequest(c, "物品信息无效，请检查名称、分类、日期和外观设置")
		case errors.Is(e, service.ErrInventoryNotFound):
			response.NotFound(c, "物品、分类或批次不存在，请刷新后重试")
		case errors.Is(e, service.ErrInventoryCategoryInUse):
			response.Error(c, http.StatusConflict, 40902, "分类仍被物品或子分类引用（含已归档），可归档，或调整引用后再删除")
		case errors.Is(e, service.ErrInventoryConflict):
			response.Error(c, http.StatusConflict, 40901, "数据已变更或重试内容不同，请刷新后重新操作")
		default:
			internalServerError(c, e, "物品操作失败，请稍后重试")
		}
		return
	}
	if created {
		response.Created(c, v)
	} else {
		response.Success(c, v)
	}
}
func (h *InventoryHandler) RegisterRoutes(g *gin.RouterGroup) {
	g.GET("", func(c *gin.Context) {
		v, e := h.service.List(middleware.GetUserID(c))
		inventoryResponse(c, v, e, false)
	})
	g.POST("/initialize", func(c *gin.Context) {
		var r struct{}
		if !inventoryBind(c, &r) {
			return
		}
		v, e := h.service.Initialize(middleware.GetUserID(c))
		inventoryResponse(c, v, e, false)
	})
	g.POST("/items", func(c *gin.Context) {
		var r service.CreateInventoryItemRequest
		if !inventoryBind(c, &r) {
			return
		}
		v, e := h.service.CreateItem(middleware.GetUserID(c), r)
		inventoryResponse(c, v, e, true)
	})
	g.PUT("/items/:id", func(c *gin.Context) {
		var r service.UpdateInventoryItemRequest
		if !inventoryBind(c, &r) {
			return
		}
		v, e := h.service.UpdateItem(middleware.GetUserID(c), c.Param("id"), r)
		inventoryResponse(c, v, e, false)
	})
	g.POST("/items/:id/batches", func(c *gin.Context) {
		var r service.CreateInventoryBatchRequest
		if !inventoryBind(c, &r) {
			return
		}
		v, e := h.service.AddBatch(middleware.GetUserID(c), c.Param("id"), r)
		inventoryResponse(c, v, e, true)
	})
	g.PUT("/items/:id/batches/:batchID", func(c *gin.Context) {
		var r service.UpdateInventoryBatchRequest
		if !inventoryBind(c, &r) {
			return
		}
		v, e := h.service.UpdateBatch(middleware.GetUserID(c), c.Param("id"), c.Param("batchID"), r)
		inventoryResponse(c, v, e, false)
	})
	g.POST("/categories", func(c *gin.Context) {
		var r service.CreateInventoryCategoryRequest
		if !inventoryBind(c, &r) {
			return
		}
		v, e := h.service.CreateCategory(middleware.GetUserID(c), r)
		inventoryResponse(c, v, e, true)
	})
	g.PUT("/categories/:id", func(c *gin.Context) {
		var r service.UpdateInventoryCategoryRequest
		if !inventoryBind(c, &r) {
			return
		}
		v, e := h.service.UpdateCategory(middleware.GetUserID(c), c.Param("id"), r)
		inventoryResponse(c, v, e, false)
	})
	g.DELETE("/categories/:id", func(c *gin.Context) {
		var r struct {
			Version uint64 `json:"version"`
		}
		if !inventoryBind(c, &r) {
			return
		}
		inventoryResponse(c, nil, h.service.DeleteCategory(middleware.GetUserID(c), c.Param("id"), r.Version), false)
	})

}
