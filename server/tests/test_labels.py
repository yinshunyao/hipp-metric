"""审核下拉类目：项目 labels ∪ 数据中出现的类（预测/审核/预标注），去重且项目类在前。"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from hipp_metric.store import MetricStore  # noqa: E402


class LabelsMergedTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.store = MetricStore(Path(self.tmp.name))
        self.project = self.store.create_project(
            owner_phone="13800000000",
            name="类目测试",
            task_type="detect_cls",
            labels=["过长"],
        )
        self.store.create_sample(
            project_id=self.project["id"],
            external_id="a",
            image_url="https://e.com/a.jpg",
            pre_annos=[{"name": "夹胶", "bbox": [1, 1, 2, 2]}],
            objects=[
                {"name": "过长", "bbox": [0, 0, 5, 5], "det_conf": 0.9},
                {"name": "残胶", "bbox": [6, 6, 9, 9], "det_conf": 0.8},
            ],
        )
        # 人工改类：残胶 → 开胶
        sample = self.store.list_samples(self.project["id"])[0]
        detail = self.store.get_sample(sample["id"])
        objects = detail["objects"]
        objects[1]["review_name"] = "开胶"
        objects[1]["verdict"] = "corrected"
        self.store.save_review(sample["id"], objects=objects, review_status="corrected")

    def tearDown(self):
        self.tmp.cleanup()

    def test_merge_order_and_dedup(self):
        labels = self.store.project_labels_merged(self.project["id"])
        self.assertEqual(labels[0], "过长")  # 项目 labels 优先
        for name in ("残胶", "开胶", "夹胶"):
            self.assertIn(name, labels)
        self.assertEqual(len(labels), len(set(labels)))

    def test_empty_project_labels(self):
        proj = self.store.create_project(
            owner_phone="13800000000", name="空类目", task_type="detect", labels=[]
        )
        self.store.create_sample(
            project_id=proj["id"],
            external_id="b",
            image_url="https://e.com/b.jpg",
            objects=[{"name": "锯齿", "bbox": [0, 0, 3, 3]}],
        )
        self.assertEqual(self.store.project_labels_merged(proj["id"]), ["锯齿"])

    def test_missing_project(self):
        self.assertEqual(self.store.project_labels_merged("no-such-id"), [])

    def test_list_samples_labels(self):
        """样本列表行带类名集合：改过类取审核类、未改类取预测类，去重升序。"""
        rows = self.store.list_samples(self.project["id"])
        self.assertEqual(rows[0]["labels"], ["开胶", "过长"])

    def test_list_samples_labels_empty(self):
        proj = self.store.create_project(
            owner_phone="13800000000", name="无对象", task_type="detect", labels=[]
        )
        self.store.create_sample(
            project_id=proj["id"],
            external_id="c",
            image_url="https://e.com/c.jpg",
            objects=[],
        )
        rows = self.store.list_samples(proj["id"])
        self.assertEqual(rows[0]["labels"], [])


if __name__ == "__main__":
    unittest.main()
