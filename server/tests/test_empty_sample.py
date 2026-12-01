"""无框样本的审核写回：空 objects 保存即「审核通过」。"""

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


class EmptySampleReviewTest(unittest.TestCase):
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
            owner_phone=PHONE, name="无框测试", task_type="detect", labels=["A"]
        )
        # 推送即无对象（模型未检出 / 图内无目标）
        self.sample = self.store.create_sample(
            project_id=self.project["id"],
            external_id="img-empty",
            image_url="https://example.com/empty.jpg",
            objects=[],
        )

    def tearDown(self):
        self.tmp.cleanup()

    def _client(self):
        from fastapi.testclient import TestClient

        return TestClient(create_app(self.settings, self.store))

    def _auth(self) -> dict[str, str]:
        token = issue_session(self.settings.session_secret, PHONE)
        return {"Authorization": f"Bearer {token}"}

    def test_review_empty_objects_as_passed(self):
        client = self._client()
        resp = client.put(
            f"/api/samples/{self.sample['id']}/review",
            json={"review_status": "passed", "objects": []},
            headers=self._auth(),
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        body = resp.json()
        self.assertEqual(body["review_status"], "passed")
        self.assertEqual(body["objects"], [])
        self.assertEqual(body["orig_object_count"], 0)

        metrics = client.get(
            f"/api/projects/{self.project['id']}/metrics", headers=self._auth()
        ).json()
        self.assertEqual(metrics["scope"]["reviewed_sample_count"], 1)
        self.assertEqual(metrics["scope"]["pending_sample_count"], 0)
        self.assertEqual(metrics["sample_level"]["all_correct"], 1)
        self.assertEqual(metrics["detection"]["tp"], 0)

    def test_saved_empty_sample_leaves_pending_list(self):
        self.store.save_review(
            self.sample["id"], objects=[], review_status="passed"
        )
        listed = self.store.list_samples(self.project["id"])
        self.assertEqual([s["review_status"] for s in listed], ["passed"])

    def test_batch_confirm_empty_sample_passes(self):
        result = self.store.batch_confirm_samples(
            self.project["id"], [self.sample["id"]]
        )
        self.assertEqual(result["ok"], 1)
        saved = self.store.get_sample(self.sample["id"])
        self.assertEqual(saved["review_status"], "passed")


if __name__ == "__main__":
    unittest.main()
