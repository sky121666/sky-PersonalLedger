import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../application/offline_transactions.dart';

/// Mount once in the authenticated shell, outside the tab stack.
class OfflineSyncBar extends ConsumerStatefulWidget {
  const OfflineSyncBar({super.key});
  @override
  ConsumerState<OfflineSyncBar> createState() => _OfflineSyncBarState();
}

class _OfflineSyncBarState extends ConsumerState<OfflineSyncBar>
    with WidgetsBindingObserver {
  Timer? _timer;
  int _delay = 5;
  bool _active = true;
  OfflineQueue? _queue;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    _timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    _timer?.cancel();
    _timer = null;
    if (_active) unawaited(_attempt());
  }

  Future<void> _attempt({Set<String> approved = const {}}) async {
    final queue = _queue;
    if (queue == null || !_active || queue.busy) return;
    _timer?.cancel();
    _timer = null;
    await queue.sync(approved: approved);
    if (!mounted || queue != _queue) return;
    _delay = queue.shouldRetry ? (_delay * 2).clamp(5, 60) : 5;
    _schedule(queue);
  }

  void _schedule(OfflineQueue queue) {
    if (!_active || queue.busy || !queue.shouldRetry || _timer != null) return;
    _timer = Timer(Duration(seconds: _delay), _attempt);
  }

  Future<void> _retry(OfflineQueue queue) async {
    final review = queue.items.where(queue.needsReview).toList();
    if (review.isNotEmpty) {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('核对待同步交易'),
          content: SingleChildScrollView(
            child: Text(
              [
                '请先核对当前账本流水，避免重复记账。确认后将补传以下交易。',
                for (final e in review) queue.reviewSummary(e),
              ].join('\n\n'),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('取消'),
            ),
            TextButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('确认重试'),
            ),
          ],
        ),
      );
      if (confirmed != true || !mounted || queue != _queue) return;
    }
    await _attempt(approved: review.map((e) => e.key).toSet());
  }

  @override
  Widget build(BuildContext context) {
    final snapshot = ref.watch(offlineTransactionsProvider);
    final queue = ref.read(offlineTransactionsProvider.notifier).session;
    if (queue != _queue) {
      _queue = queue;
      _timer?.cancel();
      _timer = null;
      _delay = 5;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted ||
            queue != _queue ||
            !_active ||
            queue.identity.client.dio.options.baseUrl.isEmpty) {
          return;
        }
        unawaited(queue.options().then<void>((_) {}, onError: (Object _) {}));
        unawaited(_attempt());
      });
    }
    _schedule(queue);
    if (snapshot.items.isEmpty && !snapshot.unavailable) {
      return const SizedBox.shrink();
    }
    final review = snapshot.items.any(queue.needsReview);
    return SafeArea(
      bottom: false,
      child: Material(
        color: Theme.of(context).colorScheme.surfaceContainerHigh,
        child: Padding(
          padding: const EdgeInsetsDirectional.only(start: 16, end: 6),
          child: Row(
            children: [
              const Icon(Icons.cloud_upload_outlined, size: 18),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  snapshot.unavailable
                      ? '待同步记录读取失败'
                      : '${snapshot.items.length} 笔待同步${review ? ' · 需核对' : ''}',
                ),
              ),
              TextButton(
                onPressed: snapshot.busy ? null : () => _retry(queue),
                child: Text(
                  snapshot.busy
                      ? '同步中'
                      : review
                      ? '核对重试'
                      : '重试',
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
