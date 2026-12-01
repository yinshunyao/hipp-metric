"""业务错误码。"""

from __future__ import annotations

from fastapi.responses import JSONResponse

CODE_UNAUTHORIZED = 40101
CODE_MANAGER_REJECT = 40001
CODE_BAD_IMAGE = 40003
CODE_FORBIDDEN = 40301
CODE_NOT_FOUND = 40401
CODE_BAD_PROJECT = 47001
CODE_BAD_OBJECTS = 47002
CODE_BAD_REVIEW = 47003
CODE_BAD_METRICS = 47004


def error_response(code: int, message: str, status: int = 400) -> JSONResponse:
    return JSONResponse({"code": code, "message": message}, status_code=status)
