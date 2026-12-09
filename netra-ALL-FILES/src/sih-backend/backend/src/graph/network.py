from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass
class GraphEdge:
    source: str
    target: str
    relationship: str
    strength: float
    confidence: float
    sources: list[str]


@dataclass
class GraphNode:
    id: str
    type: str
    label: str
    confidence: float
    source_count: int


def build_graph_response(nodes: list[GraphNode], edges: list[GraphEdge], *, depth: int = 2) -> dict[str, Any]:
    return {
        "nodes": [
            {"id": node.id, "type": node.type, "label": node.label, "confidence": node.confidence, "source_count": node.source_count}
            for node in nodes
        ],
        "edges": [
            {
                "source": edge.source,
                "target": edge.target,
                "relationship": edge.relationship,
                "strength": edge.strength,
                "confidence": edge.confidence,
                "sources": edge.sources,
            }
            for edge in edges
        ],
        "metadata": {
            "depth": depth,
            "total_nodes": len(nodes),
            "total_edges": len(edges),
        },
    }
