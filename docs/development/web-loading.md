# Web 生产产物只读验证

先执行 `pnpm --dir web build` 和 `pnpm --dir web verify:loading`。

本机使用现有主开发源站运行生产产物检查：

```bash
LEDGER_WEB_E2E_BASE_URL=http://127.0.0.1:30550 \
LEDGER_WEB_E2E_DIST_DIR="$PWD/web/dist" \
pnpm --dir web exec playwright test e2e/production-loading-readonly.e2e.ts
```

该方式只在测试浏览器中拦截静态文件，既不替换主服务，也不启动第二套环境。CI 使用其原有临时后端直接服务生产产物。拦截会影响 HTTP 缓存，因此这些用例只证明路由加载和文档内模块复用，不能用请求次数冒充真实磁盘缓存或部署性能。

自定义 `base` 的构建可在仓库外输出产物，并将其目录交给 `LEDGER_WEB_E2E_DIST_DIR`；
静态检查可执行 `pnpm --dir web exec node scripts/verify-loading.mjs /absolute/path/to/dist`。
这只能验证产物路径和浏览器加载关系，不能代替实际部署的子路径挂载、CDN 和反向代理验收。
完整响应检查 HTTP 状态和 MIME；304 只在此前已验证该资源实体时复用已有验证结果。
