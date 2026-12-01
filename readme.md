# hipp-metric

模型结果**评估与人工审核**平台：推送检测/分类结果，详细审核改框改类，快速审核（整图 + 并排分类裁剪），审核后按人工真值重算算法指标。

| 目录 | 作用 |
|:---|:---|
| `server/` | FastAPI：项目、推送、审核、管理 API |
| `web/` | 用户端。构建 `VITE_BASE=/metric/` |
| `manager/` | 业务管理端。路径 `/metric/manager/` |
| `doc/` | 需求 / 设计 / 测试 / 运维 |

产品码 `metric`。身份走 [hipp-manager](../hipp-manager/)；资金运营只在 `/mgr/manager/`。一期不计量扣费。用户端密码登录可用**手机号**或**管理账号**（如 `admin`），以便审阅运营创建的评估项目；验证码登录仍仅手机号。

## 快速开始

```sh
cd server
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m hipp_metric init-env
# 编辑仓库根 .env；本地可 METRIC_DEV_AUTH=1（验证码 000000）
.venv/bin/python -m hipp_metric
```

另开终端：

```sh
cd web && npm install && npm run dev
# 管理端
cd manager && npm install && npm run dev
```

运行细节见 [`doc/99-ops/run.md`](doc/99-ops/run.md)。

## 路径约定

| 对外 | 说明 |
|:---|:---|
| `/metric/` | 用户端 |
| `/metric/manager/` | 本产品业务管理 |
| `/metric/api/` 或同源 `/api/` | 后端接口（开发代理） |
