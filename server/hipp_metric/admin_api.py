"""管理端 API：运维登录与项目一览。"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from hipp_metric import auth_manager
from hipp_metric.auth_manager import AuthError
from hipp_metric.env import ServerSettings
from hipp_metric.errors import (
    CODE_BAD_PROJECT,
    CODE_MANAGER_REJECT,
    CODE_NOT_FOUND,
    CODE_UNAUTHORIZED,
    error_response,
)
from hipp_metric.store import TASK_TYPES, MetricStore


def bind_admin(settings: ServerSettings, store: MetricStore) -> APIRouter:
    router = APIRouter(prefix="/api/admin")

    def bearer(request: Request) -> str:
        auth = request.headers.get("Authorization") or ""
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        return ""

    def require_ops(request: Request) -> object:
        token = bearer(request)
        if settings.dev_auth and token.startswith("ops-"):
            return {"username": token[4:] or "admin"}
        if not settings.manager_base:
            return error_response(CODE_UNAUTHORIZED, "请先登录", status=401)
        try:
            return auth_manager.ensure_ops_online(settings.manager_base, token)
        except AuthError as exc:
            return error_response(CODE_UNAUTHORIZED, str(exc), status=401)

    @router.post("/auth/login")
    def login(body: dict[str, Any]) -> object:
        username = str(body.get("username") or "").strip()
        password = str(body.get("password") or "")
        if settings.dev_auth:
            if not username:
                return error_response(CODE_MANAGER_REJECT, "请填写用户名")
            return {
                "token": f"ops-{username}",
                "username": username,
            }
        try:
            data = auth_manager.ops_login(
                settings.manager_base, username, password
            )
        except AuthError as exc:
            return error_response(CODE_MANAGER_REJECT, str(exc))
        token = str(data.get("access_token") or data.get("token") or "").strip()
        return {"token": token, "username": username, **data}

    @router.get("/auth/me")
    def me(request: Request) -> object:
        ops = require_ops(request)
        if isinstance(ops, JSONResponse):
            return ops
        return {"username": ops.get("username") or ops.get("name") or "admin"}

    @router.get("/projects")
    def list_projects(request: Request) -> object:
        ops = require_ops(request)
        if isinstance(ops, JSONResponse):
            return ops
        items = store.list_projects()
        return {"items": store.enrich_projects_with_stats(items)}

    @router.post("/projects")
    def create_project(request: Request, body: dict[str, Any]) -> object:
        """运维创建评估项目；响应含明文推送 api_key。"""
        ops = require_ops(request)
        if isinstance(ops, JSONResponse):
            return ops
        username = str(ops.get("username") or ops.get("name") or "admin").strip()
        task_type = str(body.get("task_type") or "detect_cls").strip()
        if task_type not in TASK_TYPES:
            return error_response(CODE_BAD_PROJECT, "task_type 非法")
        labels = body.get("labels") or []
        if not isinstance(labels, list):
            return error_response(CODE_BAD_PROJECT, "labels 须为数组")
        name = str(body.get("name") or "").strip()
        if not name:
            return error_response(CODE_BAD_PROJECT, "请填写项目名称")
        try:
            proj = store.create_project(
                owner_phone=f"ops:{username}",
                name=name,
                task_type=task_type,
                labels=[str(x) for x in labels],
            )
        except ValueError as exc:
            return error_response(CODE_BAD_PROJECT, str(exc))
        return proj

    @router.get("/projects/{project_id}/push-credential")
    def get_push_credential(project_id: str, request: Request) -> object:
        """运维查看推送 api_key（明文仅此接口；列表仍脱敏）。"""
        ops = require_ops(request)
        if isinstance(ops, JSONResponse):
            return ops
        cred = store.get_push_credential(project_id)
        if not cred:
            return error_response(CODE_NOT_FOUND, "项目不存在或未签发 api_key", status=404)
        return cred

    @router.get("/projects/{project_id}")
    def get_project(project_id: str, request: Request) -> object:
        ops = require_ops(request)
        if isinstance(ops, JSONResponse):
            return ops
        proj = store.get_project(project_id)
        if not proj:
            return error_response(CODE_NOT_FOUND, "项目不存在", status=404)
        samples = store.list_samples(project_id)
        stats = store.project_sample_stats([project_id]).get(
            project_id,
            {
                "sample_count": 0,
                "pending_count": 0,
                "passed_count": 0,
                "failed_count": 0,
                "corrected_count": 0,
            },
        )
        return {
            **proj,
            **stats,
            "samples": samples[:100],
        }

    @router.patch("/projects/{project_id}")
    def patch_project(
        project_id: str, request: Request, body: dict[str, Any]
    ) -> object:
        ops = require_ops(request)
        if isinstance(ops, JSONResponse):
            return ops
        updated = store.update_project(
            project_id,
            name=body.get("name"),
            status=body.get("status"),
            labels=body.get("labels"),
        )
        if not updated:
            return error_response(CODE_NOT_FOUND, "项目不存在", status=404)
        return updated

    return router
