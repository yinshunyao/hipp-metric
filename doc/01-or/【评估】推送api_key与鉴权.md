# 背景

推送端（如 hipp-cv 推理网关、insect 流水线）往评估项目写样本时需要稳定凭据。项目级令牌须由 metric 签发与轮换，推送端只持有，不得自建有效密钥。

# 目标

1. 每个评估项目由平台签发推送 `api_key`。
2. 支持轮换；明文仅在创建与轮换响应中出现。
3. 推送请求可用 `X-Api-Key`（推荐）鉴权。

# 要求

## 功能性要求

1. 创建项目时返回一次明文 `api_key`。
2. 日常查询只返回 `api_key_masked`。
3. 所有者可调用轮换接口作废旧 key。
4. 兼容头：`X-Api-Key`、`X-Ingest-Token`、非会话格式的 `Authorization: Bearer`。
5. 运维可在管理端查看推送凭证（明文 `api_key`）；仅管理端、禁止用户端与列表批量下发。
6. 运维可在管理端直接创建评估项目（随机签发推送 `api_key`），供 cv 等上游一键建项。

## 非功能性要求

1. 密钥不得写入前端静态资源或公开日志。

# 当前工作项

# 已完成工作项

## 需求

- 推送 api_key 与鉴权（首版）
- 运维查看推送凭证（`GET /api/admin/projects/{id}/push-credential`）
- 运维 `POST /api/admin/projects` 创建项目并返回明文 api_key
