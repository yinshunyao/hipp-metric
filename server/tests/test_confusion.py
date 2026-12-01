"""分类混淆矩阵：对角线=分类正确，非对角=错类，另列漏检/误检/定位失败。"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from hipp_metric.metrics import compute_project_metrics  # noqa: E402

PROJECT = {"id": "p1", "task_type": "detect_cls", "labels": ["过长", "残胶", "夹胶"]}


def obj(pred: str, review: str, verdict: str = "pass", moved: bool = False, **kw):
    base = {
        "id": kw.get("id") or f"{pred}-{review}-{verdict}",
        "x1": 0,
        "y1": 0,
        "x2": 10,
        "y2": 10,
        "pred_name": pred,
        "det_conf": 0.9,
        "cls_conf": 0.9,
        "cls_topk_raw": [],
        "review_name": review,
        "review_x1": 0 if not moved else 100,
        "review_y1": 0,
        "review_x2": 10 if not moved else 110,
        "review_y2": 10,
        "verdict": verdict,
        "source": "model" if pred else "manual",
    }
    base.update({k: v for k, v in kw.items() if k != "id"})
    return base


def sample(objects, orig=None):
    return {
        "id": "s1",
        "review_status": "corrected",
        "orig_object_count": len(objects) if orig is None else orig,
        "objects": objects,
    }


class ConfusionMatrixTest(unittest.TestCase):
    def _conf(self, objects):
        report = compute_project_metrics(PROJECT, [sample(objects)])
        return report["confusion"]

    def test_diagonal_and_mismatch(self):
        conf = self._conf(
            [
                obj("过长", "过长", id="o1"),
                obj("残胶", "残胶", id="o2"),
                obj("过长", "残胶", id="o3"),  # 错类：真值残胶、预测过长
            ]
        )
        labels = conf["labels"]
        self.assertEqual(labels, ["过长", "残胶", "夹胶"])
        i_long, i_res = labels.index("过长"), labels.index("残胶")
        self.assertEqual(conf["matrix"][i_long][i_long], 1)
        self.assertEqual(conf["matrix"][i_res][i_res], 1)
        self.assertEqual(conf["matrix"][i_res][i_long], 1)
        self.assertEqual(conf["pairs"], 3)
        self.assertEqual(conf["mismatched"], 1)
        self.assertEqual(sum(conf["miss"]), 0)
        self.assertEqual(sum(conf["extra"]), 0)

    def test_miss_and_extra(self):
        conf = self._conf(
            [
                obj("", "夹胶", verdict="corrected", id="o1"),  # 漏检/人工补框
                obj("过长", "", verdict="fail", moved=False, id="o2"),  # 误检
            ]
        )
        labels = conf["labels"]
        self.assertEqual(conf["miss"][labels.index("夹胶")], 1)
        self.assertEqual(conf["extra"][labels.index("过长")], 1)
        self.assertEqual(conf["pairs"], 0)

    def test_loc_fail_not_in_matrix(self):
        conf = self._conf(
            [
                obj("过长", "残胶", verdict="fail", id="o1"),  # 人工判不合格
                obj("过长", "残胶", verdict="pass", moved=True, id="o2"),  # 框挪太远
            ]
        )
        self.assertEqual(conf["pairs"], 0)
        self.assertEqual(conf["loc_fail_total"], 2)
        self.assertEqual(conf["mismatched"], 0)

    def test_unlisted_class_appended(self):
        conf = self._conf([obj("划伤", "划伤", id="o1")])
        self.assertEqual(conf["labels"][:3], ["过长", "残胶", "夹胶"])
        self.assertIn("划伤", conf["labels"])

    def test_bbox_adjusted_counted_separately_but_still_tp(self):
        report = compute_project_metrics(
            PROJECT,
            [
                sample(
                    [
                        obj("过长", "过长", id="o1"),
                        # 微调位置（1px，IoU 仍达标）：仍算命中，但单独计「位置修正」
                        {**obj("残胶", "残胶", id="o2"), "review_x1": 1, "review_y1": 1,
                         "review_x2": 11, "review_y2": 11},
                    ]
                )
            ],
        )
        self.assertEqual(report["scope"]["bbox_adjusted_count"], 1)
        self.assertEqual(report["detection"]["tp"], 2)
        self.assertEqual(report["classification"]["correct"], 2)


if __name__ == "__main__":
    unittest.main()
