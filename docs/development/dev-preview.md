# 本地 Demo

浏览器访问 <http://127.0.0.1:30550>。先用 `lsof -nP -iTCP:30550 -iTCP:30551 -sTCP:LISTEN` 核对监听进程，再用 `lsof -a -p PID -d cwd` 核对目录。只补启动缺失的进程。

前端在仓库根目录运行 `pnpm --dir web dev`。文件事件失效时，确认归属并停止原前端后，用 `LEDGER_DEV_POLLING=1 pnpm --dir web dev` 启用轮询。

更新 API 时，先确认并停止本项目原 API，再用已有配置、数据库和附件启动。

```sh
mkdir -p output/dev
(cd backend && go build -o ../output/dev/ledger-server ./cmd/server) && python3 scripts/dev-api.py
```

[检查代理健康状态](http://127.0.0.1:30550/api/v1/health)。若数据库缺失，先核对原数据位置。不要重新初始化。
