from __future__ import annotations

from typing import Any


def ensure_provenance(record: dict[str, Any], *, source_id: str | None = None, data_class: str = "REAL_PUBLIC_DATA") -> dict[str, Any]:
    """Attach supplied provenance without fabricating a source or URL.

    Callers must create a data source first; records missing provenance are rejected
    by the importer rather than being silently attributed to a placeholder.
    """
    normalized = dict(record)
    if source_id:
        normalized["source_id"] = source_id
    normalized["data_class"] = data_class
    return normalized
