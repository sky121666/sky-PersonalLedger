package handler

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"runtime"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

type ExportHandler struct {
	service *service.ExportService
}

type exportContextReader struct {
	ctx    context.Context
	reader io.Reader
}

type exportStage struct {
	file   *os.File
	buffer bytes.Buffer
}

func newExportStage(memoryOnly bool) (*exportStage, error) {
	stage := &exportStage{}
	if memoryOnly {
		return stage, nil
	}
	file, err := os.CreateTemp("", ".personal-ledger-export-*.csv")
	if err != nil {
		return nil, err
	}
	if err := os.Remove(file.Name()); err != nil {
		closeErr := file.Close()
		removeErr := os.Remove(file.Name())
		if errors.Is(removeErr, os.ErrNotExist) {
			removeErr = nil
		}
		return nil, errors.Join(err, closeErr, removeErr)
	}
	stage.file = file
	return stage, nil
}

func (stage *exportStage) Write(data []byte) (int, error) {
	if stage.file != nil {
		return stage.file.Write(data)
	}
	return stage.buffer.Write(data)
}

func (stage *exportStage) reader() (io.Reader, int64, error) {
	if stage.file == nil {
		return bytes.NewReader(stage.buffer.Bytes()), int64(stage.buffer.Len()), nil
	}
	if _, err := stage.file.Seek(0, io.SeekStart); err != nil {
		return nil, 0, err
	}
	info, err := stage.file.Stat()
	if err != nil {
		return nil, 0, err
	}
	return stage.file, info.Size(), nil
}

func (stage *exportStage) Close() error {
	if stage.file != nil {
		return stage.file.Close()
	}
	return nil
}

func (reader exportContextReader) Read(buffer []byte) (int, error) {
	if err := reader.ctx.Err(); err != nil {
		return 0, err
	}
	return reader.reader.Read(buffer)
}

func NewExportHandler(service *service.ExportService) *ExportHandler {
	return &ExportHandler{service: service}
}

// ExportCSV exports transactions to CSV
func (h *ExportHandler) ExportCSV(c *gin.Context) {
	userID := c.GetUint("userID")

	filter := service.ExportFilter{
		StartDate: c.Query("start_date"),
		EndDate:   c.Query("end_date"),
		Type:      c.Query("type"),
		AccountID: c.Query("account_id"),
	}

	if err := service.ValidateExportFilter(filter); err != nil {
		response.BadRequest(c, "invalid export date")
		return
	}

	sendCSVExport(c, func(output io.Writer) error {
		return h.service.WriteTransactionsCSV(c.Request.Context(), userID, filter, output)
	})
}

func sendCSVExport(c *gin.Context, generate func(io.Writer) error) {
	stage, err := newExportStage(runtime.GOOS == "windows")
	if err != nil {
		internalServerError(c, err, "failed to export transactions")
		return
	}
	defer func() {
		if err := stage.Close(); err != nil {
			_ = c.Error(err)
		}
	}()

	err = generate(stage)
	if err != nil {
		var parseErr *time.ParseError
		if errors.As(err, &parseErr) {
			response.BadRequest(c, "invalid export date")
			return
		}
		internalServerError(c, err, "failed to export transactions")
		return
	}

	reader, size, err := stage.reader()
	if err != nil {
		internalServerError(c, err, "failed to export transactions")
		return
	}

	filename := fmt.Sprintf("transactions_%s.csv", time.Now().Format("20060102"))
	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Length", strconv.FormatInt(size, 10))
	setAttachmentHeader(c, filename)
	c.Status(http.StatusOK)
	if _, err := io.Copy(c.Writer, exportContextReader{ctx: c.Request.Context(), reader: reader}); err != nil {
		_ = c.Error(err)
	}
}

// GetYearlyReport returns annual statistics
func (h *ExportHandler) GetYearlyReport(c *gin.Context) {
	userID := c.GetUint("userID")

	yearStr := c.Query("year")
	year := time.Now().Year()
	if yearStr != "" {
		if y, err := strconv.Atoi(yearStr); err == nil {
			year = y
		}
	}

	report, err := h.service.GetYearlyReportWithContext(c.Request.Context(), userID, year)
	if err != nil {
		internalServerError(c, err, "failed to load yearly report")
		return
	}

	response.Success(c, report)
}

// GetAvailableYears returns years that have transactions
func (h *ExportHandler) GetAvailableYears(c *gin.Context) {
	userID := c.GetUint("userID")

	years, err := h.service.GetAvailableYearsWithContext(c.Request.Context(), userID)
	if err != nil {
		internalServerError(c, err, "failed to load available years")
		return
	}

	response.Success(c, gin.H{"years": years})
}
