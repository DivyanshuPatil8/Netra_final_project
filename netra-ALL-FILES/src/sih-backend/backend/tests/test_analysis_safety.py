from __future__ import annotations

from src.ai.analysis_service import AIAnalysisService
from src.analytics.network_analysis import betweenness_centrality
from src.analytics.pattern_detection import detect_repeated_connections


def test_betweenness_identifies_bridge():
    result = betweenness_centrality({"a": ["b"], "b": ["a", "c"], "c": ["b"]})
    assert result["b"] > result["a"]


def test_repeated_connection_is_an_indicator_not_accusation():
    patterns = detect_repeated_connections([
        {"source_entity_id": "a", "target_entity_id": "b", "relationship_type": "PERSON_KNOWS_PERSON", "source_id": "one"},
        {"source_entity_id": "a", "target_entity_id": "b", "relationship_type": "PERSON_KNOWS_PERSON", "source_id": "two"},
    ])
    assert patterns[0]["pattern_type"] == "REPEATED_CONNECTION"
    assert "not establish" in patterns[0]["statement"]


def test_ai_refuses_to_summarize_without_provenance():
    response = AIAnalysisService().summarize_case({"case_number": "unverified"})
    assert response["fact"] == "UNKNOWN"
