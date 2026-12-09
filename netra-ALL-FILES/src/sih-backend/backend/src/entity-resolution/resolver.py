from __future__ import annotations

from difflib import SequenceMatcher
from typing import Any

from src.normalization.normalizer import normalize_name


def score_match(candidate_a: str, candidate_b: str, *, reason: str = "exact") -> float:
    left, right = normalize_name(candidate_a), normalize_name(candidate_b)
    if not left or not right:
        return 0.0
    if left.casefold() == right.casefold():
        return 1.0
    if left.casefold() in right.casefold() or right.casefold() in left.casefold():
        return 0.75
    return round(SequenceMatcher(None, left.casefold(), right.casefold()).ratio(), 4)


def build_match_candidate(entity_a: str, entity_b: str, *, match_reason: str = "exact") -> dict[str, Any]:
    score = score_match(entity_a, entity_b, reason=match_reason)
    return {
        "entity_a": entity_a,
        "entity_b": entity_b,
        "match_score": score,
        "matching_reason": match_reason,
        "status": "pending",
    }
