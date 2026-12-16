import 'package:material_ui/material_ui.dart';

import '../data/ledger_bookmarks.dart';

class LedgerBookmarksPanel extends StatefulWidget {
  const LedgerBookmarksPanel({
    super.key,
    required this.store,
    required this.address,
    required this.onSelect,
  });
  final LedgerBookmarks store;
  final TextEditingController address;
  final ValueChanged<String>? onSelect;

  @override
  State<LedgerBookmarksPanel> createState() => _LedgerBookmarksPanelState();
}

class _LedgerBookmarksPanelState extends State<LedgerBookmarksPanel> {
  final _name = TextEditingController();
  List<LedgerBookmark>? _items;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final items = await widget.store.read();
      if (mounted) setState(() => _items = items);
    } catch (_) {
      if (mounted) {
        setState(() {
          _items = null;
          _error = '无法读取本机收藏，请重新展开重试';
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _change([LedgerBookmark? remove]) async {
    if (_busy || _items == null || widget.onSelect == null) return;
    final next = [..._items!];
    if (remove != null) {
      next.remove(remove);
    } else {
      try {
        next.add(widget.store.validate(_name.text, widget.address.text, next));
      } on FormatException catch (e) {
        setState(() => _error = e.message);
        return;
      }
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.store.write(next);
      if (!mounted) return;
      if (remove == null) _name.clear();
      setState(() => _items = next);
    } catch (_) {
      if (mounted) setState(() => _error = '保存失败，请重试');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final enabled = !_busy && widget.onSelect != null;
    return ExpansionTile(
      tilePadding: EdgeInsets.zero,
      leading: const Icon(Icons.bookmarks_outlined),
      title: const Text('常用账本'),
      onExpansionChanged: (open) {
        if (open) _load();
      },
      children: [
        if (_busy) const LinearProgressIndicator(),
        if (_items != null) ...[
          for (final item in _items!)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(item.name),
              subtitle: Text(item.address, textDirection: TextDirection.ltr),
              onTap: enabled ? () => widget.onSelect!(item.address) : null,
              trailing: IconButton(
                tooltip: '移除${item.name}',
                onPressed: enabled ? () => _change(item) : null,
                icon: const Icon(Icons.delete_outline),
              ),
            ),
          Text(
            '仅在本机加密保存，点选只填入地址。',
            style: Theme.of(context).textTheme.bodySmall,
          ),
          TextField(
            controller: _name,
            enabled: enabled,
            maxLength: 40,
            decoration: const InputDecoration(
              labelText: '账本名称',
              counterText: '',
            ),
          ),
          TextButton.icon(
            onPressed: enabled ? () => _change() : null,
            icon: const Icon(Icons.bookmark_add_outlined),
            label: const Text('收藏上方地址'),
          ),
        ],
        if (_error != null)
          Semantics(
            liveRegion: true,
            child: Text(
              _error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ),
      ],
    );
  }
}
