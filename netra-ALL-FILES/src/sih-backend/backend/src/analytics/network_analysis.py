from __future__ import annotations

from collections import deque
from datetime import date, datetime
from typing import Any


def degree_centrality(graph: dict[str, list[str]]) -> dict[str, float]:
    nodes = set(graph) | {neighbor for neighbors in graph.values() for neighbor in neighbors}
    return {node: float(len(set(graph.get(node, [])))) for node in nodes}


def betweenness_centrality(graph: dict[str, list[str]]) -> dict[str, float]:
    """Brandes' algorithm for unweighted graphs (rather than a triangle heuristic)."""
    nodes = set(graph) | {neighbor for values in graph.values() for neighbor in values}
    centrality = dict.fromkeys(nodes, 0.0)
    for source in nodes:
        stack: list[str] = []
        predecessors = {node: [] for node in nodes}
        paths = dict.fromkeys(nodes, 0.0)
        paths[source] = 1.0
        distance = {source: 0}
        queue = deque([source])
        while queue:
            vertex = queue.popleft()
            stack.append(vertex)
            for neighbor in graph.get(vertex, []):
                if neighbor not in distance:
                    distance[neighbor] = distance[vertex] + 1
                    queue.append(neighbor)
                if distance.get(neighbor) == distance[vertex] + 1:
                    paths[neighbor] += paths[vertex]
                    predecessors[neighbor].append(vertex)
        dependency = dict.fromkeys(nodes, 0.0)
        while stack:
            vertex = stack.pop()
            for predecessor in predecessors[vertex]:
                dependency[predecessor] += (paths[predecessor] / paths[vertex]) * (1 + dependency[vertex])
            if vertex != source:
                centrality[vertex] += dependency[vertex]
    return {node: value / 2 for node, value in centrality.items()}


def community_detection(graph: dict[str, list[str]]) -> list[list[str]]:
    visited: set[str] = set()
    communities: list[list[str]] = []
    for node in graph:
        if node in visited:
            continue
        cluster: list[str] = []
        stack = [node]
        while stack:
            current = stack.pop()
            if current in visited:
                continue
            visited.add(current)
            cluster.append(current)
            stack.extend(neighbor for neighbor in graph.get(current, []) if neighbor not in visited)
        communities.append(cluster)
    return communities


def relationship_strength(evidence_count: int) -> float:
    if evidence_count < 0:
        raise ValueError("evidence_count cannot be negative")
    return min(1.0, evidence_count / 10.0)


def temporal_window_analysis(events: list[dict[str, Any]], start: str, end: str) -> list[dict[str, Any]]:
    start_date, end_date = _parse_date(start), _parse_date(end)
    if start_date > end_date:
        raise ValueError("start must be on or before end")
    filtered: list[dict[str, Any]] = []
    for event in events:
        value = event.get("event_date") or event.get("timestamp")
        if value is None:
            continue
        try:
            event_date = _parse_date(value)
        except (TypeError, ValueError):
            continue
        if start_date <= event_date <= end_date:
            filtered.append(event)
    return filtered


def _parse_date(value: Any) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return datetime.fromisoformat(str(value).replace("Z", "+00:00")).date()
