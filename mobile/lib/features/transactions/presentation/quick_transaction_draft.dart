part of 'quick_transaction_page.dart';

// Only the create endpoint supports idempotency. Reuse the original wire body,
// including its timestamp and tag ordering, even after a process restart.
class _DraftCreate extends TransactionFormData {
  _DraftCreate(TransactionFormData form, this.body)
    : super(
        type: form.type,
        amount: form.amount,
        accountId: form.accountId,
        transactionDate: form.transactionDate,
        categoryId: form.categoryId,
        toAccountId: form.toAccountId,
        remark: form.remark,
        images: form.images,
        tags: form.tags,
        memberId: form.memberId,
        paidByMemberId: form.paidByMemberId,
      );
  final DraftFields body;
  @override
  DraftFields toJson() => {...body};
}

extension _QuickDraft on _QuickTransactionPageState {
  DraftFields _snapshot() => {
    'amount': _amountController.text,
    'remark': _remarkController.text,
    'tagInput': _customTagController.text,
    'type': _type.value,
    'date': _transactionDate.toUtc().toIso8601String(),
    'account': _accountId,
    'to': _toAccountId,
    'category': _categoryId,
    'member': _memberId,
    'payer': _paidByMemberId,
    'chosen': _paidByMemberChosen,
    'tags': _selectedTags.toList(),
    'paths': _attachments.map((a) => a.path).toList(),
    'original': _originalAttachmentPaths.toList(),
    'id': _persistedTransactionId,
    'reloaded':
        !_isEditing &&
        _persistedTransactionId != null &&
        _persistedCoreTransaction == null,
    'revision': _persistedRevision,
    'images': _persistedAttachmentImages,
    'conflict': _revisionConflict,
    'request': _unknownRequest,
    if (_persistedCoreTransaction != null) ...{
      'saved': _persistedCoreFormData!.toJson(),
      'core': _savedSnapshot ?? _persistedCoreTransaction!.coreSnapshot,
    },
    if (_pendingAttachmentWrite case final pending?)
      'patch': {'revision': pending.revision, 'images': pending.images},
  };

  void _startDraft() {
    _draftReady = true;
    _lastDraft = jsonEncode(_snapshot());
  }

  void _edited({bool filesChanged = false}) {
    if (!_draftReady || _fieldsLocked || _draftStore == null) return;
    final fields = _snapshot();
    final text = jsonEncode(fields);
    if (!filesChanged && text == _lastDraft) return;
    _lastDraft = text;
    unawaited(_checkpoint(fields).catchError((Object _) {}));
  }

  Future<void> _checkpoint([DraftFields? fields]) async {
    final store = _draftStore;
    if (store == null) return;
    try {
      _checkLedger();
      await store.save(fields ?? _snapshot(), _pendingAttachmentFiles);
      _checkLedger();
      _markDraftFailure(false);
    } catch (_) {
      _markDraftFailure(true);
      rethrow;
    }
  }

  Future<void> _offerDraft(TransactionDraft draft) async {
    final d = draft.fields;
    final uncertain = d['request'] != null;
    final saved = d['saved'] != null;
    final resume = await showAppConfirmDialog(
      context: context,
      title: uncertain
          ? '上次提交结果未知'
          : saved
          ? '交易已保存'
          : '发现未完成的记账',
      message: uncertain
          ? '请先核对流水。放弃草稿不会撤销可能已入账的交易。'
          : saved
          ? '继续处理附件？放弃只会清除本机草稿。'
          : '继续上次的填写？放弃会清除本机草稿和待上传副本。',
      confirmText: '继续',
      cancelText: '放弃草稿',
    );
    if (!mounted) return;
    if (!resume) {
      // Dismissing a dialog must never erase an uncertain request.
      final discard = await showAppConfirmDialog(
        context: context,
        title: '确认放弃草稿？',
        message: uncertain ? '请确认已核对交易流水，避免重复入账。' : '待上传副本将一并清除。',
        confirmText: '确认放弃',
        cancelText: '保留草稿',
        isDanger: true,
      );
      if (!mounted) return;
      if (discard) {
        _checkLedger();
        await _draftStore!.clear();
        return;
      }
    }
    _checkLedger();
    final id = d['id'] as String?;
    final revision = d['revision'] as String;
    if ((_isEditing && id != widget.editingTransaction!.id) ||
        (!_isEditing && !saved && id != null && d['reloaded'] != true) ||
        (saved && (id == null || uncertain)) ||
        (id != null && (id.isEmpty || revision.isEmpty))) {
      throw const FormatException();
    }
    _amountController.text = d['amount'] as String;
    _remarkController.text = d['remark'] as String;
    _customTagController.text = d['tagInput'] as String;
    _showMoreOptions = true;
    _showTagList = _showCustomTagInput = _customTagController.text.isNotEmpty;
    _type = TransactionType.values.singleWhere((t) => t.value == d['type']);
    _transactionDate = DateTime.parse(d['date'] as String).toLocal();
    _accountId = d['account'] as String?;
    _toAccountId = d['to'] as String?;
    _categoryId = d['category'] as String?;
    _memberId = d['member'] as String?;
    _paidByMemberId = d['payer'] as String?;
    _paidByMemberChosen = d['chosen'] as bool;
    _selectedTags
      ..clear()
      ..addAll((d['tags'] as List).cast<String>());
    _originalAttachmentPaths = (d['original'] as List).cast<String>().toSet();
    _attachments = (d['paths'] as List)
        .cast<String>()
        .map(LedgerAttachment.fromPath)
        .toList();
    _pendingAttachmentFiles = draft.files;
    _persistedTransactionId = id;
    _persistedRevision = revision;
    _persistedAttachmentImages = d['images'] as String;
    _unknownRequest = d['request'] as DraftFields?;
    if (uncertain) {
      final body = {..._unknownRequest!};
      if (id == null &&
          !RegExp(r'^[\w-]{32}$')
              .hasMatch(body.remove('idempotency_key') as String)) {
        throw const FormatException();
      }
      if (jsonEncode(body) !=
          jsonEncode(
            _currentFormData(
              images: encodeAttachmentPaths(
                _attachments.map((a) => a.path).toList(),
              ),
            ).toJson(),
          )) {
        throw const FormatException();
      }
    }
    _attachmentRetryPending = saved;
    if (saved) {
      final item = TransactionItem.fromJson({
        ...d['saved'] as DraftFields,
        'id': id,
        'edit_version': revision,
      });
      _persistedCoreFormData = TransactionFormData.fromTransaction(item);
      _persistedCoreTransaction = item;
      _savedSnapshot = d['core'] as DraftFields;
    }
    if (d['patch'] case final DraftFields patch) {
      if (!saved ||
          patch['revision'] != revision ||
          patch['images'] !=
              encodeAttachmentPaths(_attachments.map((a) => a.path).toList())) {
        throw const FormatException();
      }
      _pendingAttachmentWrite = (
        revision: revision,
        images: patch['images'] as String,
      );
      _attachmentResponseUnknown = true;
    }
    _revisionConflict = d['conflict'] as bool;
    if (_revisionConflict) _errorMessage = '交易版本有冲突，请重新读取交易。';
    _draftReady = true;
  }
}
