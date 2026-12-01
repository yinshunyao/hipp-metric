"""SQLite 存储：评估项目、样本、预测/审核对象。"""

from __future__ import annotations

import json
import sqlite3
import secrets
import time
import uuid
from pathlib import Path
from typing import Any

TASK_TYPES = frozenset({"detect", "classify", "detect_cls"})
REVIEW_STATUSES = frozenset({"pending", "passed", "failed", "corrected"})
VERDICTS = frozenset({"pending", "pass", "fail", "corrected"})
MAX_TOPK = 10
# 审核框来源：模型检出 / 复制预标注 / 复制已有框 / 手绘新建；'' = 未记录（存量人工框）
SOURCES = frozenset({"model", "pre_anno", "box_copy", "manual"})


def normalize_source(raw: Any) -> str:
    src = str(raw or "").strip()
    return src if src in SOURCES else ""


def _now() -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S")


def normalize_topk(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    for item in raw[:MAX_TOPK]:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or item.get("class_name") or "").strip()
        if not name:
            continue
        conf = item.get("conf", item.get("conf_orig", 0))
        try:
            conf_f = float(conf)
        except (TypeError, ValueError):
            conf_f = 0.0
        out.append({"name": name, "conf": conf_f})
    return out


def snapshot_objects(objects: list[Any]) -> list[dict[str, Any]]:
    """推送时的推理结果快照：[{name, bbox, det_conf, cls_conf, cls_topk_raw}]，供重置复原。"""
    out: list[dict[str, Any]] = []
    for obj in objects:
        if not isinstance(obj, dict):
            continue
        bbox = obj.get("bbox")
        if not (isinstance(bbox, (list, tuple)) and len(bbox) >= 4):
            bbox = [obj.get("x1"), obj.get("y1"), obj.get("x2"), obj.get("y2")]
        out.append(
            {
                "name": str(obj.get("name") or obj.get("pred_name") or "").strip(),
                "bbox": list(bbox),
                "det_conf": obj.get("det_conf"),
                "cls_conf": obj.get("cls_conf"),
                "cls_topk_raw": normalize_topk(
                    obj.get("cls_topk_raw") or obj.get("topk") or []
                ),
            }
        )
    return out


def normalize_pre_annos(raw: Any) -> list[dict[str, Any]]:
    """预标注只读层：[{name, bbox:[x1,y1,x2,y2]}, ...]。非法项丢弃。"""
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError("pre_annos 须为数组")
    out: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("pre_anno 项须为对象")
        name = str(item.get("name") or item.get("pred_name") or "").strip()
        bbox = item.get("bbox")
        x1 = y1 = x2 = y2 = None
        if isinstance(bbox, (list, tuple)) and len(bbox) >= 4:
            try:
                x1, y1, x2, y2 = (
                    float(bbox[0]),
                    float(bbox[1]),
                    float(bbox[2]),
                    float(bbox[3]),
                )
            except (TypeError, ValueError):
                x1 = y1 = x2 = y2 = None
        if x1 is None:
            try:
                if item.get("x1") is not None:
                    x1 = float(item["x1"])
                    y1 = float(item["y1"])
                    x2 = float(item["x2"])
                    y2 = float(item["y2"])
            except (TypeError, ValueError, KeyError):
                x1 = y1 = x2 = y2 = None
        if x1 is None or y1 is None or x2 is None or y2 is None:
            continue
        out.append({"name": name, "bbox": [x1, y1, x2, y2]})
    return out


class MetricStore:
    def __init__(self, root: Path) -> None:
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self.images = self.root / "images"
        self.images.mkdir(parents=True, exist_ok=True)
        self.db_path = self.root / "metric.sqlite3"
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path))
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS eval_project (
                  id TEXT PRIMARY KEY,
                  owner_phone TEXT NOT NULL,
                  name TEXT NOT NULL,
                  task_type TEXT NOT NULL,
                  labels_json TEXT NOT NULL DEFAULT '[]',
                  ingest_token TEXT NOT NULL,
                  status TEXT NOT NULL DEFAULT 'active',
                  created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sample (
                  id TEXT PRIMARY KEY,
                  project_id TEXT NOT NULL,
                  external_id TEXT,
                  image_url TEXT,
                  image_relpath TEXT,
                  review_status TEXT NOT NULL DEFAULT 'pending',
                  created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sample_object (
                  id TEXT PRIMARY KEY,
                  sample_id TEXT NOT NULL,
                  x1 REAL, y1 REAL, x2 REAL, y2 REAL,
                  pred_name TEXT NOT NULL DEFAULT '',
                  det_conf REAL,
                  cls_conf REAL,
                  cls_topk_raw_json TEXT NOT NULL DEFAULT '[]',
                  review_name TEXT,
                  review_x1 REAL, review_y1 REAL, review_x2 REAL, review_y2 REAL,
                  verdict TEXT NOT NULL DEFAULT 'pending',
                  sort_index INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_sample_project ON sample(project_id);
                CREATE INDEX IF NOT EXISTS idx_obj_sample ON sample_object(sample_id);
                CREATE INDEX IF NOT EXISTS idx_project_token ON eval_project(ingest_token);
                """
            )
            cols = {
                r[1]
                for r in conn.execute("PRAGMA table_info(sample)").fetchall()
            }
            if "orig_object_count" not in cols:
                conn.execute(
                    "ALTER TABLE sample ADD COLUMN orig_object_count INTEGER NOT NULL DEFAULT 0"
                )
                # 存量：用当前对象数回填原始目标数
                conn.execute(
                    """
                    UPDATE sample SET orig_object_count = (
                      SELECT COUNT(*) FROM sample_object
                      WHERE sample_object.sample_id = sample.id
                    )
                    """
                )
            if "pre_annos_json" not in cols:
                conn.execute(
                    "ALTER TABLE sample ADD COLUMN pre_annos_json TEXT NOT NULL DEFAULT '[]'"
                )
            if "base_objects_json" not in cols:
                conn.execute(
                    "ALTER TABLE sample ADD COLUMN base_objects_json TEXT NOT NULL DEFAULT ''"
                )
                # 存量：未审样本的当前对象即推送时的推理结果，直接存为快照
                conn.execute(
                    """
                    UPDATE sample SET base_objects_json = COALESCE((
                      SELECT json_group_array(json_object(
                        'name', pred_name,
                        'bbox', json_array(x1, y1, x2, y2),
                        'det_conf', det_conf,
                        'cls_conf', cls_conf,
                        'cls_topk_raw', json(cls_topk_raw_json)
                      ))
                      FROM sample_object
                      WHERE sample_object.sample_id = sample.id
                    ), '[]')
                    WHERE base_objects_json = '' AND review_status = 'pending'
                      AND orig_object_count = (
                        SELECT COUNT(*) FROM sample_object
                        WHERE sample_object.sample_id = sample.id
                      )
                    """
                )
            if "deleted_objects_json" not in cols:
                # 人工删掉的框留痕（供审核页展示「删除」状态与恢复）
                conn.execute(
                    "ALTER TABLE sample ADD COLUMN deleted_objects_json TEXT NOT NULL DEFAULT '[]'"
                )
            conn.execute(
                """
                CREATE INDEX IF NOT EXISTS idx_sample_project_external
                ON sample(project_id, external_id)
                """
            )
            obj_cols = {
                r[1]
                for r in conn.execute("PRAGMA table_info(sample_object)").fetchall()
            }
            if "source" not in obj_cols:
                conn.execute(
                    "ALTER TABLE sample_object ADD COLUMN source TEXT NOT NULL DEFAULT ''"
                )
                # 存量：pred_name 非空即模型检出；人工框无法区分来源，留空
                conn.execute(
                    """
                    UPDATE sample_object SET source = 'model'
                    WHERE TRIM(COALESCE(pred_name, '')) <> ''
                    """
                )
            proj_cols = {
                r[1]
                for r in conn.execute("PRAGMA table_info(eval_project)").fetchall()
            }
            if "share_token" not in proj_cols:
                # 分享链接 token：空=未开启分享
                conn.execute(
                    "ALTER TABLE eval_project ADD COLUMN share_token TEXT NOT NULL DEFAULT ''"
                )

    def create_project(
        self,
        *,
        owner_phone: str,
        name: str,
        task_type: str,
        labels: list[str] | None = None,
    ) -> dict[str, Any]:
        if task_type not in TASK_TYPES:
            raise ValueError("task_type 须为 detect / classify / detect_cls")
        pid = str(uuid.uuid4())
        token = secrets.token_urlsafe(24)
        labels = [str(x).strip() for x in (labels or []) if str(x).strip()]
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO eval_project
                (id, owner_phone, name, task_type, labels_json, ingest_token, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
                """,
                (
                    pid,
                    owner_phone,
                    name.strip() or "未命名项目",
                    task_type,
                    json.dumps(labels, ensure_ascii=False),
                    token,
                    _now(),
                ),
            )
        out = self.get_project(pid) or {}
        # 仅创建时下发明文 api_key
        out["api_key"] = token
        out["api_key_plaintext"] = token
        out["ingest_token"] = token
        return out

    def list_projects(self, owner_phone: str | None = None) -> list[dict[str, Any]]:
        with self._connect() as conn:
            if owner_phone:
                rows = conn.execute(
                    "SELECT * FROM eval_project WHERE owner_phone = ? ORDER BY created_at DESC",
                    (owner_phone,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM eval_project ORDER BY created_at DESC"
                ).fetchall()
        return [self._project_row(r) for r in rows]

    def project_sample_stats(
        self, project_ids: list[str]
    ) -> dict[str, dict[str, int]]:
        """按 project_id 聚合样本数与各 review_status 计数。"""
        empty = {
            "sample_count": 0,
            "pending_count": 0,
            "passed_count": 0,
            "failed_count": 0,
            "corrected_count": 0,
            "pre_anno_sample_count": 0,
            "pre_anno_count": 0,
        }
        if not project_ids:
            return {}
        out: dict[str, dict[str, int]] = {pid: dict(empty) for pid in project_ids}
        placeholders = ",".join("?" for _ in project_ids)
        with self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT project_id, review_status, COUNT(*) AS cnt
                FROM sample
                WHERE project_id IN ({placeholders})
                GROUP BY project_id, review_status
                """,
                tuple(project_ids),
            ).fetchall()
            pre_rows = conn.execute(
                f"""
                SELECT project_id, pre_annos_json
                FROM sample
                WHERE project_id IN ({placeholders})
                  AND pre_annos_json IS NOT NULL
                  AND pre_annos_json != '[]'
                """,
                tuple(project_ids),
            ).fetchall()
        for row in rows:
            pid = str(row["project_id"])
            if pid not in out:
                continue
            status = str(row["review_status"] or "")
            cnt = int(row["cnt"] or 0)
            out[pid]["sample_count"] += cnt
            key = f"{status}_count"
            if key in out[pid]:
                out[pid][key] += cnt
        for row in pre_rows:
            pid = str(row["project_id"])
            if pid not in out:
                continue
            try:
                raw = json.loads(row["pre_annos_json"] or "[]")
            except json.JSONDecodeError:
                continue
            if not isinstance(raw, list) or not raw:
                continue
            out[pid]["pre_anno_sample_count"] += 1
            out[pid]["pre_anno_count"] += len(raw)
        return out

    def project_labels_merged(self, project_id: str) -> list[str]:
        """审核下拉用类目：项目 labels 优先，再并入数据里实际出现过的类（预测/审核/预标注）。

        项目 labels 常为空或滞后于模型类目，这里自动对齐，避免下拉缺类。
        """
        proj = self.get_project(project_id)
        if not proj:
            return []
        names: list[str] = []
        for raw in proj.get("labels") or []:
            name = str(raw or "").strip()
            if name and name not in names:
                names.append(name)
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT name, SUM(n) AS cnt FROM (
                  SELECT TRIM(o.pred_name) AS name, COUNT(*) AS n
                  FROM sample_object o JOIN sample s ON s.id = o.sample_id
                  WHERE s.project_id = ? AND TRIM(o.pred_name) <> ''
                  GROUP BY TRIM(o.pred_name)
                  UNION ALL
                  SELECT TRIM(o.review_name) AS name, COUNT(*) AS n
                  FROM sample_object o JOIN sample s ON s.id = o.sample_id
                  WHERE s.project_id = ? AND TRIM(o.review_name) <> ''
                  GROUP BY TRIM(o.review_name)
                ) GROUP BY name ORDER BY cnt DESC, name
                """,
                (project_id, project_id),
            ).fetchall()
            pre_rows = conn.execute(
                """
                SELECT pre_annos_json FROM sample
                WHERE project_id = ? AND pre_annos_json NOT IN ('', '[]')
                """,
                (project_id,),
            ).fetchall()
        for row in rows:
            name = str(row["name"] or "").strip()
            if name and name not in names:
                names.append(name)
        for row in pre_rows:
            try:
                pre = json.loads(row["pre_annos_json"] or "[]")
            except json.JSONDecodeError:
                continue
            if not isinstance(pre, list):
                continue
            for item in pre:
                name = str((item or {}).get("name") or "").strip() if isinstance(item, dict) else ""
                if name and name not in names:
                    names.append(name)
        return names

    def enrich_projects_with_stats(
        self, projects: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        ids = [str(p["id"]) for p in projects]
        stats = self.project_sample_stats(ids)
        return [{**p, **stats.get(str(p["id"]), {
            "sample_count": 0,
            "pending_count": 0,
            "passed_count": 0,
            "failed_count": 0,
            "corrected_count": 0,
            "pre_anno_sample_count": 0,
            "pre_anno_count": 0,
        })} for p in projects]

    def get_project(
        self, project_id: str, *, reveal_api_key: bool = False
    ) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM eval_project WHERE id = ?", (project_id,)
            ).fetchone()
        return (
            self._project_row(row, reveal_api_key=reveal_api_key) if row else None
        )

    def get_push_credential(self, project_id: str) -> dict[str, Any] | None:
        """运维专用：返回含明文 api_key 的精简凭证（不下发到用户端）。"""
        proj = self.get_project(project_id, reveal_api_key=True)
        if not proj:
            return None
        key = str(proj.get("api_key") or "").strip()
        if not key:
            return None
        return {
            "id": proj["id"],
            "name": proj["name"],
            "task_type": proj["task_type"],
            "api_key": key,
        }

    def get_project_by_token(self, token: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM eval_project WHERE ingest_token = ?",
                (token.strip(),),
            ).fetchone()
        return self._project_row(row) if row else None

    def get_project_by_api_key(self, api_key: str) -> dict[str, Any] | None:
        """推送鉴权：api_key 存于 ingest_token 列。"""
        return self.get_project_by_token(api_key)

    def ensure_share_token(self, project_id: str) -> str | None:
        """开启分享：已有 token 则复用，否则生成新的；返回 token。"""
        proj = self.get_project(project_id)
        if not proj:
            return None
        token = str(proj.get("share_token") or "").strip()
        if token:
            return token
        token = secrets.token_urlsafe(12)
        with self._connect() as conn:
            conn.execute(
                "UPDATE eval_project SET share_token = ? WHERE id = ?",
                (token, project_id),
            )
        return token

    def revoke_share_token(self, project_id: str) -> bool:
        """关闭分享：清空 token，旧链接立即失效。"""
        with self._connect() as conn:
            cur = conn.execute(
                "UPDATE eval_project SET share_token = '' WHERE id = ?",
                (project_id,),
            )
        return cur.rowcount > 0

    def get_project_by_share(self, token: str) -> dict[str, Any] | None:
        tok = (token or "").strip()
        if not tok:
            return None
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT * FROM eval_project
                WHERE share_token = ? AND share_token != ''
                """,
                (tok,),
            ).fetchone()
        return self._project_row(row) if row else None

    def rotate_api_key(self, project_id: str) -> dict[str, Any] | None:
        """轮换推送 api_key；返回含明文 api_key 的项目（仅此一次）。"""
        proj = self.get_project(project_id)
        if not proj:
            return None
        token = secrets.token_urlsafe(32)
        with self._connect() as conn:
            conn.execute(
                "UPDATE eval_project SET ingest_token = ? WHERE id = ?",
                (token, project_id),
            )
        out = self.get_project(project_id) or {}
        out["api_key"] = token
        out["api_key_plaintext"] = token
        return out

    def update_project(
        self,
        project_id: str,
        *,
        name: str | None = None,
        labels: list[str] | None = None,
        status: str | None = None,
    ) -> dict[str, Any] | None:
        proj = self.get_project(project_id)
        if not proj:
            return None
        with self._connect() as conn:
            if name is not None:
                conn.execute(
                    "UPDATE eval_project SET name = ? WHERE id = ?",
                    (name.strip() or proj["name"], project_id),
                )
            if labels is not None:
                cleaned = [str(x).strip() for x in labels if str(x).strip()]
                conn.execute(
                    "UPDATE eval_project SET labels_json = ? WHERE id = ?",
                    (json.dumps(cleaned, ensure_ascii=False), project_id),
                )
            if status is not None:
                conn.execute(
                    "UPDATE eval_project SET status = ? WHERE id = ?",
                    (status, project_id),
                )
        return self.get_project(project_id)

    def save_image_bytes(self, data: bytes, filename: str = "") -> str:
        ext = Path(filename or "upload.jpg").suffix.lower() or ".jpg"
        if ext not in {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif"}:
            ext = ".jpg"
        rel = f"{uuid.uuid4().hex}{ext}"
        path = self.images / rel
        path.write_bytes(data)
        return rel

    def image_abs(self, relpath: str) -> Path:
        return self.images / relpath

    def create_sample(
        self,
        *,
        project_id: str,
        external_id: str = "",
        image_url: str = "",
        image_relpath: str = "",
        objects: list[dict[str, Any]] | None = None,
        pre_annos: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        sid = str(uuid.uuid4())
        objs = list(objects or [])
        pre = normalize_pre_annos(pre_annos if pre_annos is not None else [])
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO sample
                (id, project_id, external_id, image_url, image_relpath, review_status,
                 created_at, orig_object_count, pre_annos_json, base_objects_json)
                VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)
                """,
                (
                    sid,
                    project_id,
                    external_id or None,
                    image_url or None,
                    image_relpath or None,
                    _now(),
                    len(objs),
                    json.dumps(pre, ensure_ascii=False),
                    json.dumps(snapshot_objects(objs), ensure_ascii=False),
                ),
            )
            for i, obj in enumerate(objs):
                self._insert_object(conn, sid, obj, sort_index=i, default_source="model")
        return self.get_sample(sid) or {}

    def get_sample_by_external(
        self, project_id: str, external_id: str
    ) -> dict[str, Any] | None:
        eid = (external_id or "").strip()
        if not eid:
            return None
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT id FROM sample
                WHERE project_id = ? AND external_id = ?
                ORDER BY created_at DESC
                LIMIT 1
                """,
                (project_id, eid),
            ).fetchone()
        if not row:
            return None
        return self.get_sample(str(row["id"]))

    def set_sample_pre_annos(
        self,
        sample_id: str,
        pre_annos: list[dict[str, Any]],
        *,
        replace: bool = True,
    ) -> dict[str, Any] | None:
        sample = self.get_sample(sample_id)
        if not sample:
            return None
        incoming = normalize_pre_annos(pre_annos)
        if replace:
            merged = incoming
        else:
            merged = list(sample.get("pre_annos") or []) + incoming
        with self._connect() as conn:
            conn.execute(
                "UPDATE sample SET pre_annos_json = ? WHERE id = ?",
                (json.dumps(merged, ensure_ascii=False), sample_id),
            )
        return self.get_sample(sample_id)

    def _insert_object(
        self,
        conn: sqlite3.Connection,
        sample_id: str,
        obj: dict[str, Any],
        *,
        sort_index: int,
        default_source: str = "",
    ) -> None:
        oid = str(uuid.uuid4())
        bbox = obj.get("bbox")
        x1 = y1 = x2 = y2 = None
        if isinstance(bbox, (list, tuple)) and len(bbox) >= 4:
            try:
                x1, y1, x2, y2 = (float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3]))
            except (TypeError, ValueError):
                x1 = y1 = x2 = y2 = None
        for key, dest in (("x1", "x1"), ("y1", "y1"), ("x2", "x2"), ("y2", "y2")):
            if obj.get(key) is not None and locals()[dest] is None:
                try:
                    if dest == "x1":
                        x1 = float(obj["x1"])
                    elif dest == "y1":
                        y1 = float(obj["y1"])
                    elif dest == "x2":
                        x2 = float(obj["x2"])
                    else:
                        y2 = float(obj["y2"])
                except (TypeError, ValueError):
                    pass
        name = str(obj.get("name") or obj.get("pred_name") or "").strip()
        src = normalize_source(obj.get("source") or default_source)
        topk = normalize_topk(obj.get("cls_topk_raw") or obj.get("topk") or [])
        det = obj.get("det_conf")
        cls_c = obj.get("cls_conf")
        try:
            det_f = float(det) if det is not None else None
        except (TypeError, ValueError):
            det_f = None
        try:
            cls_f = float(cls_c) if cls_c is not None else None
        except (TypeError, ValueError):
            cls_f = None
        conn.execute(
            """
            INSERT INTO sample_object
            (id, sample_id, x1, y1, x2, y2, pred_name, det_conf, cls_conf,
             cls_topk_raw_json, review_name, review_x1, review_y1, review_x2, review_y2,
             verdict, sort_index, source)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
            """,
            (
                oid,
                sample_id,
                x1,
                y1,
                x2,
                y2,
                name,
                det_f,
                cls_f,
                json.dumps(topk, ensure_ascii=False),
                name,
                x1,
                y1,
                x2,
                y2,
                sort_index,
                src,
            ),
        )

    def list_samples(
        self, project_id: str, *, review_status: str = ""
    ) -> list[dict[str, Any]]:
        with self._connect() as conn:
            if review_status:
                rows = conn.execute(
                    """
                    SELECT * FROM sample
                    WHERE project_id = ? AND review_status = ?
                    ORDER BY created_at DESC
                    """,
                    (project_id, review_status),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM sample WHERE project_id = ?
                    ORDER BY created_at DESC
                    """,
                    (project_id,),
                ).fetchall()
            ids = [str(r["id"]) for r in rows]
            confirmed: dict[str, int] = {i: 0 for i in ids}
            sample_labels: dict[str, list[str]] = {}
            if ids:
                placeholders = ",".join("?" for _ in ids)
                for r in conn.execute(
                    f"""
                    SELECT sample_id,
                           SUM(CASE WHEN verdict IN ('pass','fail','corrected')
                                    THEN 1 ELSE 0 END) AS confirmed_n
                    FROM sample_object
                    WHERE sample_id IN ({placeholders})
                    GROUP BY sample_id
                    """,
                    ids,
                ).fetchall():
                    confirmed[str(r["sample_id"])] = int(r["confirmed_n"] or 0)
                # 该样本当前类名集合：改过类取审核类，否则取预测类；供列表筛选「缺陷类型」
                for r in conn.execute(
                    f"""
                    SELECT DISTINCT sample_id,
                           COALESCE(NULLIF(TRIM(review_name), ''), pred_name, '') AS name
                    FROM sample_object
                    WHERE sample_id IN ({placeholders})
                    """,
                    ids,
                ).fetchall():
                    name = str(r["name"] or "").strip()
                    if not name:
                        continue
                    bucket = sample_labels.setdefault(str(r["sample_id"]), [])
                    if name not in bucket:
                        bucket.append(name)
        out: list[dict[str, Any]] = []
        for r in rows:
            brief = self._sample_brief(r)
            sid = str(r["id"])
            brief["confirmed_object_count"] = confirmed.get(sid, 0)
            brief["labels"] = sorted(sample_labels.get(sid, []))
            out.append(brief)
        return out

    def list_metric_samples(
        self, project_id: str, *, include_pending: bool = False
    ) -> list[dict[str, Any]]:
        """指标取数：样本 + 其对象（含预测与审核字段），供 metrics 纯函数计算。"""
        with self._connect() as conn:
            sql = "SELECT * FROM sample WHERE project_id = ?"
            if not include_pending:
                sql += " AND review_status != 'pending'"
            rows = conn.execute(sql, (project_id,)).fetchall()
            ids = [str(r["id"]) for r in rows]
            objects: dict[str, list[dict[str, Any]]] = {i: [] for i in ids}
            if ids:
                placeholders = ",".join("?" for _ in ids)
                for obj in conn.execute(
                    f"""
                    SELECT * FROM sample_object
                    WHERE sample_id IN ({placeholders})
                    ORDER BY sort_index ASC, id ASC
                    """,
                    ids,
                ).fetchall():
                    objects.setdefault(str(obj["sample_id"]), []).append(
                        self._object_row(obj)
                    )
        out: list[dict[str, Any]] = []
        for row in rows:
            orig = 0
            if row["orig_object_count"] is not None:
                try:
                    orig = int(row["orig_object_count"])
                except (TypeError, ValueError):
                    orig = 0
            sid = str(row["id"])
            out.append(
                {
                    "id": sid,
                    "review_status": row["review_status"],
                    "orig_object_count": orig,
                    "objects": objects.get(sid, []),
                }
            )
        return out

    def get_sample(self, sample_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM sample WHERE id = ?", (sample_id,)
            ).fetchone()
            if not row:
                return None
            objs = conn.execute(
                """
                SELECT * FROM sample_object
                WHERE sample_id = ? ORDER BY sort_index ASC, id ASC
                """,
                (sample_id,),
            ).fetchall()
        data = self._sample_brief(row)
        data["objects"] = [self._object_row(o) for o in objs]
        data["pre_annos"] = self._pre_annos_from_row(row)
        data["deleted_objects"] = self._deleted_objects_from_row(row)
        return data

    def _auto_confirm_untouched(self, conn: sqlite3.Connection, sample_id: str) -> None:
        """整图已确定后，未改类、未挪框且未判过的模型框直接记为通过。"""
        conn.execute(
            """
            UPDATE sample_object
            SET verdict = 'pass'
            WHERE sample_id = ?
              AND verdict = 'pending'
              AND TRIM(COALESCE(pred_name, '')) <> ''
              AND TRIM(COALESCE(review_name, '')) = TRIM(pred_name)
              AND ABS(COALESCE(review_x1, x1) - COALESCE(x1, 0)) <= 0.5
              AND ABS(COALESCE(review_y1, y1) - COALESCE(y1, 0)) <= 0.5
              AND ABS(COALESCE(review_x2, x2) - COALESCE(x2, 0)) <= 0.5
              AND ABS(COALESCE(review_y2, y2) - COALESCE(y2, 0)) <= 0.5
            """,
            (sample_id,),
        )

    def save_review(
        self,
        sample_id: str,
        *,
        objects: list[dict[str, Any]],
        review_status: str,
    ) -> dict[str, Any] | None:
        if review_status not in REVIEW_STATUSES:
            raise ValueError("review_status 非法")
        sample = self.get_sample(sample_id)
        if not sample:
            return None
        with self._connect() as conn:
            conn.execute(
                "DELETE FROM sample_object WHERE sample_id = ?", (sample_id,)
            )
            # 删框留痕：仅模型预测框（pred_name 非空）留「删除」卡；
            # 人工新增框（手绘/复制框等）删除即消失，同时清理历史误留的人工框痕迹
            incoming_ids = {
                str(o.get("id") or "") for o in objects if isinstance(o, dict)
            }
            deleted = [
                d
                for d in (sample.get("deleted_objects") or [])
                if str(d.get("id") or "") not in incoming_ids
                and str(d.get("pred_name") or "").strip()
            ]
            known_ids = {str(d.get("id") or "") for d in deleted}
            now = _now()
            for old in sample.get("objects") or []:
                oid = str(old.get("id") or "")
                if oid and (oid in incoming_ids or oid in known_ids):
                    continue
                if not str(old.get("pred_name") or "").strip():
                    continue
                bbox = [old.get("x1"), old.get("y1"), old.get("x2"), old.get("y2")]
                review_bbox = [
                    old.get("review_x1", old.get("x1")),
                    old.get("review_y1", old.get("y1")),
                    old.get("review_x2", old.get("x2")),
                    old.get("review_y2", old.get("y2")),
                ]
                deleted.append(
                    {
                        "id": oid or str(uuid.uuid4()),
                        "name": str(
                            old.get("review_name") or old.get("pred_name") or ""
                        ).strip(),
                        "pred_name": str(old.get("pred_name") or "").strip(),
                        "review_name": str(old.get("review_name") or "").strip(),
                        "bbox": bbox,
                        "review_bbox": review_bbox,
                        "source": str(old.get("source") or "").strip(),
                        # 恢复删除框时带回置信度/topk/原判定，否则恢复后来源与分数丢失
                        "det_conf": old.get("det_conf"),
                        "cls_conf": old.get("cls_conf"),
                        "cls_topk_raw": old.get("cls_topk_raw") or [],
                        "verdict": str(old.get("verdict") or ""),
                        "deleted_at": now,
                    }
                )
                if oid:
                    known_ids.add(oid)
            for i, obj in enumerate(objects):
                oid = str(obj.get("id") or uuid.uuid4())
                pred_name = str(obj.get("pred_name") or obj.get("name") or "").strip()
                review_name = str(
                    obj.get("review_name") or obj.get("name") or pred_name
                ).strip()
                topk = normalize_topk(obj.get("cls_topk_raw") or [])
                # 若客户端误传空 topk，尽量保留旧值（按 id）
                if not topk and obj.get("id"):
                    old = next(
                        (o for o in sample["objects"] if o["id"] == obj.get("id")),
                        None,
                    )
                    if old:
                        topk = old.get("cls_topk_raw") or []
                        if not pred_name:
                            pred_name = str(old.get("pred_name") or "")
                verdict = str(obj.get("verdict") or "pending")
                if verdict not in VERDICTS:
                    verdict = "pending"
                rx1 = obj.get("review_x1", obj.get("x1"))
                ry1 = obj.get("review_y1", obj.get("y1"))
                rx2 = obj.get("review_x2", obj.get("x2"))
                ry2 = obj.get("review_y2", obj.get("y2"))
                bbox = obj.get("bbox")
                if isinstance(bbox, (list, tuple)) and len(bbox) >= 4:
                    rx1, ry1, rx2, ry2 = bbox[0], bbox[1], bbox[2], bbox[3]
                px1 = obj.get("x1", rx1)
                py1 = obj.get("y1", ry1)
                px2 = obj.get("x2", rx2)
                py2 = obj.get("y2", ry2)

                def f(v: Any) -> float | None:
                    if v is None or v == "":
                        return None
                    try:
                        return float(v)
                    except (TypeError, ValueError):
                        return None

                det = obj.get("det_conf")
                cls_c = obj.get("cls_conf")
                src = normalize_source(obj.get("source")) or (
                    "model" if pred_name else "manual"
                )
                conn.execute(
                    """
                    INSERT INTO sample_object
                    (id, sample_id, x1, y1, x2, y2, pred_name, det_conf, cls_conf,
                     cls_topk_raw_json, review_name, review_x1, review_y1, review_x2, review_y2,
                     verdict, sort_index, source)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        oid,
                        sample_id,
                        f(px1),
                        f(py1),
                        f(px2),
                        f(py2),
                        pred_name,
                        f(det),
                        f(cls_c),
                        json.dumps(topk, ensure_ascii=False),
                        review_name,
                        f(rx1),
                        f(ry1),
                        f(rx2),
                        f(ry2),
                        verdict,
                        i,
                        src,
                    ),
                )
            conn.execute(
                "UPDATE sample SET review_status = ?, deleted_objects_json = ? WHERE id = ?",
                (review_status, json.dumps(deleted, ensure_ascii=False), sample_id),
            )
            if review_status != "pending":
                self._auto_confirm_untouched(conn, sample_id)
        return self.get_sample(sample_id)

    def reset_review(
        self, sample_id: str
    ) -> tuple[dict[str, Any] | None, bool, int]:
        """复原到推送初始状态：删除人工痕迹，按推理结果快照重建对象。

        返回 (sample, 是否来自快照, 缺失框数)。`orig_object_count` 是推送时的
        目标数，快照比它少说明快照记录的是已删过框的状态（历史回填样本），
        缺失的框无法还原。
        """
        sample = self.get_sample(sample_id)
        if not sample:
            return None, False, 0
        with self._connect() as conn:
            row = conn.execute(
                "SELECT base_objects_json FROM sample WHERE id = ?", (sample_id,)
            ).fetchone()
        raw = str(row["base_objects_json"] or "") if row else ""
        base: list[dict[str, Any]] = []
        from_snapshot = False
        if raw:
            try:
                loaded = json.loads(raw)
            except json.JSONDecodeError:
                loaded = []
            if isinstance(loaded, list):
                base = [o for o in loaded if isinstance(o, dict)]
                from_snapshot = bool(base)
        if not base:
            base = [
                {
                    "name": o.get("pred_name") or "",
                    "bbox": [o.get("x1"), o.get("y1"), o.get("x2"), o.get("y2")],
                    "det_conf": o.get("det_conf"),
                    "cls_conf": o.get("cls_conf"),
                    "cls_topk_raw": o.get("cls_topk_raw") or [],
                }
                for o in sample.get("objects") or []
                if str(o.get("pred_name") or "").strip()
            ]
        with self._connect() as conn:
            conn.execute(
                "DELETE FROM sample_object WHERE sample_id = ?", (sample_id,)
            )
            for i, obj in enumerate(base):
                self._insert_object(
                    conn, sample_id, obj, sort_index=i, default_source="model"
                )
            conn.execute(
                "UPDATE sample SET review_status = 'pending', deleted_objects_json = '[]' WHERE id = ?",
                (sample_id,),
            )
        orig = int(sample.get("orig_object_count") or 0)
        missing = max(0, orig - len(base))
        return self.get_sample(sample_id), from_snapshot, missing

    def batch_confirm_samples(
        self, project_id: str, sample_ids: list[str]
    ) -> dict[str, Any]:
        """将选中样本下全部对象按现有类名确认（pass），并汇总样本状态。"""
        ok = 0
        skipped = 0
        for raw_id in sample_ids:
            sid = str(raw_id or "").strip()
            if not sid:
                skipped += 1
                continue
            sample = self.get_sample(sid)
            if not sample or sample.get("project_id") != project_id:
                skipped += 1
                continue
            objs = sample.get("objects") or []
            if not objs:
                with self._connect() as conn:
                    conn.execute(
                        "UPDATE sample SET review_status = ? WHERE id = ?",
                        ("passed", sid),
                    )
                ok += 1
                continue
            items = [
                {
                    "object_id": o["id"],
                    "name": str(o.get("review_name") or o.get("pred_name") or ""),
                    "verdict": "pass",
                }
                for o in objs
            ]
            if self.quick_confirm(sid, items):
                ok += 1
            else:
                skipped += 1
        return {"ok": ok, "skipped": skipped}

    def delete_samples(
        self, project_id: str, sample_ids: list[str]
    ) -> dict[str, Any]:
        """删除样本及其对象；本地图文件尽力删除。"""
        deleted = 0
        skipped = 0
        for raw_id in sample_ids:
            sid = str(raw_id or "").strip()
            if not sid:
                skipped += 1
                continue
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT id, project_id, image_relpath FROM sample WHERE id = ?",
                    (sid,),
                ).fetchone()
                if not row or str(row["project_id"]) != project_id:
                    skipped += 1
                    continue
                rel = str(row["image_relpath"] or "").strip()
                conn.execute("DELETE FROM sample_object WHERE sample_id = ?", (sid,))
                conn.execute("DELETE FROM sample WHERE id = ?", (sid,))
            if rel and ".." not in Path(rel).parts:
                try:
                    path = self.image_abs(rel).resolve()
                    root = self.images.resolve()
                    if path.is_file() and str(path).startswith(str(root) + "/"):
                        path.unlink()
                except OSError:
                    pass
            deleted += 1
        return {"deleted": deleted, "skipped": skipped}

    def quick_confirm(
        self, sample_id: str, items: list[dict[str, Any]]
    ) -> dict[str, Any] | None:
        sample = self.get_sample(sample_id)
        if not sample:
            return None
        by_id = {o["id"]: o for o in sample["objects"]}
        for item in items:
            oid = str(item.get("object_id") or item.get("id") or "")
            if oid not in by_id:
                continue
            name = str(item.get("name") or "").strip()
            verdict = str(item.get("verdict") or "pass").strip()
            if verdict not in VERDICTS:
                verdict = "pass"
            with self._connect() as conn:
                if name:
                    conn.execute(
                        """
                        UPDATE sample_object
                        SET review_name = ?,
                            verdict = CASE
                              WHEN pred_name = ? THEN ?
                              ELSE 'corrected'
                            END
                        WHERE id = ?
                        """,
                        (
                            name,
                            name,
                            "pass" if verdict == "pass" else verdict,
                            oid,
                        ),
                    )
                else:
                    conn.execute(
                        "UPDATE sample_object SET verdict = ? WHERE id = ?",
                        (verdict, oid),
                    )
        # 确认任一卡即视为整图已确定：其余未改动、未判过的模型框直接通过
        if items:
            with self._connect() as conn:
                self._auto_confirm_untouched(conn, sample_id)
        # 汇总样本状态
        refreshed = self.get_sample(sample_id)
        if not refreshed:
            return None
        objs = refreshed["objects"]
        if not objs:
            status = "passed"
        elif all(o.get("verdict") == "pass" for o in objs):
            status = "passed"
        elif any(o.get("verdict") == "fail" for o in objs):
            status = "failed"
        elif any(o.get("verdict") == "corrected" for o in objs):
            status = "corrected"
        else:
            status = "pending"
        with self._connect() as conn:
            conn.execute(
                "UPDATE sample SET review_status = ? WHERE id = ?",
                (status, sample_id),
            )
        return self.get_sample(sample_id)

    def _project_row(
        self, row: sqlite3.Row, *, reveal_api_key: bool = False
    ) -> dict[str, Any]:
        labels = []
        try:
            labels = json.loads(row["labels_json"] or "[]")
        except json.JSONDecodeError:
            labels = []
        raw = str(row["ingest_token"] or "")
        masked = ""
        if raw:
            if len(raw) <= 8:
                masked = raw[:2] + "****"
            else:
                masked = raw[:4] + "…" + raw[-4:]
        out: dict[str, Any] = {
            "id": row["id"],
            "owner_phone": row["owner_phone"],
            "name": row["name"],
            "task_type": row["task_type"],
            "labels": labels if isinstance(labels, list) else [],
            "api_key_masked": masked,
            "api_key_set": bool(raw),
            # 兼容旧字段名（脱敏）
            "ingest_token_masked": masked,
            "status": row["status"],
            "created_at": row["created_at"],
            "share_token": (
                str(row["share_token"] or "")
                if "share_token" in set(row.keys())
                else ""
            ),
        }
        if reveal_api_key:
            out["api_key"] = raw
            out["ingest_token"] = raw
        return out

    def _deleted_objects_from_row(self, row: sqlite3.Row) -> list[dict[str, Any]]:
        """人工删掉的框（留痕，供审核页展示「删除」并支持恢复）。"""
        keys = set(row.keys())
        if "deleted_objects_json" not in keys:
            return []
        try:
            raw = json.loads(row["deleted_objects_json"] or "[]")
        except json.JSONDecodeError:
            return []
        if not isinstance(raw, list):
            return []
        # 旧留痕没有置信度：按推送快照（名称 + 预测框）补齐，恢复时仍能显示分数与来源
        base: list[dict[str, Any]] = []
        if "base_objects_json" in keys:
            try:
                loaded = json.loads(row["base_objects_json"] or "[]")
            except json.JSONDecodeError:
                loaded = []
            if isinstance(loaded, list):
                base = [b for b in loaded if isinstance(b, dict)]
        used: set[int] = set()
        out: list[dict[str, Any]] = []
        for item in raw:
            if not (isinstance(item, dict) and item.get("id")):
                continue
            if item.get("cls_conf") is None and base:
                bbox = item.get("bbox")
                name = str(item.get("pred_name") or "").strip()
                if isinstance(bbox, (list, tuple)) and len(bbox) >= 4 and name:
                    for i, b in enumerate(base):
                        if i in used:
                            continue
                        bb = b.get("bbox")
                        if (
                            not isinstance(bb, (list, tuple))
                            or len(bb) < 4
                            or str(b.get("name") or "").strip() != name
                        ):
                            continue
                        try:
                            if all(
                                abs(float(bbox[k]) - float(bb[k])) <= 0.5
                                for k in range(4)
                            ):
                                item.setdefault("det_conf", b.get("det_conf"))
                                item["cls_conf"] = b.get("cls_conf")
                                item.setdefault(
                                    "cls_topk_raw", b.get("cls_topk_raw") or []
                                )
                                used.add(i)
                                break
                        except (TypeError, ValueError):
                            continue
            out.append(item)
        return out

    def _pre_annos_from_row(self, row: sqlite3.Row) -> list[dict[str, Any]]:
        keys = set(row.keys())
        if "pre_annos_json" not in keys:
            return []
        try:
            raw = json.loads(row["pre_annos_json"] or "[]")
        except json.JSONDecodeError:
            return []
        try:
            return normalize_pre_annos(raw)
        except ValueError:
            return []

    def _sample_brief(self, row: sqlite3.Row) -> dict[str, Any]:
        image: dict[str, Any] = {}
        if row["image_url"]:
            image["url"] = row["image_url"]
        if row["image_relpath"]:
            image["path"] = f"/api/media/{row['image_relpath']}"
            image["relpath"] = row["image_relpath"]
        keys = set(row.keys())
        orig = 0
        if "orig_object_count" in keys and row["orig_object_count"] is not None:
            try:
                orig = int(row["orig_object_count"])
            except (TypeError, ValueError):
                orig = 0
        return {
            "id": row["id"],
            "project_id": row["project_id"],
            "external_id": row["external_id"],
            "image": image,
            "review_status": row["review_status"],
            "created_at": row["created_at"],
            "orig_object_count": orig,
            "pre_anno_count": len(self._pre_annos_from_row(row)),
        }

    def _object_row(self, row: sqlite3.Row) -> dict[str, Any]:
        try:
            topk = json.loads(row["cls_topk_raw_json"] or "[]")
        except json.JSONDecodeError:
            topk = []
        return {
            "id": row["id"],
            "x1": row["x1"],
            "y1": row["y1"],
            "x2": row["x2"],
            "y2": row["y2"],
            "pred_name": row["pred_name"],
            "det_conf": row["det_conf"],
            "cls_conf": row["cls_conf"],
            "cls_topk_raw": topk if isinstance(topk, list) else [],
            "review_name": row["review_name"],
            "review_x1": row["review_x1"],
            "review_y1": row["review_y1"],
            "review_x2": row["review_x2"],
            "review_y2": row["review_y2"],
            "verdict": row["verdict"],
            "sort_index": row["sort_index"],
            "source": row["source"] if "source" in row.keys() else "",
        }
