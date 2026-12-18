# 客户端开发

## Web

在仓库根目录用 `./scripts/check-toolchain-consistency.sh --runtime` 核对工具版本，执行 `pnpm --dir web install --frozen-lockfile` 后参照[开发预览](dev-preview.md)。

[CI 的 Web 任务](../../.github/workflows/ci.yml) 运行 lint、测试和构建。模块边界或主题变化时，在 Web 目录另跑 `pnpm verify:architecture` 或 `pnpm verify:themes`。更新 [OpenAPI](../../web/contracts/openapi.json) 后用 `pnpm --dir web contracts:generate` 生成客户端，`pnpm --dir web verify:contracts` 可只读比对。浏览器检查见[加载与缓存](web-loading.md)。

## Flutter

CI 与本项目当前验证基线使用 Flutter 3.50.3（Dart 3.14.3）。使用其他 SDK 前，先确认 `pubspec.yaml` 的 SDK 约束和锁定依赖仍可解析。

    cd mobile
    flutter pub get
    flutter analyze
    flutter test
    flutter run

## 独立演练

Web 和移动端的完整 E2E 套件会另启 API。CI 以外仅在明确批准的独立演练中为对应命令设置 `LEDGER_ALLOW_ISOLATED_E2E=1`。移动端平台参数见[真实后端演练](../mobile-real-backend-e2e.md)。

## UI 截图测试

    cd mobile
    flutter test -d flutter-tester integration_test/premium_screens_smoke_test.dart

截图测试覆盖浅色/深色主题、首页、交易、账户、报表、家庭、AI、数据管理、设备授权和设置页。
