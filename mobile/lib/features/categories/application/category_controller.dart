import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/providers/core_providers.dart';
import '../data/category.dart';
import '../data/category_repository.dart';

final categoryRepositoryProvider = Provider<CategoryRepository>((ref) {
  return CategoryRepository(ref.watch(ledgerApiClientProvider));
});

final categoryListControllerProvider =
    NotifierProvider<CategoryListController, AsyncValue<CategoryListState>>(
      CategoryListController.new,
    );

class CategoryListState {
  const CategoryListState({required this.type, required this.categories});

  final CategoryType type;
  final List<Category> categories;

  CategoryListState copyWith({CategoryType? type, List<Category>? categories}) {
    return CategoryListState(
      type: type ?? this.type,
      categories: categories ?? this.categories,
    );
  }
}

class CategoryListController extends Notifier<AsyncValue<CategoryListState>> {
  @override
  AsyncValue<CategoryListState> build() {
    ref.watch(categoryRepositoryProvider);
    _type = CategoryType.expense;
    unawaited(_fetch());
    return const AsyncLoading();
  }

  CategoryType _type = CategoryType.expense;
  int _loadGeneration = 0;

  /// 切换分类类型并重新加载。
  Future<void> setType(CategoryType type) async {
    if (_type == type) {
      return;
    }
    _type = type;
    await load();
  }

  /// 加载当前类型分类列表。
  Future<void> load() async {
    if (!ref.mounted) return;
    state = const AsyncValue.loading();
    await _fetch();
  }

  Future<void> _fetch() async {
    final lifecycle = ref;
    final generation = ++_loadGeneration;
    final type = _type;
    final result = await AsyncValue.guard(() async {
      final result = await ref.read(categoryRepositoryProvider).list(type);
      return CategoryListState(
        type: type,
        categories: List.unmodifiable(result.categories),
      );
    });
    if (lifecycle.mounted && generation == _loadGeneration) state = result;
  }

  /// 创建分类并刷新列表。
  Future<void> create(CreateCategoryRequest request) async {
    final lifecycle = ref;
    await ref.read(categoryRepositoryProvider).create(request);
    if (lifecycle.mounted) await load();
  }

  /// 更新分类并刷新列表。
  Future<void> update(String id, UpdateCategoryRequest request) async {
    final lifecycle = ref;
    await ref.read(categoryRepositoryProvider).update(id, request);
    if (lifecycle.mounted) await load();
  }

  /// 删除分类并刷新列表。
  Future<void> delete(String id) async {
    final lifecycle = ref;
    await ref.read(categoryRepositoryProvider).delete(id);
    if (lifecycle.mounted) await load();
  }
}
