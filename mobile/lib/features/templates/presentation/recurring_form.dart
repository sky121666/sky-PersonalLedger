import 'package:material_ui/material_ui.dart';

import '../../transactions/data/transaction_models.dart';
import '../data/recurring_repository.dart';

class RecurringForm extends StatefulWidget {
  const RecurringForm({
    super.key,
    required this.accounts,
    required this.categories,
    required this.today,
    required this.busy,
    required this.error,
    required this.onCancel,
    required this.onSave,
  });
  final List<LedgerAccount> accounts;
  final List<LedgerCategory> categories;
  final String today;
  final bool busy;
  final String? error;
  final VoidCallback onCancel;
  final ValueChanged<Map<String, Object>> onSave;

  @override
  State<RecurringForm> createState() => _RecurringFormState();
}

class _RecurringFormState extends State<RecurringForm> {
  final _form = GlobalKey<FormState>();
  String _name = '',
      _remark = '',
      _amount = '',
      _category = '',
      _type = 'expense',
      _frequency = 'monthly';
  late String _date = widget.today;
  late String _account = widget.accounts.first.id;
  Map<String, String> get _accounts => {
    for (final a in widget.accounts)
      if (_type != 'income' || a.type != 'prepaid') a.id: a.name,
  };
  Map<String, String> get _categories => {
    '': '未分类',
    for (final c in widget.categories)
      if (c.type == _type &&
          !['还款', '借贷', '期初余额', '余额调整', '转账'].contains(c.name.trim()) &&
          !c.name.contains('充值'))
        c.id: c.name,
  };

  void _submit() {
    if (widget.busy || !_form.currentState!.validate()) return;
    widget.onSave({
      'name': _name.trim(),
      'type': _type,
      'account_id': _account,
      if (_category.isNotEmpty) 'category_id': _category,
      'amount': recurringAmount(_amount)!,
      'frequency': _frequency,
      'start_date': _date,
      'remark': _remark.trim(),
    });
  }

  Future<void> _pickDate() async {
    final date = await showDatePicker(
      context: context,
      initialDate: DateTime.parse(_date),
      firstDate: DateTime(1),
      lastDate: DateTime(9999, 12, 31),
    );
    if (mounted && date != null) {
      setState(() => _date = date.toIso8601String().split('T').first);
    }
  }

  Widget _select(
    String label,
    String value,
    Map<String, String> choices,
    ValueChanged<String> change,
  ) {
    return DropdownButtonFormField<String>(
      key: ValueKey('$label/$value'),
      initialValue: choices.containsKey(value) ? value : null,
      decoration: InputDecoration(labelText: label),
      isExpanded: true,
      itemHeight: null,
      items: [
        for (final e in choices.entries)
          DropdownMenuItem(
            value: e.key,
            child: Text(e.value, maxLines: 2, overflow: TextOverflow.ellipsis),
          ),
      ],
      validator: (v) => choices.containsKey(v) ? null : '请选择可用$label',
      onChanged: widget.busy
          ? null
          : (v) {
              if (v != null) setState(() => change(v));
            },
    );
  }

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.only(bottom: 24),
      child: Form(
        key: _form,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              spacing: 12,
              children: [
                for (final t in ['expense', 'income'])
                  ChoiceChip(
                    label: Text(t == 'expense' ? '支出' : '收入'),
                    selected: _type == t,
                    onSelected: widget.busy
                        ? null
                        : (_) => setState(() {
                            if (_type == t) return;
                            _type = t;
                            _category = '';
                            if (!_accounts.containsKey(_account)) {
                              _account = _accounts.keys.firstOrNull ?? '';
                            }
                          }),
                  ),
              ],
            ),
            TextFormField(
              enabled: !widget.busy,
              decoration: const InputDecoration(
                labelText: '名称',
                counterText: '',
              ),
              maxLength: 100,
              onChanged: (v) => _name = v,
              validator: (_) => _name.trim().isEmpty
                  ? '请输入名称'
                  : _name.contains('充值')
                  ? '充值不支持周期入账'
                  : null,
            ),
            TextFormField(
              enabled: !widget.busy,
              decoration: const InputDecoration(
                labelText: '金额（元）',
                counterText: '',
              ),
              maxLength: 24,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              onChanged: (v) => _amount = v,
              validator: (_) =>
                  recurringAmount(_amount) == null ? '请输入正数，最多两位小数' : null,
            ),
            _select('账户', _account, _accounts, (v) => _account = v),
            _select('分类', _category, _categories, (v) => _category = v),
            OutlinedButton.icon(
              onPressed: widget.busy ? null : _pickDate,
              icon: const Icon(Icons.calendar_today_outlined),
              label: Text('起始日期 · $_date'),
            ),
            _select('周期', _frequency, frequencies, (v) => _frequency = v),
            TextFormField(
              enabled: !widget.busy,
              decoration: const InputDecoration(
                labelText: '备注（选填）',
                counterText: '',
              ),
              maxLength: 255,
              onChanged: (v) => _remark = v,
              validator: (_) => _remark.contains('充值') ? '充值不支持周期入账' : null,
            ),
            if (widget.error != null)
              Text(
                widget.error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: widget.busy ? null : _submit,
              child: const Text('保存账单'),
            ),
            TextButton(
              onPressed: widget.busy ? null : widget.onCancel,
              child: const Text('取消'),
            ),
          ],
        ),
      ),
    );
  }
}
