"""FastAPI 应用与静态页。"""

from __future__ import annotations

import logging
import time

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, PlainTextResponse, Response

from hipp_metric.admin_api import bind_admin
from hipp_metric.api import bind
from hipp_metric.env import ServerSettings, repo_root
from hipp_metric.store import MetricStore

logger = logging.getLogger("hipp_metric")


def serve(settings: ServerSettings, store: MetricStore) -> None:
    import uvicorn

    handler = logging.StreamHandler()
    handler.setFormatter(
        logging.Formatter("%(asctime)s %(levelname)s %(message)s", "%Y-%m-%d %H:%M:%S")
    )
    logger.setLevel(logging.INFO)
    logger.handlers.clear()
    logger.addHandler(handler)
    logger.propagate = False
    logger.info("hipp-metric：http://%s:%s/", settings.host, settings.port)
    uvicorn.run(
        create_app(settings, store),
        host=settings.host,
        port=settings.port,
        access_log=False,
        log_level="info",
    )


def create_app(settings: ServerSettings, store: MetricStore) -> FastAPI:
    app = FastAPI(title="hipp-metric")
    app.include_router(bind(settings, store))
    app.include_router(bind_admin(settings, store))

    @app.middleware("http")
    async def log_request(request: Request, call_next):
        started = time.perf_counter()
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        elapsed = int((time.perf_counter() - started) * 1000)
        logger.info(
            "HTTP %s %s %s %dms",
            request.method,
            request.url.path,
            response.status_code,
            elapsed,
        )
        return response

    user_dist = repo_root() / "web" / "dist"
    manager_dist = repo_root() / "manager" / "dist"

    @app.get("/{full_path:path}")
    def pages(full_path: str) -> Response:
        if full_path == "api" or full_path.startswith("api/"):
            return PlainTextResponse("没有这个接口", status_code=404)
        if (
            full_path == "manager"
            or full_path.startswith("manager/")
            or full_path == "metric/manager"
            or full_path.startswith("metric/manager/")
        ):
            if full_path.startswith("metric/manager"):
                rest = full_path[len("metric/manager") :].lstrip("/")
            elif full_path.startswith("manager"):
                rest = full_path[len("manager") :].lstrip("/")
            else:
                rest = ""
            target = manager_dist / rest if rest else manager_dist / "index.html"
            if rest and target.is_file():
                return FileResponse(target)
            index = manager_dist / "index.html"
            if index.is_file():
                return FileResponse(index)
            return PlainTextResponse("管理端未构建，请 npm run build", status_code=404)

        # 用户端：支持 / 与 /metric/
        rel = full_path
        if rel.startswith("metric/"):
            rel = rel[len("metric/") :]
        elif rel == "metric":
            rel = ""
        target = user_dist / rel if rel else user_dist / "index.html"
        if rel and target.is_file():
            return FileResponse(target)
        index = user_dist / "index.html"
        if index.is_file():
            return FileResponse(index)
        return PlainTextResponse("用户端未构建，请 npm run build", status_code=404)

    return app
