# hipp-metric 运行

## 本地

```sh
cd hipp-metric/server
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m hipp_metric init-env
# 编辑仓库根 .env：HIPP_MANAGER_BASE；本地可 METRIC_DEV_AUTH=1
.venv/bin/python -m hipp_metric
```

用户端：`cd web && npm install && npm run dev`（代理 `/api` → `127.0.0.1:9300`）。  
管理端：`cd manager && npm install && npm run dev`。

生产构建：

```sh
cd web && npm run build
cd manager && npm run build
```

浏览器请求 `/metric/api/...`；Nginx 将 `/metric/` 反代到本机 9300。密钥只放服务器 `.env`，勿提交。

## 生产-yin

底稿与步骤：`study/配置信息/生产-yin/hipp-metric/`（`metric.env`、`Smetric`、`metric-locations.inc`、`部署说明.md`）。

```sh
HIPP_DEPLOY_HOST=root@8.137.33.38 \
HIPP_DEPLOY_REMOTE=/data/hipp-metric \
HIPP_DEPLOY_LOCAL=/Users/shunyaoyin/Documents/ai-company/hipp/hipp-metric \
HIPP_DEPLOY_ENV=study/配置信息/生产-yin/hipp-metric/metric.env \
HIPP_DEPLOY_BUILD=1 \
HIPP_DEPLOY_SSH_PASS='<见账号信息.md>' \
bash .cursor/tools/hipp-metric/deploy.sh
```

健康检查：`GET /api/health` → `{"ok":true,"product":"metric"}`。
