from __future__ import annotations

from typing import Any


def success_response(data: Any, metadata: dict | None = None) -> dict:
    return {"success": True, "data": data, "metadata": metadata or {}}


def error_response(code: str, message: str, details: Any | None = None) -> dict:
    payload = {"success": False, "error": {"code": code, "message": message}}
    if details is not None:
        payload["error"]["details"] = details
    return payload
