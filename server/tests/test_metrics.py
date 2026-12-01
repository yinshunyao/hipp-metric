"""审核后算法指标：纯函数、取数、接口参数校验。"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from hipp_metric.env import ServerSettings  # noqa: E402
from hipp_metric.metrics import compute_project_metrics  # noqa: E402
from hipp_metric.session import issue_session  # noqa: E402
from hipp_metric.store import MetricStore  # noqa: E402
from hipp_metric.web import create_app  # noqa: E402

PROJECT = {"id": "p1", "task_type": "detect_cls", "labels": ["A", "B"]}
PHONE = "13800000000"


def make_obj(**patch):
    base = {
        "id": "o1",
        "x1": 0,
        "y1": 0,
        "x2": 10,
        "y2": 10,
        "pred_name": "A",
        "det_conf": 0.9,
        "cls_conf": 0.9,
        "cls_topk_raw": [{"name": "A", "conf": 0.9}],
        "review_name": "A",
        "review_x1": 0,
        "review_y1": 0,
        "review_x2": 10,
        "review_y2": 10,
        "verdict": "pass",
    }
    base.update(patch)
    return base


def make_sample(objects, *, orig=None, status="passed"):
    return {
        "id": "s1",
        "review_status": status,
        "orig_object_count": len(objects) if orig is None else orig,
        "objects": objects,
    }


def compute(samples, **kwargs):
    return compute_project_metrics(
        PROJECT,
        samples,
        sample_count=kwargs.pop("sample_count", len(samples)),
        pending_sample_count=kwargs.pop("pending_sample_count", 0),
        **kwargs,
    )


class ObjectLevelTest(unittest.TestCase):
    def test_perfect_match(self):
        r = compute([make_sample([make_obj()])])
        self.assertEqual(r["detection"]["tp"], 1)
        self.assertEqual(r["detection"]["fp"], 0)
        self.assertEqual(r["detection"]["fn"], 0)
        self.assertEqual(r["detection"]["f1"], 1.0)
        self.assertEqual(r["classification"]["accuracy"], 1.0)
        self.assertEqual(r["sample_level"]["all_correct"], 1)

    def test_class_corrected(self):
        r = compute([make_sample([make_obj(review_name="B", verdict="corrected")])])
        self.assertEqual(r["detection"]["tp"], 1)  # 框命中，检测维度仍算命中
        self.assertEqual(r["classification"]["correct"], 0)
        self.assertEqual(r["classification"]["accuracy"], 0.0)
        self.assertEqual(r["sample_level"]["all_correct"], 0)
        rows = {row["name"]: row for row in r["classes"]}
        self.assertEqual((rows["A"]["pred"], rows["A"]["gt"], rows["A"]["fp"]), (1, 0, 1))
        self.assertEqual((rows["B"]["pred"], rows["B"]["gt"], rows["B"]["fn"]), (0, 1, 1))

    def test_deleted_pred_counted_as_fp(self):
        r = compute([make_sample([make_obj()], orig=2)])
        self.assertEqual(r["scope"]["deleted_pred_count"], 1)
        self.assertEqual(r["unclassified_fp"], 1)
        self.assertEqual(r["detection"]["fp"], 1)
        self.assertEqual(r["detection"]["tp"], 1)
        self.assertEqual(r["sample_level"]["all_correct"], 0)

    def test_new_box_counted_as_fn(self):
        r = compute(
            [make_sample([make_obj(pred_name="", review_name="B", verdict="corrected")])]
        )
        self.assertEqual(r["detection"]["fn"], 1)
        self.assertEqual(r["detection"]["tp"], 0)
        rows = {row["name"]: row for row in r["classes"]}
        self.assertEqual(rows["B"]["fn"], 1)

    def test_verdict_fail_counts_fp_and_fn(self):
        r = compute([make_sample([make_obj(verdict="fail")])])
        self.assertEqual(r["detection"]["fp"], 1)
        self.assertEqual(r["detection"]["fn"], 1)
        self.assertEqual(r["detection"]["tp"], 0)

    def test_low_iou_depends_on_threshold(self):
        shifted = {
            "review_x1": 2,
            "review_y1": 2,
            "review_x2": 12,
            "review_y2": 12,
        }
        strict = compute([make_sample([make_obj(**shifted)])], iou_thr=0.5)
        self.assertEqual((strict["detection"]["tp"], strict["detection"]["fn"]), (0, 1))
        loose = compute([make_sample([make_obj(**shifted)])], iou_thr=0.3)
        self.assertEqual((loose["detection"]["tp"], loose["detection"]["fn"]), (1, 0))

    def test_min_det_conf_suppresses_prediction(self):
        sample = make_sample([make_obj(det_conf=0.3)])
        filtered = compute([sample], min_det_conf=0.6)
        self.assertEqual(filtered["scope"]["suppressed_pred_count"], 1)
        self.assertEqual(filtered["detection"]["tp"], 0)
        self.assertEqual(filtered["detection"]["fn"], 1)
        full = compute([sample], min_det_conf=0.0)
        self.assertEqual(full["scope"]["suppressed_pred_count"], 0)
        self.assertEqual(full["detection"]["tp"], 1)

    def test_topk_hit_respects_k(self):
        sample = make_sample(
            [
                make_obj(
                    review_name="B",
                    verdict="corrected",
                    cls_topk_raw=[
                        {"name": "A", "conf": 0.5},
                        {"name": "C", "conf": 0.3},
                        {"name": "B", "conf": 0.2},
                    ],
                )
            ]
        )
        hit3 = compute([sample], top_k=3)
        self.assertEqual((hit3["classification"]["topk_evaluated"], hit3["classification"]["topk_hit"]), (1, 1))
        hit2 = compute([sample], top_k=2)
        self.assertEqual(hit2["classification"]["topk_hit"], 0)

    def test_empty_scope(self):
        r = compute([])
        self.assertEqual(r["scope"]["reviewed_sample_count"], 0)
        self.assertEqual(r["detection"]["f1"], 0.0)
        self.assertEqual(r["sample_level"]["all_correct_rate"], 0.0)
        self.assertTrue(all(row["gt"] == 0 for row in r["classes"]))


class ImageLevelTest(unittest.TestCase):
    def image(self, samples, **kwargs):
        return compute(samples, **kwargs)["image_level"]

    def test_single_box_reported(self):
        r = self.image([make_sample([make_obj()])])
        self.assertEqual(r, {"total": 1, "with_gt": 1, "hit_any": 1, "hit_all": 1})

    def test_partial_hit_is_not_all_hit(self):
        r = self.image(
            [
                make_sample(
                    [
                        make_obj(id="o1"),
                        make_obj(id="o2", review_name="B", verdict="corrected"),
                    ]
                )
            ]
        )
        self.assertEqual((r["hit_any"], r["hit_all"]), (1, 0))

    def test_extra_prediction_breaks_all_hit(self):
        r = self.image(
            [
                make_sample(
                    [
                        make_obj(id="o1"),
                        make_obj(id="o2", review_name="", verdict="corrected"),
                    ]
                )
            ]
        )
        self.assertEqual((r["hit_any"], r["hit_all"]), (1, 0))

    def test_deleted_prediction_breaks_all_hit(self):
        r = self.image([make_sample([make_obj()], orig=2)])
        self.assertEqual((r["hit_any"], r["hit_all"]), (1, 0))

    def test_moved_box_still_reported_without_iou(self):
        # 原预测与审核框 IoU 为 0；人工已确认位置，图片级仍算报对
        r = self.image(
            [
                make_sample(
                    [
                        make_obj(
                            review_x1=50,
                            review_y1=50,
                            review_x2=60,
                            review_y2=60,
                            verdict="corrected",
                        )
                    ]
                )
            ]
        )
        self.assertEqual((r["hit_any"], r["hit_all"]), (1, 1))

    def test_fail_verdict_not_reported(self):
        r = self.image([make_sample([make_obj(verdict="fail")])])
        self.assertEqual((r["hit_any"], r["hit_all"]), (0, 0))

    def test_low_conf_respects_threshold(self):
        sample = make_sample([make_obj(det_conf=0.3)])
        full = self.image([sample])
        strict = self.image([sample], min_det_conf=0.6)
        self.assertEqual((full["hit_any"], full["hit_all"]), (1, 1))
        self.assertEqual((strict["hit_any"], strict["hit_all"]), (0, 0))

    def test_clean_image_counts_total_only(self):
        r = self.image([make_sample([])])
        self.assertEqual(r, {"total": 1, "with_gt": 0, "hit_any": 0, "hit_all": 0})

    def test_pending_image_excluded(self):
        r = self.image(
            [
                make_sample([make_obj()], status="pending"),
                make_sample([make_obj(id="o2")], status="passed"),
            ]
        )
        self.assertEqual(r, {"total": 1, "with_gt": 1, "hit_any": 1, "hit_all": 1})


class StoreAndApiTest(unittest.TestCase):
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
            owner_phone=PHONE, name="指标测试", task_type="detect_cls", labels=["A", "B"]
        )
        self.sample = self.store.create_sample(
            project_id=self.project["id"],
            external_id="img-1",
            objects=[
                {
                    "name": "A",
                    "bbox": [0, 0, 10, 10],
                    "det_conf": 0.9,
                    "cls_conf": 0.9,
                    "cls_topk_raw": [{"name": "A", "conf": 0.9}],
                }
            ],
            image_url="https://example.com/a.jpg",
        )

    def tearDown(self):
        self.tmp.cleanup()

    def test_pending_sample_excluded_by_default(self):
        self.assertEqual(self.store.list_metric_samples(self.project["id"]), [])
        included = self.store.list_metric_samples(
            self.project["id"], include_pending=True
        )
        self.assertEqual(len(included), 1)
        self.assertEqual(included[0]["orig_object_count"], 1)

    def test_review_then_metrics(self):
        client = self._client()
        sample = self.sample
        resp = client.put(
            f"/api/samples/{sample['id']}/review",
            json={
                "review_status": "corrected",
                "objects": [
                    {
                        "id": sample["objects"][0]["id"],
                        "pred_name": "A",
                        "review_name": "B",
                        "review_x1": 0,
                        "review_y1": 0,
                        "review_x2": 10,
                        "review_y2": 10,
                        "verdict": "corrected",
                    }
                ],
            },
            headers=self._auth(),
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        data = client.get(
            f"/api/projects/{self.project['id']}/metrics", headers=self._auth()
        )
        self.assertEqual(data.status_code, 200, data.text)
        body = data.json()
        self.assertEqual(body["scope"]["reviewed_sample_count"], 1)
        self.assertEqual(body["detection"]["tp"], 1)
        self.assertEqual(body["classification"]["correct"], 0)
        self.assertEqual(
            body["image_level"],
            {"total": 1, "with_gt": 1, "hit_any": 0, "hit_all": 0},
        )

    def test_threshold_keeps_det_conf_through_review_api(self):
        client = self._client()
        sample = self.sample
        resp = client.put(
            f"/api/samples/{sample['id']}/review",
            json={
                "review_status": "passed",
                "objects": [
                    {
                        "id": sample["objects"][0]["id"],
                        "pred_name": "A",
                        "review_name": "A",
                        "verdict": "pass",
                    }
                ],
            },
            headers=self._auth(),
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        saved = client.get(f"/api/samples/{sample['id']}", headers=self._auth())
        self.assertEqual(saved.json()["objects"][0]["det_conf"], 0.9)
        baseline = client.get(
            f"/api/projects/{self.project['id']}/metrics",
            headers=self._auth(),
        ).json()
        self.assertEqual(baseline["image_level"]["hit_all"], 1)
        filtered = client.get(
            f"/api/projects/{self.project['id']}/metrics?min_det_conf=0.95",
            headers=self._auth(),
        ).json()
        self.assertEqual(filtered["scope"]["suppressed_pred_count"], 1)
        self.assertEqual(filtered["detection"]["tp"], 0)
        self.assertEqual(filtered["detection"]["fn"], 1)
        self.assertEqual(filtered["image_level"]["hit_any"], 0)
        self.assertEqual(filtered["image_level"]["hit_all"], 0)

    def test_param_validation(self):
        client = self._client()
        for query in ("min_det_conf=1.5", "iou_thr=0", "top_k=0", "top_k=11"):
            resp = client.get(
                f"/api/projects/{self.project['id']}/metrics?{query}",
                headers=self._auth(),
            )
            self.assertEqual(resp.status_code, 400, query)
            self.assertEqual(resp.json()["code"], 47004, query)

    def test_requires_login_and_owner(self):
        client = self._client()
        anonymous = client.get(f"/api/projects/{self.project['id']}/metrics")
        self.assertEqual(anonymous.status_code, 401)
        other = client.get(
            f"/api/projects/{self.project['id']}/metrics",
            headers={"Authorization": self._bearer("13900000000")},
        )
        self.assertEqual(other.status_code, 403)

    def _bearer(self, phone: str) -> str:
        return f"Bearer {issue_session(self.settings.session_secret, phone)}"

    def _auth(self) -> dict[str, str]:
        return {"Authorization": self._bearer(PHONE)}

    def _client(self):
        from fastapi.testclient import TestClient

        return TestClient(create_app(self.settings, self.store))


if __name__ == "__main__":
    unittest.main()
