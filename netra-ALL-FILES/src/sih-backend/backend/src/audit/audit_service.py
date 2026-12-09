from __future__ import annotations

from datetime import datetime, timezone
from typing import Any


class AuditService:
    def log(self, *, user_id: str | None, action: str, table_name: str | None = None, record_id: str | None = None, action_details: dict[str, Any] | None = None) -> dict[str, Any]:
        return {
            "user_id": user_id,
            "action": action,
            "table_name": table_name,
            "record_id": record_id,
            "action_details": action_details or {},
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
