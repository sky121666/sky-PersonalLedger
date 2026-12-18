# 参与贡献

感谢为 Personal Ledger 提交改进。项目优先接受范围明确、可验证并保持私有部署边界的变更。

## 开始之前

1. 从最新 `main` 创建短期分支；
2. 不提交 `.env`、数据库、备份、上传文件、签名材料或 API Key；
3. 涉及数据库迁移、认证、备份恢复、公共 API 或发布流程时，在 PR 中说明兼容性和回滚方式；
4. UI 变更需同时覆盖桌面与移动视口，Flutter 变更需说明验证平台。

## 验证

[CI](.github/workflows/ci.yml) 列出安全、后端、Web 和移动端检查。本地使用[已有 Demo](docs/development/dev-preview.md)。[完整 E2E](docs/development/clients.md) 会启动单独的后端。

## Pull Request

PR 请保持单一目的，并写明：

- 问题和修复结果；
- 影响的客户端或接口；
- 已执行的验证；
- 数据迁移、隐私、安全或发布风险；
- 未覆盖的实体设备或外部服务边界。

所有 PR 必须通过 [CI](.github/workflows/ci.yml)（`Safety`、`Backend`、`Web`、`Mobile`）；如改动涉及专项或手动检查（如跨数据库矩阵、依赖审计、隔离端到端测试或签名发版前预检），需按实际执行记录单列说明，不能用日常 CI 替代专项检查。
