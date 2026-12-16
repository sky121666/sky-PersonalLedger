import 'package:flutter/foundation.dart';

/// 资产趋势接口返回格式不正确时抛出，界面据此提示重新加载。
class AssetTrendFormatException extends FormatException {
  const AssetTrendFormatException([super.message = '资产趋势响应格式不正确']);
}

/// 基于账户余额日志的历史资产/负债趋势，与用户确认后的扩展净值是两个口径。
@immutable
class AssetTrend {
  const AssetTrend({
    required this.items,
    required this.currentAssets,
    required this.currentDebts,
    required this.currentNetWorth,
  });

  final List<AssetTrendItem> items;
  final double currentAssets;
  final double currentDebts;
  final double currentNetWorth;

  bool get isEmpty => items.isEmpty;

  factory AssetTrend.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const AssetTrendFormatException();
    }
    final rawItems = json['items'];
    if (rawItems is! List) {
      throw const AssetTrendFormatException();
    }
    return AssetTrend(
      items: rawItems.map(AssetTrendItem.fromJson).toList(growable: false),
      currentAssets: _money(json['current_assets']),
      currentDebts: _money(json['current_debts']),
      currentNetWorth: _money(json['current_net_worth']),
    );
  }
}

@immutable
class AssetTrendItem {
  const AssetTrendItem({
    required this.month,
    required this.totalAssets,
    required this.totalDebts,
    required this.netWorth,
    required this.monthIncome,
    required this.monthExpense,
  });

  /// 服务端本地月份，格式为 `YYYY-MM`。
  final String month;
  final double totalAssets;
  final double totalDebts;
  final double netWorth;
  final double monthIncome;
  final double monthExpense;

  /// 窄屏图表用的短标签，例如 `2026-11` → `11月`。
  String get shortLabel {
    final parts = month.split('-');
    if (parts.length < 2) return month;
    final monthNumber = int.tryParse(parts[1]);
    return monthNumber == null ? month : '$monthNumber月';
  }

  factory AssetTrendItem.fromJson(Object? json) {
    if (json is! Map<String, dynamic>) {
      throw const AssetTrendFormatException();
    }
    final month = json['month'];
    if (month is! String || month.isEmpty) {
      throw const AssetTrendFormatException();
    }
    return AssetTrendItem(
      month: month,
      totalAssets: _money(json['total_assets']),
      totalDebts: _money(json['total_debts']),
      netWorth: _money(json['net_worth']),
      monthIncome: _money(json['month_income']),
      monthExpense: _money(json['month_expense']),
    );
  }
}

double _money(Object? value) {
  if (value is num && value.isFinite) {
    return value.toDouble();
  }
  throw const AssetTrendFormatException();
}
