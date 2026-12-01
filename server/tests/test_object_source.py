"""审核框来源：推送记 model、复制预标注/复制框/手绘分别记来源，复原回到 model。"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from hipp_metric.metrics import compute_project_metrics  # noqa: E402
from hipp_metric.store import MetricStore  # noqa: E402

PHONE = "13800000000"


class ObjectSourceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = MetricStore(Path(self.tmp.name))
        self.project = self.store.create_project(
            owner_phone=PHONE, name="来源测试", task_type="detect_cls", labels=["A", "B"]
        )
        self.sample = self.store.create_sample(
            project_id=self.project["id"],
            external_id="img-1",
            image_url="https://example.com/a.jpg",
            pre_annos=[{"name": "B", "bbox": [50, 50, 80, 80]}],
            objects=[{"name": "A", "bbox": [0, 0, 10, 10], "det_conf": 0.9}],
        )

    def tearDown(self):
        self.tmp.cleanup()

    def _sources(self, sample: dict) -> list[str]:
        return [str(o.get("source") or "") for o in sample["objects"]]

    def test_push_objects_are_model(self):
        self.assertEqual(self._sources(self.store.get_sample(self.sample["id"])), ["model"])

    def test_deleted_object_recorded_and_restorable(self):
        sid = self.sample["id"]
        self.store.create_sample(
            project_id=self.project["id"],
            external_id="img-2",
            image_url="https://example.com/b.jpg",
            objects=[
                {"name": "A", "bbox": [0, 0, 10, 10], "det_conf": 0.9},
                {"name": "B", "bbox": [20, 20, 40, 40], "det_conf": 0.8},
            ],
        )

        def sample_objects(external_id: str) -> list[dict]:
            item = next(
                s
                for s in self.store.list_samples(self.project["id"])
                if s["external_id"] == external_id
            )
            return self.store.get_sample(item["id"])["objects"]

        detail = next(
            s
            for s in self.store.list_samples(self.project["id"])
            if s["external_id"] == "img-2"
        )
        objs = sample_objects("img-2")
        self.store.save_review(detail["id"], objects=objs[:1], review_status="corrected")
        after = self.store.get_sample(detail["id"])
        self.assertEqual(len(after["objects"]), 1)
        self.assertEqual(len(after["deleted_objects"]), 1)
        rec = after["deleted_objects"][0]
        self.assertEqual(rec["name"], "B")
        self.assertEqual(rec["bbox"], [20, 20, 40, 40])

        # 用原 id 恢复：删除留痕消失、对象回来
        restored = after["objects"] + [
            {
                "id": rec["id"],
                "pred_name": rec["pred_name"],
                "review_name": rec["name"],
                "x1": rec["bbox"][0],
                "y1": rec["bbox"][1],
                "x2": rec["bbox"][2],
                "y2": rec["bbox"][3],
                "review_x1": rec["review_bbox"][0],
                "review_y1": rec["review_bbox"][1],
                "review_x2": rec["review_bbox"][2],
                "review_y2": rec["review_bbox"][3],
                "verdict": "corrected",
                "source": "box_copy",
            }
        ]
        self.store.save_review(detail["id"], objects=restored, review_status="corrected")
        final = self.store.get_sample(detail["id"])
        self.assertEqual(len(final["objects"]), 2)
        self.assertEqual(final["deleted_objects"], [])

        # 复原（reset）清空删除留痕
        self.store.save_review(
            detail["id"], objects=final["objects"][:1], review_status="corrected"
        )
        self.assertEqual(len(self.store.get_sample(detail["id"])["deleted_objects"]), 1)
        self.store.reset_review(detail["id"])
        self.assertEqual(self.store.get_sample(detail["id"])["deleted_objects"], [])

    def test_save_review_keeps_and_infers_source(self):
        sid = self.sample["id"]
        keep = self.store.get_sample(sid)["objects"][0]
        saved = self.store.save_review(
            sid,
            objects=[
                keep,
                {
                    "pred_name": "",
                    "review_name": "B",
                    "x1": 50,
                    "y1": 50,
                    "x2": 80,
                    "y2": 80,
                    "source": "pre_anno",
                },
                {
                    "pred_name": "",
                    "review_name": "A",
                    "x1": 90,
                    "y1": 90,
                    "x2": 100,
                    "y2": 100,
                },
            ],
            review_status="corrected",
        )
        self.assertEqual(self._sources(saved), ["model", "pre_anno", "manual"])

    def test_reset_back_to_model(self):
        sid = self.sample["id"]
        self.store.save_review(
            sid,
            objects=[
                {
                    "pred_name": "",
                    "review_name": "B",
                    "x1": 50,
                    "y1": 50,
                    "x2": 80,
                    "y2": 80,
                    "source": "pre_anno",
                }
            ],
            review_status="corrected",
        )
        after, from_snapshot, missing = self.store.reset_review(sid)
        self.assertTrue(from_snapshot)
        self.assertEqual(missing, 0)
        self.assertEqual(self._sources(after), ["model"])

    def test_metrics_count_by_source(self):
        sid = self.sample["id"]
        keep = self.store.get_sample(sid)["objects"][0]
        self.store.save_review(
            sid,
            objects=[
                keep,
                {
                    "pred_name": "",
                    "review_name": "B",
                    "x1": 50,
                    "y1": 50,
                    "x2": 80,
                    "y2": 80,
                    "source": "pre_anno",
                },
            ],
            review_status="passed",
        )
        report = compute_project_metrics(
            self.project,
            self.store.list_metric_samples(self.project["id"], include_pending=True),
            include_pending=True,
        )
        self.assertEqual(report["scope"]["source_count"].get("model"), 1)
        self.assertEqual(report["scope"]["source_count"].get("pre_anno"), 1)

    def test_deleted_manual_object_not_recorded(self):
        sid = self.sample["id"]
        keep = self.store.get_sample(sid)["objects"][0]
        self.store.save_review(
            sid,
            objects=[
                keep,
                {
                    "id": "manual-1",
                    "pred_name": "",
                    "review_name": "B",
                    "x1": 50,
                    "y1": 50,
                    "x2": 80,
                    "y2": 80,
                    "source": "manual",
                },
            ],
            review_status="corrected",
        )
        # 删除人工新增框：直接消失，不留「删除」痕迹
        after = self.store.save_review(
            sid, objects=[keep], review_status="corrected"
        )
        self.assertEqual([o["id"] for o in after["objects"]], [keep["id"]])
        self.assertEqual(after["deleted_objects"], [])

    def _sample_two_boxes(self, external_id: str) -> dict:
        return self.store.create_sample(
            project_id=self.project["id"],
            external_id=external_id,
            image_url="https://example.com/two.jpg",
            objects=[
                {"name": "A", "bbox": [0, 0, 10, 10], "det_conf": 0.9},
                {"name": "B", "bbox": [20, 20, 40, 40], "det_conf": 0.8},
            ],
        )

    def test_save_review_final_status_confirms_untouched_boxes(self):
        """整图状态已确定：未改类、未挪框的模型框不再留「待定」。"""
        sample = self._sample_two_boxes("img-final")
        a, b = sample["objects"]
        b = {**b, "review_x1": b["x1"] + 10}
        saved = self.store.save_review(
            sample["id"], objects=[a, b], review_status="corrected"
        )
        verdicts = {o["id"]: o["verdict"] for o in saved["objects"]}
        self.assertEqual(verdicts[a["id"]], "pass")
        self.assertEqual(verdicts[b["id"]], "pending")

    def test_save_review_pending_status_keeps_untouched_pending(self):
        sample = self._sample_two_boxes("img-draft")
        saved = self.store.save_review(
            sample["id"], objects=sample["objects"], review_status="pending"
        )
        self.assertEqual({o["verdict"] for o in saved["objects"]}, {"pending"})

    def test_quick_confirm_confirms_untouched_boxes(self):
        sample = self._sample_two_boxes("img-quick")
        first = sample["objects"][0]
        saved = self.store.quick_confirm(
            sample["id"],
            [{"object_id": first["id"], "name": first["pred_name"], "verdict": "pass"}],
        )
        verdicts = {o["id"]: o["verdict"] for o in saved["objects"]}
        for obj in sample["objects"]:
            self.assertEqual(verdicts[obj["id"]], "pass")
        self.assertEqual(saved["review_status"], "passed")


if __name__ == "__main__":
    unittest.main()
