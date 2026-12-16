import 'package:flutter_riverpod/flutter_riverpod.dart';

/// An initialized Riverpod 3 provider can still be dormant or invalidated.
/// Keep only live sources so opening quick entry cannot trigger a fetch.
final activeSourcesProvider = Provider((ref) => ActiveSources());

class ActiveSources {
  final _sources = <Object, Ref>{};

  void track(Object key, Ref source) {
    _sources[key] = source;
    source.onDispose(() {
      if (identical(_sources[key], source)) _sources.remove(key);
    });
  }

  bool contains(Object key) {
    final source = _sources[key];
    return source != null && source.mounted && !source.isPaused;
  }
}
