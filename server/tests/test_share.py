"""项目分享：免登录只读查看项目、样本与指标；关闭后链接立即失效。"""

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


class ShareTest(unittest.TestCase):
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
            owner_phone=PHONE, name="分享测试", task_type="detect_cls", labels=["A", "B"]
        )
        self.sample = self.store.create_sample(
            project_id=self.project["id"],
            external_id="img-1",
            image_url="https://example.com/a.jpg",
            pre_annos=[{"name": "A", "bbox": [1, 2, 3, 4]}],
            objects=[{"name": "A", "bbox": [0, 0, 10, 10], "det_conf": 0.9}],
        )
        from fastapi.testclient import TestClient

        self.client = TestClient(create_app(self.settings, self.store))
        self.auth = {
            "Authorization": "Bearer " + issue_session(self.settings.session_secret, PHONE)
        }

    def tearDown(self):
        self.tmp.cleanup()

    def _enable(self) -> str:
        r = self.client.post(
            f"/api/projects/{self.project['id']}/share", headers=self.auth
        )
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()["share_token"]

    def test_disabled_when_not_enabled(self):
        proj = self.client.get(
            f"/api/projects/{self.project['id']}", headers=self.auth
        ).json()
        self.assertEqual(proj["share_token"], "")
        self.assertEqual(proj["labels_all"], ["A", "B"])
        r = self.client.get("/api/share/not-a-token")
        self.assertEqual(r.status_code, 404)

    def test_enable_and_read_without_login(self):
        token = self._enable()
        r = self.client.get(f"/api/share/{token}")
        self.assertEqual(r.status_code, 200, r.text)
        body = r.json()
        self.assertEqual(body["project"]["name"], "分享测试")
        self.assertNotIn("owner_phone", body["project"])
        self.assertNotIn("api_key", body["project"])
        self.assertNotIn("ingest_token", body["project"])
        self.assertEqual(len(body["samples"]), 1)
        self.assertEqual(body["stats"]["sample_count"], 1)

        detail = self.client.get(f"/api/share/{token}/samples/{self.sample['id']}")
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(len(detail.json()["objects"]), 1)
        self.assertEqual(len(detail.json()["pre_annos"]), 1)

        metrics = self.client.get(f"/api/share/{token}/metrics")
        self.assertEqual(metrics.status_code, 200)
        self.assertIn("confusion", metrics.json())

    def test_enable_is_idempotent(self):
        first = self._enable()
        second = self._enable()
        self.assertEqual(first, second)

    def test_revoke_invalidates_link(self):
        token = self._enable()
        r = self.client.delete(
            f"/api/projects/{self.project['id']}/share", headers=self.auth
        )
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.client.get(f"/api/share/{token}").status_code, 404)

    def test_other_project_sample_hidden(self):
        token = self._enable()
        other = self.store.create_project(
            owner_phone="13900000000", name="别的项目", task_type="detect_cls", labels=["A"]
        )
        other_sample = self.store.create_sample(
            project_id=other["id"], external_id="x", image_url="https://e.com/x.jpg"
        )
        r = self.client.get(f"/api/share/{token}/samples/{other_sample['id']}")
        self.assertEqual(r.status_code, 404)

    def test_owner_only_share_admin(self):
        r = self.client.post(f"/api/projects/{self.project['id']}/share")
        self.assertEqual(r.status_code, 401)


if __name__ == "__main__":
    unittest.main()
