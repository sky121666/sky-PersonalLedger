package handler

import (
	"errors"
	"net/http"
	"net/netip"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

type FamilyHandler struct {
	memberService *service.FamilyMemberService
	reportProxies []netip.Prefix
}

func NewFamilyHandler(memberService *service.FamilyMemberService) *FamilyHandler {
	return &FamilyHandler{memberService: memberService}
}

func (h *FamilyHandler) ListMembers(c *gin.Context) {
	userID := c.GetUint("userID")

	members, err := h.memberService.List(userID)
	if err != nil {
		internalServerError(c, err, "failed to list family members")
		return
	}
	response.Success(c, members)
}

func (h *FamilyHandler) CreateMember(c *gin.Context) {
	userID := c.GetUint("userID")

	var req service.CreateFamilyMemberRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request")
		return
	}

	member, err := h.memberService.Create(userID, req)
	if err != nil {
		writeFamilyMemberError(c, err)
		return
	}
	response.Created(c, member)
}

func (h *FamilyHandler) UpdateMember(c *gin.Context) {
	userID := c.GetUint("userID")
	id := c.Param("id")

	var req service.UpdateFamilyMemberRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request")
		return
	}

	member, err := h.memberService.Update(id, userID, req)
	if err != nil {
		writeFamilyMemberError(c, err)
		return
	}
	response.Success(c, member)
}

func (h *FamilyHandler) DeleteMember(c *gin.Context) {
	userID := c.GetUint("userID")
	id := c.Param("id")

	if err := h.memberService.Delete(id, userID); err != nil {
		writeFamilyMemberError(c, err)
		return
	}
	response.Success(c, nil)
}

func (h *FamilyHandler) Summary(c *gin.Context) {
	userID := c.GetUint("userID")
	month := c.Query("month")
	period := c.Query("period")

	summary, err := h.memberService.SummaryByPeriod(userID, month, period)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.Success(c, summary)
}

func (h *FamilyHandler) Statistics(c *gin.Context) {
	userID := c.GetUint("userID")
	month := c.Query("month")
	period := c.Query("period")

	statistics, err := h.memberService.StatisticsByPeriod(userID, month, period)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.Success(c, statistics)
}

func writeFamilyMemberError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrFamilyMemberNotFound):
		response.NotFound(c, err.Error())
	case errors.Is(err, service.ErrFamilyMemberNameEmpty):
		response.BadRequest(c, err.Error())
	case errors.Is(err, service.ErrFamilyMemberDefaultDisabled):
		response.BadRequest(c, "默认成员必须启用，请先启用成员或取消默认")
	case errors.Is(err, service.ErrAttachmentRecoveryPending):
		response.Error(c, http.StatusServiceUnavailable, 50302, "attachment recovery is pending")
	case errors.Is(err, service.ErrUploadPathInvalid), errors.Is(err, service.ErrUploadPathForbidden), errors.Is(err, service.ErrAttachmentFileUnavailable):
		response.BadRequest(c, "头像文件无效或已丢失，请重新上传头像")
	default:
		internalServerError(c, err, "failed to process family member")
	}
}
