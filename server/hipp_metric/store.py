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
        return out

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
    ) -> dict[str, Any]:
        sid = str(uuid.uuid4())
        objs = list(objects or [])
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO sample
                (id, project_id, external_id, image_url, image_relpath, review_status,
                 created_at, orig_object_count)
                VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
                """,
                (
                    sid,
                    project_id,
                    external_id or None,
                    image_url or None,
                    image_relpath or None,
                    _now(),
                    len(objs),
                ),
            )
            for i, obj in enumerate(objs):
                self._insert_object(conn, sid, obj, sort_index=i)
        return self.get_sample(sid) or {}

    def _insert_object(
        self,
        conn: sqlite3.Connection,
        sample_id: str,
        obj: dict[str, Any],
        *,
        sort_index: int,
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
             verdict, sort_index)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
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
        out: list[dict[str, Any]] = []
        for r in rows:
            brief = self._sample_brief(r)
            brief["confirmed_object_count"] = confirmed.get(str(r["id"]), 0)
            out.append(brief)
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
        return data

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
                conn.execute(
                    """
                    INSERT INTO sample_object
                    (id, sample_id, x1, y1, x2, y2, pred_name, det_conf, cls_conf,
                     cls_topk_raw_json, review_name, review_x1, review_y1, review_x2, review_y2,
                     verdict, sort_index)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    ),
                )
            conn.execute(
                "UPDATE sample SET review_status = ? WHERE id = ?",
                (review_status, sample_id),
            )
        return self.get_sample(sample_id)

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
        }
        if reveal_api_key:
            out["api_key"] = raw
            out["ingest_token"] = raw
        return out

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
        }
