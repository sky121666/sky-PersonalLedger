package model

import "time"

type InventoryAppearance struct {
	Kind  string `json:"kind"`
	Value string `json:"value"`
	Color string `json:"color"`
}

type InventoryCategory struct {
	ID         string               `gorm:"type:varchar(36);primaryKey" json:"id"`
	UserID     uint                 `gorm:"not null;index" json:"-"`
	Name       string               `gorm:"size:100;not null" json:"name"`
	ParentID   *string              `gorm:"size:36;index" json:"parent_id"`
	Kind       string               `gorm:"size:16;not null" json:"kind"`
	Appearance *InventoryAppearance `gorm:"serializer:json;type:text" json:"appearance"`
	SortOrder  int                  `json:"sort_order"`
	Archived   bool                 `json:"archived"`
	Version    uint64               `gorm:"not null" json:"version"`
}

type InventoryItem struct {
	Barcode     string               `gorm:"size:64;index" json:"barcode"`
	NeedRestock bool                 `gorm:"not null;default:false" json:"need_restock"`
	ID          string               `gorm:"type:varchar(36);primaryKey" json:"id"`
	UserID      uint                 `gorm:"not null;index" json:"-"`
	Name        string               `gorm:"size:200;not null" json:"name"`
	Spec        string               `gorm:"size:200" json:"spec"`
	CategoryID  *string              `gorm:"size:36;index" json:"category_id"`
	Appearance  *InventoryAppearance `gorm:"serializer:json;type:text" json:"appearance"`
	Archived    bool                 `json:"archived"`
	Version     uint64               `gorm:"not null" json:"version"`
	Batches     []InventoryBatch     `gorm:"-" json:"batches"`
	CreatedAt   time.Time            `json:"created_at"`
	UpdatedAt   time.Time            `json:"updated_at"`
}

type InventoryBatch struct {
	Quantity    *float64 `json:"quantity"`
	Unit        string   `gorm:"size:20" json:"unit"`
	OpenedOn    string   `gorm:"size:10" json:"opened_on"`
	ID          string   `gorm:"type:varchar(36);primaryKey" json:"id"`
	UserID      uint     `gorm:"not null;index" json:"-"`
	ItemID      string   `gorm:"size:36;not null;index" json:"item_id"`
	Location    string   `gorm:"size:100" json:"location"`
	Status      string   `gorm:"size:16;not null" json:"status"`
	ExpiresOn   string   `gorm:"size:10" json:"expires_on"`
	ConfirmedOn string   `gorm:"size:10;not null" json:"confirmed_on"`
	Version     uint64   `gorm:"not null" json:"version"`
}

// Requests retain original payload hashes even after facts are edited.
type InventoryRequest struct {
	UserID      uint   `gorm:"primaryKey;autoIncrement:false"`
	KeyHash     string `gorm:"type:varchar(64);primaryKey"`
	PayloadHash string `gorm:"size:64;not null"`
	Operation   string `gorm:"size:16;not null"`
	CategoryID  string `gorm:"size:36"`
	ItemID      string `gorm:"size:36"`
	BatchID     string `gorm:"size:36"`
}

type InventoryState struct {
	UserID      uint `gorm:"primaryKey;autoIncrement:false"`
	Initialized bool `gorm:"not null"`
}
