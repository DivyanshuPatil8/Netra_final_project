"""Conservative, evidence-preserving rule-based network indicators."""
from __future__ import annotations

from typing import Any


def detect_repeated_connections(relationships: list[dict[str, Any]], *, minimum: int = 2) -> list[dict[str, Any]]:
    if minimum < 2:
        raise ValueError("minimum must be at least 2")
    grouped: dict[tuple[str, str, str], list[dict[str, Any]]] = {}
    for relationship in relationships:
        if not all(relationship.get(field) for field in ("source_id", "source_entity_id", "target_entity_id", "relationship_type")):
            continue
        key = (str(relationship.get("source_entity_id")), str(relationship.get("target_entity_id")), str(relationship.get("relationship_type")))
        grouped.setdefault(key, []).append(relationship)
    patterns = []
    for (source, target, relation), evidence in grouped.items():
        if len(evidence) >= minimum:
            patterns.append({"pattern_type": "REPEATED_CONNECTION", "involved_entities": [source, target], "evidence": {"relationship_type": relation, "observations": len(evidence)}, "source_ids": sorted({item["source_id"] for item in evidence}), "confidence_score": min(1.0, len(evidence) / 10), "statement": "Indicator only; repeated records do not establish the nature or legality of a relationship."})
    return patterns
