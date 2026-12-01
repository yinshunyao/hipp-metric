"""用户端 API：登录、项目、推送、审核。"""

from __future__ import annotations

import base64
import binascii
import json
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from fastapi import APIRouter, File, Form, Header, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse

from hipp_metric import auth_manager
from hipp_metric.auth_manager import AuthError
from hipp_metric.env import ServerSettings
from hipp_metric.errors import (
    CODE_BAD_IMAGE,
    CODE_BAD_METRICS,
    CODE_BAD_OBJECTS,
    CODE_BAD_PROJECT,
    CODE_BAD_REVIEW,
    CODE_FORBIDDEN,
    CODE_MANAGER_REJECT,
    CODE_NOT_FOUND,
    CODE_UNAUTHORIZED,
    error_response,
)
from hipp_metric.metrics import compute_project_metrics
from hipp_metric.session import issue_session, parse_session, session_ttl_from_manager
from hipp_metric.store import TASK_TYPES, MetricStore, normalize_pre_annos

_MAX_IMAGE_BYTES = 12 * 1024 * 1024


def bind(settings: ServerSettings, store: MetricStore) -> APIRouter:
    router = APIRouter(prefix="/api")

    def session_secret() -> bytes:
        return settings.session_secret

    def bearer(request: Request) -> str:
        auth = request.headers.get("Authorization") or ""
        if auth.lower().startswith("bearer "):
            return auth[7:].strip()
        return ""

    def require_user(request: Request) -> object:
        token = bearer(request)
        if not token:
            return error_response(CODE_UNAUTHORIZED, "请先登录", status=401)
        try:
            local = parse_session(session_secret(), token)
        except ValueError:
            return error_response(CODE_UNAUTHORIZED, "会话无效或已过期", status=401)
        phone = local["phone"]
        manager_token = request.headers.get("X-Manager-Token") or ""
        if settings.dev_auth and not settings.manager_base:
            return {"phone": phone, "manager_token": manager_token}
        try:
            # 本地会话已够用；manager token 可选校验
            if manager_token and settings.manager_base:
                if str(phone).startswith("ops:"):
                    auth_manager.ensure_ops_online(
                        settings.manager_base, manager_token
                    )
                else:
                    auth_manager.ensure_online(
                        settings.manager_base,
                        manager_token,
                        dev_auth=settings.dev_auth,
                    )
        except AuthError as exc:
            return error_response(CODE_UNAUTHORIZED, str(exc), status=401)
        return {"phone": phone, "manager_token": manager_token}

    def project_for_owner(
        project_id: str, phone: str
    ) -> object:
        proj = store.get_project(project_id)
        if not proj:
            return error_response(CODE_NOT_FOUND, "项目不存在", status=404)
        if proj["owner_phone"] != phone:
            return error_response(CODE_FORBIDDEN, "无权访问该项目", status=403)
        return proj

    @router.get("/health")
    def health() -> object:
        return {"ok": True, "product": "metric"}

    @router.post("/auth/sms/send")
    def sms_send(body: dict[str, Any]) -> object:
        phone = str(body.get("phone") or "").strip()
        if not phone:
            return error_response(CODE_MANAGER_REJECT, "请填写手机号")
        try:
            auth_manager.send_sms(
                settings.manager_base, phone, dev_auth=settings.dev_auth
            )
        except AuthError as exc:
            return error_response(CODE_MANAGER_REJECT, str(exc))
        return {"ok": True}

    @router.post("/auth/sms/login")
    def sms_login(body: dict[str, Any]) -> object:
        phone = str(body.get("phone") or "").strip()
        code = str(body.get("code") or "").strip()
        if not phone or not code:
            return error_response(CODE_MANAGER_REJECT, "请填写手机号与验证码")
        try:
            data = auth_manager.login_sms(
                settings.manager_base,
                phone,
                code,
                dev_auth=settings.dev_auth,
            )
        except AuthError as exc:
            return error_response(CODE_MANAGER_REJECT, str(exc))
        phone = str(data.get("phone") or phone).strip()
        manager_token = str(data.get("access_token") or "").strip()
        ttl = session_ttl_from_manager(data)
        token = issue_session(session_secret(), phone, ttl)
        return {
            "token": token,
            "manager_token": manager_token,
            "phone": phone,
            "nickname": auth_manager.nickname_of(data, phone),
        }

    @router.post("/auth/login")
    def password_login(body: dict[str, Any]) -> object:
        account = str(
            body.get("account") or body.get("username") or body.get("phone") or ""
        ).strip()
        password = str(body.get("password") or "")
        if not account:
            return error_response(CODE_MANAGER_REJECT, "请填写账号")
        if not password:
            return error_response(CODE_MANAGER_REJECT, "请填写密码")
        # 11 位数字 → 平台用户；否则按运营账号
        is_phone = len(account) == 11 and account.isdigit()
        if settings.dev_auth and not settings.manager_base:
            subject = account if is_phone else f"ops:{account}"
            token = issue_session(session_secret(), subject)
            return {
                "token": token,
                "manager_token": f"dev-{subject}",
                "phone": subject,
                "nickname": account if not is_phone else auth_manager.nickname_of({}, subject),
            }
        try:
            if is_phone:
                data = auth_manager.login_password(
                    settings.manager_base, account, password
                )
                subject = str(data.get("phone") or account).strip()
                nickname = auth_manager.nickname_of(data, subject)
            else:
                data = auth_manager.ops_login(
                    settings.manager_base, account, password
                )
                username = str(data.get("username") or account).strip()
                subject = f"ops:{username}"
                nickname = username
        except AuthError as exc:
            return error_response(CODE_MANAGER_REJECT, str(exc))
        manager_token = str(data.get("access_token") or "").strip()
        ttl = session_ttl_from_manager(data)
        token = issue_session(session_secret(), subject, ttl)
        return {
            "token": token,
            "manager_token": manager_token,
            "phone": subject,
            "nickname": nickname,
        }

    @router.post("/auth/sso")
    def sso(request: Request) -> object:
        manager_token = bearer(request)
        if not manager_token:
            return error_response(CODE_UNAUTHORIZED, "缺少 manager token", status=401)
        try:
            profile = auth_manager.ensure_online(
                settings.manager_base,
                manager_token,
                dev_auth=settings.dev_auth,
            )
        except AuthError as exc:
            return error_response(CODE_UNAUTHORIZED, str(exc), status=401)
        phone = str(profile.get("phone") or "").strip()
        if not phone and settings.dev_auth and manager_token.startswith("dev-"):
            phone = manager_token[4:]
        if not phone:
            return error_response(CODE_UNAUTHORIZED, "无法解析账户", status=401)
        token = issue_session(session_secret(), phone)
        return {
            "token": token,
            "manager_token": manager_token,
            "phone": phone,
            "nickname": auth_manager.nickname_of(profile, phone),
        }

    @router.get("/auth/me")
    def me(request: Request) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        phone = str(user["phone"] or "")
        if phone.startswith("ops:"):
            nickname = phone[4:] or phone
        else:
            nickname = auth_manager.nickname_of({}, phone)
        return {
            "phone": phone,
            "nickname": nickname,
            "product": "metric",
        }

    @router.post("/auth/logout")
    def logout(request: Request) -> dict:
        token = bearer(request)
        manager_token = request.headers.get("X-Manager-Token") or token
        auth_manager.logout(
            settings.manager_base, manager_token, dev_auth=settings.dev_auth
        )
        return {"ok": True}

    @router.get("/projects")
    def list_projects(request: Request) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        items = store.list_projects(user["phone"])
        return {"items": store.enrich_projects_with_stats(items)}

    @router.post("/projects")
    def create_project(request: Request, body: dict[str, Any]) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        task_type = str(body.get("task_type") or "detect_cls").strip()
        if task_type not in TASK_TYPES:
            return error_response(CODE_BAD_PROJECT, "task_type 非法")
        labels = body.get("labels") or []
        if not isinstance(labels, list):
            return error_response(CODE_BAD_PROJECT, "labels 须为数组")
        try:
            proj = store.create_project(
                owner_phone=user["phone"],
                name=str(body.get("name") or ""),
                task_type=task_type,
                labels=[str(x) for x in labels],
            )
        except ValueError as exc:
            return error_response(CODE_BAD_PROJECT, str(exc))
        return proj

    @router.get("/projects/{project_id}")
    def get_project(project_id: str, request: Request) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        proj = project_for_owner(project_id, user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        # 下拉用类目：项目 labels ∪ 数据中实际出现过的类（预测/审核/预标注）
        proj["labels_all"] = store.project_labels_merged(project_id)
        return proj

    @router.patch("/projects/{project_id}")
    def patch_project(
        project_id: str, request: Request, body: dict[str, Any]
    ) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        proj = project_for_owner(project_id, user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        updated = store.update_project(
            project_id,
            name=body.get("name"),
            labels=body.get("labels"),
            status=body.get("status"),
        )
        return updated or proj

    def _parse_objects(raw: Any) -> object:
        if raw is None:
            return []
        if not isinstance(raw, list):
            return error_response(CODE_BAD_OBJECTS, "objects 须为数组")
        out: list[dict[str, Any]] = []
        for item in raw:
            if not isinstance(item, dict):
                return error_response(CODE_BAD_OBJECTS, "object 项须为对象")
            out.append(item)
        return out

    def _parse_pre_annos(raw: Any) -> object:
        if raw is None:
            return []
        try:
            return normalize_pre_annos(raw)
        except ValueError as exc:
            return error_response(CODE_BAD_OBJECTS, str(exc))

    def _extract_push_api_key(request: Request) -> str:
        """推送 api_key：X-Api-Key / X-Ingest-Token / Bearer（非会话格式）。"""
        for header in ("X-Api-Key", "X-Ingest-Token"):
            raw = (request.headers.get(header) or "").strip()
            if raw:
                return raw
        auth = (request.headers.get("Authorization") or "").strip()
        if auth.lower().startswith("bearer "):
            token = auth[7:].strip()
            # 本地会话为 hex.sig；api_key 为 urlsafe 无点或仅一段
            if token and "." not in token:
                return token
        return ""

    def _resolve_project_for_ingest(project_id: str, request: Request) -> object:
        api_key = _extract_push_api_key(request)
        if api_key:
            proj = store.get_project_by_api_key(api_key)
            if not proj or proj["id"] != project_id:
                return error_response(CODE_FORBIDDEN, "api_key 无效", status=403)
            return proj
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        return project_for_owner(project_id, user["phone"])

    @router.post("/projects/{project_id}/api-key/rotate")
    def rotate_api_key(project_id: str, request: Request) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        proj = project_for_owner(project_id, user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        rotated = store.rotate_api_key(project_id)
        return rotated or proj

    @router.post("/projects/{project_id}/samples")
    async def push_sample(
        project_id: str,
        request: Request,
        file: UploadFile | None = File(default=None),
        payload: str = Form(default=""),
    ) -> object:
        proj = _resolve_project_for_ingest(project_id, request)
        if isinstance(proj, JSONResponse):
            return proj

        content_type = (request.headers.get("content-type") or "").lower()
        body: dict[str, Any] = {}
        file_bytes: bytes | None = None
        filename = ""

        if "multipart/form-data" in content_type:
            if payload:
                try:
                    body = json.loads(payload)
                except json.JSONDecodeError:
                    return error_response(CODE_BAD_OBJECTS, "payload JSON 无效")
                if not isinstance(body, dict):
                    return error_response(CODE_BAD_OBJECTS, "payload 须为对象")
            if file is not None:
                file_bytes = await file.read()
                filename = file.filename or "upload.jpg"
        else:
            try:
                body = await request.json()
            except Exception:
                return error_response(CODE_BAD_OBJECTS, "请求体须为 JSON")
            if not isinstance(body, dict):
                return error_response(CODE_BAD_OBJECTS, "请求体须为对象")

        objects = _parse_objects(body.get("objects"))
        if isinstance(objects, JSONResponse):
            return objects
        pre_annos = _parse_pre_annos(body.get("pre_annos"))
        if isinstance(pre_annos, JSONResponse):
            return pre_annos

        image_url = str(body.get("image_url") or "").strip()
        image_relpath = ""
        if file_bytes is not None:
            if len(file_bytes) > _MAX_IMAGE_BYTES:
                return error_response(CODE_BAD_IMAGE, "图片过大（上限 12MiB）")
            if not file_bytes:
                return error_response(CODE_BAD_IMAGE, "上传文件为空")
            image_relpath = store.save_image_bytes(file_bytes, filename)
        elif image_url:
            if not (
                image_url.startswith("http://") or image_url.startswith("https://")
            ):
                return error_response(CODE_BAD_IMAGE, "image_url 须为 http(s) 链接")
        else:
            b64 = str(body.get("image_base64") or "").strip()
            if b64.startswith("data:") and "," in b64:
                b64 = b64.split(",", 1)[1].strip()
            if b64:
                try:
                    raw_bytes = base64.b64decode(b64, validate=False)
                except (binascii.Error, ValueError):
                    return error_response(CODE_BAD_IMAGE, "image_base64 无效")
                if len(raw_bytes) > _MAX_IMAGE_BYTES:
                    return error_response(CODE_BAD_IMAGE, "图片过大（上限 12MiB）")
                if not raw_bytes:
                    return error_response(CODE_BAD_IMAGE, "image_base64 为空")
                fname = str(body.get("image_filename") or "upload.jpg")
                image_relpath = store.save_image_bytes(raw_bytes, fname)
            else:
                return error_response(
                    CODE_BAD_IMAGE, "请提供 image_url、image_base64 或上传图片"
                )

        sample = store.create_sample(
            project_id=project_id,
            external_id=str(body.get("external_id") or ""),
            image_url=image_url,
            image_relpath=image_relpath,
            objects=objects,
            pre_annos=pre_annos,
        )
        return sample

    @router.put("/projects/{project_id}/samples/by-external/{external_id}/pre-annos")
    async def put_pre_annos_by_external(
        project_id: str, external_id: str, request: Request
    ) -> object:
        proj = _resolve_project_for_ingest(project_id, request)
        if isinstance(proj, JSONResponse):
            return proj
        try:
            body = await request.json()
        except Exception:
            return error_response(CODE_BAD_OBJECTS, "请求体须为 JSON")
        if not isinstance(body, dict):
            return error_response(CODE_BAD_OBJECTS, "请求体须为对象")
        pre_annos = _parse_pre_annos(body.get("pre_annos"))
        if isinstance(pre_annos, JSONResponse):
            return pre_annos
        replace = body.get("replace", True)
        if not isinstance(replace, bool):
            replace = str(replace).strip().lower() not in ("0", "false", "no")
        eid = unquote(external_id or "").strip()
        if not eid:
            return error_response(CODE_BAD_OBJECTS, "external_id 不能为空")
        sample = store.get_sample_by_external(project_id, eid)
        if not sample:
            return error_response(CODE_NOT_FOUND, "样本不存在", status=404)
        saved = store.set_sample_pre_annos(
            sample["id"], pre_annos, replace=bool(replace)
        )
        return saved or sample

    @router.get("/projects/{project_id}/samples")
    def list_samples(
        project_id: str, request: Request, review_status: str = ""
    ) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        proj = project_for_owner(project_id, user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        return {
            "items": store.list_samples(project_id, review_status=review_status)
        }

    @router.post("/projects/{project_id}/samples/batch-confirm")
    def batch_confirm_samples(
        project_id: str, request: Request, body: dict[str, Any]
    ) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        proj = project_for_owner(project_id, user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        ids = body.get("sample_ids")
        if not isinstance(ids, list) or not ids:
            return error_response(CODE_BAD_REVIEW, "sample_ids 须为非空数组")
        ids = [str(x) for x in ids if str(x or "").strip()]
        if not ids:
            return error_response(CODE_BAD_REVIEW, "sample_ids 须为非空数组")
        if len(ids) > 500:
            return error_response(CODE_BAD_REVIEW, "单次最多确认 500 条")
        result = store.batch_confirm_samples(project_id, ids)
        return result

    @router.post("/projects/{project_id}/samples/batch-delete")
    def batch_delete_samples(
        project_id: str, request: Request, body: dict[str, Any]
    ) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        proj = project_for_owner(project_id, user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        ids = body.get("sample_ids")
        if not isinstance(ids, list) or not ids:
            return error_response(CODE_BAD_REVIEW, "sample_ids 须为非空数组")
        ids = [str(x) for x in ids if str(x or "").strip()]
        if not ids:
            return error_response(CODE_BAD_REVIEW, "sample_ids 须为非空数组")
        if len(ids) > 500:
            return error_response(CODE_BAD_REVIEW, "单次最多删除 500 条")
        result = store.delete_samples(project_id, ids)
        return result

    @router.get("/projects/{project_id}/metrics")
    def project_metrics(
        project_id: str,
        request: Request,
        min_det_conf: float = 0.0,
        iou_thr: float = 0.5,
        top_k: int = 5,
        include_pending: bool = False,
    ) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        proj = project_for_owner(project_id, user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        if not 0.0 <= min_det_conf <= 1.0:
            return error_response(CODE_BAD_METRICS, "min_det_conf 须在 0~1 之间")
        if not 0.0 < iou_thr <= 1.0:
            return error_response(CODE_BAD_METRICS, "iou_thr 须在 0~1 之间")
        if not 1 <= top_k <= 10:
            return error_response(CODE_BAD_METRICS, "top_k 须在 1~10 之间")
        samples = store.list_metric_samples(
            project_id, include_pending=include_pending
        )
        stats = store.project_sample_stats([project_id]).get(project_id) or {}
        return compute_project_metrics(
            proj,
            samples,
            min_det_conf=min_det_conf,
            iou_thr=iou_thr,
            top_k=top_k,
            sample_count=int(stats.get("sample_count") or 0),
            pending_sample_count=int(stats.get("pending_count") or 0),
            include_pending=include_pending,
        )

    @router.get("/samples/{sample_id}")
    def get_sample(sample_id: str, request: Request) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        sample = store.get_sample(sample_id)
        if not sample:
            return error_response(CODE_NOT_FOUND, "样本不存在", status=404)
        proj = project_for_owner(sample["project_id"], user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        return sample

    @router.put("/samples/{sample_id}/review")
    def save_review(
        sample_id: str, request: Request, body: dict[str, Any]
    ) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        sample = store.get_sample(sample_id)
        if not sample:
            return error_response(CODE_NOT_FOUND, "样本不存在", status=404)
        proj = project_for_owner(sample["project_id"], user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        objects = body.get("objects")
        if not isinstance(objects, list):
            return error_response(CODE_BAD_REVIEW, "objects 须为数组")
        # 合并保留原始 topk
        old_by_id = {o["id"]: o for o in sample["objects"]}
        merged: list[dict[str, Any]] = []
        for obj in objects:
            if not isinstance(obj, dict):
                return error_response(CODE_BAD_REVIEW, "object 项须为对象")
            oid = str(obj.get("id") or "")
            if oid and oid in old_by_id:
                obj = {
                    **obj,
                    "cls_topk_raw": old_by_id[oid].get("cls_topk_raw") or [],
                    "pred_name": old_by_id[oid].get("pred_name")
                    or obj.get("pred_name")
                    or "",
                    "det_conf": old_by_id[oid].get("det_conf"),
                    "cls_conf": old_by_id[oid].get("cls_conf"),
                }
            merged.append(obj)
        status = str(body.get("review_status") or "corrected")
        try:
            saved = store.save_review(
                sample_id, objects=merged, review_status=status
            )
        except ValueError as exc:
            return error_response(CODE_BAD_REVIEW, str(exc))
        return saved or sample

    @router.post("/samples/{sample_id}/reset")
    def reset_sample(sample_id: str, request: Request) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        sample = store.get_sample(sample_id)
        if not sample:
            return error_response(CODE_NOT_FOUND, "样本不存在", status=404)
        proj = project_for_owner(sample["project_id"], user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        saved, from_snapshot, missing = store.reset_review(sample_id)
        if not saved:
            return error_response(CODE_NOT_FOUND, "样本不存在", status=404)
        return {
            **saved,
            "reset_from_snapshot": from_snapshot,
            "snapshot_missing": missing,
        }

    @router.post("/samples/{sample_id}/quick-confirm")
    def quick_confirm(
        sample_id: str, request: Request, body: dict[str, Any]
    ) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        sample = store.get_sample(sample_id)
        if not sample:
            return error_response(CODE_NOT_FOUND, "样本不存在", status=404)
        proj = project_for_owner(sample["project_id"], user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        items = body.get("items")
        if not isinstance(items, list):
            return error_response(CODE_BAD_REVIEW, "items 须为数组")
        saved = store.quick_confirm(sample_id, items)
        return saved or sample

    # ---------- 分享（只读、免登录） ----------

    def public_project(proj: dict[str, Any]) -> dict[str, Any]:
        """对外只暴露展示所需字段，不含 owner、api_key、ingest_token。"""
        return {
            "name": proj.get("name") or "",
            "task_type": proj.get("task_type") or "",
            "labels": proj.get("labels") or [],
            "created_at": proj.get("created_at") or "",
        }

    @router.post("/projects/{project_id}/share")
    def enable_share(project_id: str, request: Request) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        proj = project_for_owner(project_id, user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        token = store.ensure_share_token(project_id)
        if not token:
            return error_response(CODE_NOT_FOUND, "项目不存在", status=404)
        return {"share_token": token, "share_path": f"/s/{token}"}

    @router.delete("/projects/{project_id}/share")
    def disable_share(project_id: str, request: Request) -> object:
        user = require_user(request)
        if isinstance(user, JSONResponse):
            return user
        proj = project_for_owner(project_id, user["phone"])
        if isinstance(proj, JSONResponse):
            return proj
        store.revoke_share_token(project_id)
        return {"ok": True}

    @router.get("/share/{token}")
    def shared_project(token: str) -> object:
        proj = store.get_project_by_share(token)
        if not proj:
            return error_response(CODE_NOT_FOUND, "分享链接无效或已关闭", status=404)
        pid = str(proj["id"])
        stats = store.project_sample_stats([pid]).get(pid) or {}
        return {
            "project": public_project(proj),
            "stats": stats,
            "samples": store.list_samples(pid),
        }

    @router.get("/share/{token}/samples/{sample_id}")
    def shared_sample(token: str, sample_id: str) -> object:
        proj = store.get_project_by_share(token)
        if not proj:
            return error_response(CODE_NOT_FOUND, "分享链接无效或已关闭", status=404)
        sample = store.get_sample(sample_id)
        if not sample or str(sample.get("project_id") or "") != str(proj["id"]):
            return error_response(CODE_NOT_FOUND, "样本不存在", status=404)
        return sample

    @router.get("/share/{token}/metrics")
    def shared_metrics(
        token: str,
        min_det_conf: float = 0.0,
        iou_thr: float = 0.5,
        top_k: int = 5,
        include_pending: bool = False,
    ) -> object:
        proj = store.get_project_by_share(token)
        if not proj:
            return error_response(CODE_NOT_FOUND, "分享链接无效或已关闭", status=404)
        if not 0.0 <= min_det_conf <= 1.0:
            return error_response(CODE_BAD_METRICS, "min_det_conf 须在 0~1 之间")
        if not 0.0 < iou_thr <= 1.0:
            return error_response(CODE_BAD_METRICS, "iou_thr 须在 0~1 之间")
        if not 1 <= top_k <= 10:
            return error_response(CODE_BAD_METRICS, "top_k 须在 1~10 之间")
        pid = str(proj["id"])
        samples = store.list_metric_samples(pid, include_pending=include_pending)
        stats = store.project_sample_stats([pid]).get(pid) or {}
        return compute_project_metrics(
            proj,
            samples,
            min_det_conf=min_det_conf,
            iou_thr=iou_thr,
            top_k=top_k,
            sample_count=int(stats.get("sample_count") or 0),
            pending_sample_count=int(stats.get("pending_count") or 0),
            include_pending=include_pending,
        )

    @router.get("/media/{relpath:path}")
    def media(relpath: str) -> object:
        # 防目录穿越
        rel = Path(relpath)
        if ".." in rel.parts:
            return error_response(CODE_NOT_FOUND, "文件不存在", status=404)
        path = store.image_abs(str(rel))
        if not path.is_file():
            return error_response(CODE_NOT_FOUND, "文件不存在", status=404)
        return FileResponse(path)

    return router
