"""重置复原：人工审核后回到推送初始状态。"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from hipp_metric.env import ServerSettings  # noqa: E402
from hipp_metric.session import issue_session  # noqa: E402
from hipp_metric.store import MetricStore  # noqa: E402
from hipp_metric.web import create_app  # noqa: E402

PHONE = "13800000000"


class ResetReviewTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = MetricStore(Path(self.tmp.name))
        self.settings = ServerSettings(
            host="127.0.0.1",
            port=9300,
            manager_base="",
            session_secret=b"test-secret",
            dev_auth=True,
        )
        self.project = self.store.create_project(
            owner_phone=PHONE, name="重置测试", task_type="detect_cls", labels=["A", "B"]
        )
        self.sample = self.store.create_sample(
            project_id=self.project["id"],
            external_id="img-1",
            image_url="https://example.com/a.jpg",
            pre_annos=[{"name": "A", "bbox": [1, 2, 3, 4]}],
            objects=[
                {
                    "name": "A",
                    "bbox": [0, 0, 10, 10],
                    "det_conf": 0.9,
                    "cls_conf": 0.9,
                    "cls_topk_raw": [{"name": "A", "conf": 0.9}],
                },
                {
                    "name": "B",
                    "bbox": [20, 20, 40, 40],
                    "det_conf": 0.8,
                    "cls_conf": 0.8,
                    "cls_topk_raw": [{"name": "B", "conf": 0.8}],
                },
            ],
        )

    def tearDown(self):
        self.tmp.cleanup()

    def _client(self):
        from fastapi.testclient import TestClient
        return TestClient(create_app(self.settings, self.store))

    def test_create_writes_snapshot(self):
        with self.store._connect() as conn:
            row = conn.execute(
                "SELECT base_objects_json FROM sample WHERE id = ?",
                (self.sample["id"],),
            ).fetchone()
        self.assertIn('"name": "A"', row["base_objects_json"])
        self.assertIn('"name": "B"', row["base_objects_json"])

    def test_reset_restores_pred_and_clears_marks(self):
        sid = self.sample["id"]
        objs = self.sample["objects"]
        # 人工审核：改类 + 移动 + 删除 B + 新增 C
        reviewed = self.store.save_review(
            sid,
            objects=[
                {
                    **objs[0],
                    "review_name": "B",
                    "review_x1": 5,
                    "review_y1": 5,
                    "review_x2": 15,
                    "review_y2": 15,
                    "verdict": "corrected",
                },
                {
                    "pred_name": "",
                    "review_name": "C",
                    "review_x1": 1,
                    "review_y1": 1,
                    "review_x2": 2,
                    "review_y2": 2,
                    "verdict": "corrected",
                },
            ],
            review_status="corrected",
        )
        self.assertEqual(len(reviewed["objects"]), 2)
        self.assertEqual(reviewed["review_status"], "corrected")

        restored, from_snapshot, missing = self.store.reset_review(sid)
        self.assertTrue(from_snapshot)
        self.assertEqual(missing, 0)
        self.assertEqual(restored["review_status"], "pending")
        self.assertEqual(len(restored["objects"]), 2)
        names = sorted(o["pred_name"] for o in restored["objects"])
        self.assertEqual(names, ["A", "B"])
        for o in restored["objects"]:
            # 与刚推送一致：review_* 由推理结果预填，verdict 回到 pending
            self.assertEqual(o["review_name"], o["pred_name"])
            self.assertEqual(o["review_x1"], o["x1"])
            self.assertEqual(o["verdict"], "pending")
        first = next(o for o in restored["objects"] if o["pred_name"] == "A")
        self.assertEqual((first["x1"], first["x2"]), (0.0, 10.0))
        self.assertEqual(first["det_conf"], 0.9)
        # 预标注不受影响
        self.assertEqual(len(restored["pre_annos"]), 1)

    def test_reset_twice_is_stable(self):
        sid = self.sample["id"]
        self.store.save_review(
            sid,
            objects=[{**self.sample["objects"][0], "verdict": "pass"}],
            review_status="passed",
        )
        self.store.reset_review(sid)
        again, from_snapshot, missing = self.store.reset_review(sid)
        self.assertTrue(from_snapshot)
        self.assertEqual(missing, 0)
        self.assertEqual(len(again["objects"]), 2)

    def test_snapshot_missing_detected(self):
        """历史样本快照是按已删框后的状态回填的：重置要如实报告缺失数。"""
        sid = self.sample["id"]
        with self.store._connect() as conn:
            conn.execute(
                "UPDATE sample SET orig_object_count = 3 WHERE id = ?", (sid,)
            )
        restored, from_snapshot, missing = self.store.reset_review(sid)
        self.assertTrue(from_snapshot)
        self.assertEqual(missing, 1)
        self.assertEqual(len(restored["objects"]), 2)

    def test_reset_api_and_permission(self):
        client = self._client()
        sid = self.sample["id"]
        token = issue_session(self.settings.session_secret, PHONE)
        r = client.post(f"/api/samples/{sid}/reset")
        self.assertEqual(r.status_code, 401)
        r = client.post(
            f"/api/samples/{sid}/reset",
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertTrue(body["reset_from_snapshot"])
        self.assertEqual(body["review_status"], "pending")
        other = issue_session(self.settings.session_secret, "13900000000")
        r = client.post(
            f"/api/samples/{sid}/reset",
            headers={"Authorization": f"Bearer {other}"},
        )
        self.assertEqual(r.status_code, 403)


if __name__ == "__main__":
    unittest.main()
