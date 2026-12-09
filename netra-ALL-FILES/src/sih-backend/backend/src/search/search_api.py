from __future__ import annotations

from typing import Any


class SearchAPI:
    def global_search(self, query: str, *, filters: dict[str, Any] | None = None) -> dict[str, Any]:
        filters = filters or {}
        return {
            "success": True,
            "query": query,
            "filters": filters,
            "results": [],
            "metadata": {"count": 0},
        }

    def entity_search(self, entity_type: str, entity_id: str) -> dict[str, Any]:
        return {
            "success": True,
            "entity_type": entity_type,
            "entity_id": entity_id,
            "entity": {"id": entity_id, "type": entity_type},
            "connected_entities": [],
            "source": "NCRB / public data",
        }

    def case_search(self, **kwargs: Any) -> dict[str, Any]:
        return {"success": True, "results": [], "filters": kwargs}
