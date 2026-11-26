"""服务端入口。"""

from __future__ import annotations

import argparse
import sys

from hipp_metric.env import init_env, load_settings, repo_root
from hipp_metric.store import MetricStore
from hipp_metric.web import serve


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="hipp-metric 服务端")
    parser.add_argument(
        "command",
        nargs="?",
        default="serve",
        choices=("serve", "init-env"),
    )
    args = parser.parse_args(argv)
    try:
        if args.command == "init-env":
            _created, message = init_env()
            sys.stdout.write(message + "\n")
            return 0
        settings = load_settings()
        store = MetricStore(repo_root() / "var" / "server")
        serve(settings, store)
        return 0
    except (OSError, ValueError, FileNotFoundError) as exc:
        sys.stderr.write(str(exc) + "\n")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
