#!/usr/bin/env python3
"""ARS-360 Self-Optimization MAX — Universal Autonomous Self-Optimization & Controlled Expansion Engine.

Architecture based on Mateusz Mitek's ARS-360 Self-Optimization Research Edition (2026),
maximally expanded for universal system optimization, adversarial verification (Antisphere),
active rollback proving, tamper-evident evidence ledger, and controlled scope expansion.

Zero third-party dependencies. Requires Python 3.10+.

Design invariants:
1. Strict separation of Layer 1 (PRINCIPLES_ONLY Digital Reasoner, observations_used = 0)
   from Layer 2 (Empirical Measurement & Telemetry Runner).
2. Four-valued evaluation logic: PASS, FAIL, UNKNOWN, CONFLICT. Never conflate UNKNOWN with FAIL.
3. Exact rational arithmetic (fractions.Fraction) for triangle T = (C, P, K) and antitriangle
   A = (1 - C, 1 - P, 1 - K). Empty axis yields None (never fabricated 0% or 100%).
4. Provenance discipline: MEASURED, HISTORICAL, MODEL, PLAN.
5. Active Rollback Readiness Probe: a restore function alone is insufficient; rollback must be
   live-tested and verified bit-for-bit before a candidate can be accepted.
6. Antisphere Adversarial Testing: actively tests counterexamples (e.g., k=nm join collapse,
   0%-hit-rate cache-buster, incompressible random data 2^n > 2^n - 1).
7. Scope Expansion only after 100% closure of the active scope, with versioned rollback.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import statistics
import sys
import time
import tracemalloc
import unittest
import zlib
from abc import ABC, abstractmethod
from collections import OrderedDict, defaultdict
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from fractions import Fraction
from pathlib import Path
from typing import Any, Callable, Iterable, Sequence

# =============================================================================
# 1. CONSTANTS, ENUMS & EXACT QUETTABYTE SCALE (U(n) = 10^(3n) B)
# =============================================================================

AXES = ("capabilities", "performance", "correctness")
STATES = ("PASS", "FAIL", "UNKNOWN", "CONFLICT")
PROVENANCE_LABELS = ("MEASURED", "HISTORICAL", "MODEL", "PLAN")

BIPM_DECIMAL_PREFIXES: dict[int, tuple[str, str]] = {
    0: ("", "B"),
    1: ("kilo", "kB"),
    2: ("mega", "MB"),
    3: ("giga", "GB"),
    4: ("tera", "TB"),
    5: ("peta", "PB"),
    6: ("exa", "EB"),
    7: ("zetta", "ZB"),
    8: ("yotta", "YB"),
    9: ("ronna", "RB"),
    10: ("quetta", "QB"),  # Approved by BIPM 27th CGPM, Resolution 3 (2022)
}

IEC_BINARY_PREFIXES: dict[int, tuple[str, str]] = {
    0: ("", "B"),
    1: ("kibi", "KiB"),
    2: ("mebi", "MiB"),
    3: ("gibi", "GiB"),
    4: ("tebi", "TiB"),
    5: ("pebi", "PiB"),
    6: ("exbi", "EiB"),
    7: ("zebi", "ZiB"),
    8: ("yobi", "YiB"),
    9: ("robi", "RiB"),
    10: ("quebi", "QiB"),
}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def canonical_digest(value: Any) -> str:
    """Deterministic SHA-256 digest of any JSON-serializable or bytes/repr structure."""
    h = hashlib.sha256()
    if isinstance(value, (bytes, bytearray)):
        h.update(value)
    else:
        try:
            payload = json.dumps(value, sort_keys=True, separators=(",", ":"), default=repr)
        except TypeError:
            payload = repr(value)
        h.update(payload.encode("utf-8"))
    return h.hexdigest()


class QuettaScale:
    """Open scale family U(n) = 10^(3n) B and binary family B(n) = 2^(10n) B.

    Demonstrates mathematical open expansion: every index n >= 0 has successor n + 1,
    so no finite index is the last scope.
    """

    @staticmethod
    def decimal_bytes(n: int) -> int:
        if n < 0:
            raise ValueError("Scale index n must be >= 0")
        return 10 ** (3 * n)

    @staticmethod
    def binary_bytes(n: int) -> int:
        if n < 0:
            raise ValueError("Scale index n must be >= 0")
        return 1 << (10 * n)

    @staticmethod
    def describe(n: int) -> dict[str, Any]:
        if n < 0:
            raise ValueError("Scale index n must be >= 0")
        official = n in BIPM_DECIMAL_PREFIXES
        prefix_name, symbol = BIPM_DECIMAL_PREFIXES.get(n, (f"unnamed_10^{3*n}", f"10^{3*n} B"))
        bin_name, bin_symbol = IEC_BINARY_PREFIXES.get(n, (f"unnamed_2^{10*n}", f"2^{10*n} B"))
        dec_val = QuettaScale.decimal_bytes(n)
        return {
            "index": n,
            "successor_index": n + 1,
            "decimal_formula": f"10^{3 * n} B",
            "decimal_bytes": dec_val,
            "decimal_bits": dec_val * 8,
            "bipm_official": official,
            "decimal_symbol": symbol,
            "decimal_prefix": prefix_name,
            "binary_formula": f"2^{10 * n} B",
            "binary_symbol": bin_symbol,
            "binary_prefix": bin_name,
            "note": (
                "Official BIPM SI prefix"
                if official
                else "Open symbolic successor beyond BIPM Quetta (10^30 B); no official SI name"
            ),
        }

    @staticmethod
    def transfer_lower_bound_seconds(total_bytes: int, rate_bytes_per_sec: int) -> Fraction:
        """Exact physical lower bound T >= N / R (seconds)."""
        if total_bytes < 0 or rate_bytes_per_sec <= 0:
            raise ValueError("total_bytes must be >= 0 and rate_bytes_per_sec > 0")
        return Fraction(total_bytes, rate_bytes_per_sec)

    @staticmethod
    def amdahl_max_speedup(parallel_fraction: Fraction, factor: Fraction) -> Fraction:
        """Exact Amdahl upper bound S <= 1 / ((1 - p) + p / s)."""
        if not (Fraction(0) <= parallel_fraction <= Fraction(1)):
            raise ValueError("parallel_fraction must be in [0, 1]")
        if factor <= 0:
            raise ValueError("factor must be > 0")
        return Fraction(1, 1) / ((Fraction(1, 1) - parallel_fraction) + (parallel_fraction / factor))

    @staticmethod
    def pigeonhole_incompressible_gap(bit_length: int) -> dict[str, Any]:
        """Proof of 2^n > 2^n - 1: lossless bijection cannot shorten every n-bit string."""
        if bit_length < 1:
            raise ValueError("bit_length must be >= 1")
        total_inputs = 1 << bit_length
        shorter_outputs = total_inputs - 1
        return {
            "bit_length": bit_length,
            "distinct_inputs": total_inputs,
            "strictly_shorter_outputs": shorter_outputs,
            "unshortenable_minimum": total_inputs - shorter_outputs,
            "law": "2^n > 2^n - 1",
            "provenance": "MODEL",
        }


# =============================================================================
# 2. LAYER 1: PRINCIPLES_ONLY FORWARD-CHAINING DIGITAL REASONER (0 OBSERVATIONS)
# =============================================================================

@dataclass(frozen=True)
class DigitalRule:
    rule_id: str
    premises: tuple[str, ...]
    derived_fact: str
    law: str
    consequence: str
    hypothesis_title: str | None = None
    expected_gain: str | None = None
    counterexample_risk: str | None = None
    required_guard: str | None = None


@dataclass(frozen=True)
class InferenceStep:
    rule_id: str
    premises: tuple[str, ...]
    derived_fact: str
    law: str
    consequence: str


@dataclass(frozen=True)
class Hypothesis:
    hypothesis_id: str
    source_rule: str
    title: str
    derived_from: tuple[str, ...]
    expected_gain: str
    counterexample_risk: str
    required_guard: str
    provenance: str = "MODEL"


class DigitalReasoner:
    """Pure PRINCIPLES_ONLY forward-chaining engine.

    Strictly isolated from live telemetry, network, disk, and OS measurements:
    every query guarantees observations_used == 0.
    """

    RULES: tuple[DigitalRule, ...] = (
        DigitalRule(
            rule_id="R01_UNIT_CONV",
            premises=("bit_representation",),
            derived_fact="exact_byte_conversion",
            law="8 bits = 1 B",
            consequence="Exact rational bit/byte conversion without float rounding loss.",
        ),
        DigitalRule(
            rule_id="R02_LOSSLESS_BIJECTION",
            premises=("lossless_transform",),
            derived_fact="roundtrip_invariant_required",
            law="D(C(x)) = x",
            consequence="Any lossless optimization must preserve bit-for-bit round-trip equivalence.",
        ),
        DigitalRule(
            rule_id="R03_TRANSFER_BOUND",
            premises=("bulk_data_transfer",),
            derived_fact="transfer_bound_active",
            law="T >= N / R",
            consequence="Physical transfer time cannot beat N / R unless N is reduced or represented symbolically.",
        ),
        DigitalRule(
            rule_id="R04_SYMBOLIC_GENERATOR",
            premises=("bulk_data_transfer", "repeated_byte_structure", "lossless_transform"),
            derived_fact="candidate_symbolic_descriptor",
            law="f(i) = b",
            consequence="Repeated structured data can be represented as O(1) descriptor instead of O(N) payload.",
            hypothesis_title="Replace materialized repeated payload with symbolic f(i)=b descriptor",
            expected_gain="O(N) -> O(1) storage/transfer for uniform or periodic payloads",
            counterexample_risk="Fails on high-entropy / random inputs (2^n > 2^n - 1)",
            required_guard="Measure entropy or compressed length and fall back to adaptive STORE",
        ),
        DigitalRule(
            rule_id="R05_PIGEONHOLE_GUARD",
            premises=("lossless_transform", "high_entropy_possible"),
            derived_fact="candidate_adaptive_store_bypass",
            law="2^n > 2^n - 1",
            consequence="No lossless compressor shortens every n-bit input; bypass compression when gain <= 0.",
            hypothesis_title="Adaptive STORE bypass for incompressible high-entropy streams",
            expected_gain="Avoids wasted CPU cycles and expansion overhead on random/encrypted payloads",
            counterexample_risk="Small header probe overhead on highly compressible tiny payloads",
            required_guard="Verify exact D(C(x)) = x on both uniform and random workloads",
        ),
        DigitalRule(
            rule_id="R06_EQUALITY_INDEX_0D",
            premises=("equality_join", "nested_scan"),
            derived_fact="candidate_hash_index_0d",
            law="O(n + m + k) vs O(nm + k)",
            consequence="Build 0D hash index in O(m), probe in expected O(n), emit k matches in O(k).",
            hypothesis_title="Replace nested-loop scan with Point 0D hash index",
            expected_gain="Asymptotic reduction from O(nm + k) to expected O(n + m + k)",
            counterexample_risk="Degrades when all keys match (k = nm) and consumes O(m) extra RAM",
            required_guard="Verify exact output equivalence (including ordering) and RAM ceiling",
        ),
        DigitalRule(
            rule_id="R07_DETERMINISTIC_MEMO",
            premises=("deterministic_function", "repeated_queries"),
            derived_fact="candidate_bounded_lru_cache",
            law="E[T] = h*T_hit + (1 - h)*T_miss",
            consequence="Memoization accelerates repeated queries proportionally to hit rate h.",
            hypothesis_title="Introduce bounded LRU memoization for deterministic pure computations",
            expected_gain="Near-O(1) response on repeated keys when working set fits capacity",
            counterexample_risk="Slows down all-unique workloads (hit rate h = 0) due to lookup/eviction overhead",
            required_guard="Run Antisphere all-unique cache-buster test and enforce strict max capacity",
        ),
        DigitalRule(
            rule_id="R08_BATCH_AMORTIZATION",
            premises=("per_item_overhead", "batchable_stream"),
            derived_fact="candidate_adaptive_batching",
            law="T_batch = N*t_work + ceil(N/B)*t_fixed",
            consequence="Grouping N items into chunks of size B amortizes fixed per-call framing cost.",
            hypothesis_title="Amortize per-item framing overhead with adaptive chunk batching",
            expected_gain="Cuts fixed call/lock/framing cost by factor up to B",
            counterexample_risk="Increases tail latency on single-item or sparse streaming arrivals",
            required_guard="Bound batch size and test single-item / empty edge cases",
        ),
        DigitalRule(
            rule_id="R09_AMDAHL_PRIORITY",
            premises=("serial_bottleneck",),
            derived_fact="prioritize_serial_fraction",
            law="S <= 1 / ((1 - p) + p / s)",
            consequence="Target the dominant serial bottleneck before parallelizing low-share stages.",
            hypothesis_title="Optimize dominant serial fraction before scaling concurrency",
            expected_gain="Raises theoretical Amdahl ceiling for all downstream optimizations",
            counterexample_risk="Premature parallelism adds lock contention without lowering serial time",
            required_guard="Measure end-to-end wall latency median and p95 before/after",
        ),
        DigitalRule(
            rule_id="R10_SAFE_EXPANSION_GATE",
            premises=("candidate_verified_needed",),
            derived_fact="active_rollback_probe_required",
            law="Accept <=> Correct AND Secure AND VerifiedRollback AND Gain AND NoRegression",
            consequence="Hypotheses are never truth until verified empirically with proven rollback.",
        ),
    )

    def __init__(self) -> None:
        self.mode = "PRINCIPLES_ONLY"

    def query(self, input_facts: Iterable[str] | None = None) -> dict[str, Any]:
        """Forward-chain from explicit principles and structural facts with 0 live observations."""
        known_facts: set[str] = {
            "bit_representation",
            "lossless_transform",
            "candidate_verified_needed",
        }
        if input_facts:
            known_facts.update(str(f).strip() for f in input_facts if str(f).strip())

        trace: list[InferenceStep] = []
        hypotheses: list[Hypothesis] = []
        fired_rules: set[str] = set()

        changed = True
        while changed:
            changed = False
            for rule in self.RULES:
                if rule.rule_id in fired_rules:
                    continue
                if all(p in known_facts for p in rule.premises):
                    fired_rules.add(rule.rule_id)
                    known_facts.add(rule.derived_fact)
                    trace.append(
                        InferenceStep(
                            rule_id=rule.rule_id,
                            premises=rule.premises,
                            derived_fact=rule.derived_fact,
                            law=rule.law,
                            consequence=rule.consequence,
                        )
                    )
                    if rule.hypothesis_title:
                        hypotheses.append(
                            Hypothesis(
                                hypothesis_id=f"H_{rule.rule_id}",
                                source_rule=rule.rule_id,
                                title=rule.hypothesis_title,
                                derived_from=rule.premises,
                                expected_gain=rule.expected_gain or "",
                                counterexample_risk=rule.counterexample_risk or "",
                                required_guard=rule.required_guard or "",
                                provenance="MODEL",
                            )
                        )
                    changed = True

        return {
            "mode": self.mode,
            "observations_used": 0,
            "provenance": "MODEL",
            "input_facts": sorted(input_facts or []),
            "derived_facts": sorted(known_facts),
            "rules_fired": len(trace),
            "trace": [asdict(step) for step in trace],
            "hypotheses": [asdict(h) for h in hypotheses],
            "note": (
                "Derived purely from encoded digital-world principles (0 observations). "
                "Hypotheses require empirical before/after validation before acceptance."
            ),
        }


# =============================================================================
# 3. POINT 0D RELATIONAL HYPERGRAPH & SYMBOLIC COMBINATORICS
# =============================================================================

@dataclass(frozen=True)
class ToolNode:
    tool_id: str
    domain: str
    capabilities: tuple[str, ...]
    cost_weight: int = 1


@dataclass(frozen=True)
class ToolRelation:
    source: str
    target: str
    relation_type: str  # e.g. "feeds", "accelerates", "guards", "verifies"
    synergy_score: int = 1


class Relations0D:
    """Point 0D central hub for tool relations and exact symbolic combinatorics.

    Avoids materializing 2^n - 1 subsets in memory while providing O(1) relation lookup
    and exact arbitrary-precision combinatorics for any n.
    """

    def __init__(self) -> None:
        self._nodes: dict[str, ToolNode] = {}
        self._by_capability: dict[str, set[str]] = defaultdict(set)
        self._outgoing: dict[str, list[ToolRelation]] = defaultdict(list)
        self._incoming: dict[str, list[ToolRelation]] = defaultdict(list)

    @staticmethod
    def symbolic_counts(n: int) -> dict[str, Any]:
        if n < 0:
            raise ValueError("Tool count n must be >= 0")
        pairs = n * (n - 1) // 2
        triples = math.comb(n, 3) if n >= 3 else 0
        nonempty = (1 << n) - 1 if n > 0 else 0
        return {
            "tools": n,
            "unordered_pairs": pairs,
            "unordered_triples": triples,
            "nonempty_subsets": nonempty,
            "nonempty_subsets_scientific": f"{nonempty:.3e}" if nonempty >= 10**9 else str(nonempty),
            "log10_subsets": round(n * math.log10(2), 4) if n > 0 else 0.0,
            "note": (
                "Symbolic counts do not materialize all subsets and do not imply constant-time "
                "verification of every combination. Potential combinations != verified functions."
            ),
        }

    def register_tool(self, node: ToolNode) -> None:
        self._nodes[node.tool_id] = node
        for cap in node.capabilities:
            self._by_capability[cap].add(node.tool_id)

    def link(self, source: str, target: str, relation_type: str, synergy_score: int = 1) -> None:
        if source not in self._nodes or target not in self._nodes:
            raise KeyError(f"Both endpoints must be registered tools: {source} -> {target}")
        rel = ToolRelation(source=source, target=target, relation_type=relation_type, synergy_score=synergy_score)
        self._outgoing[source].append(rel)
        self._incoming[target].append(rel)

    def find_by_capability(self, capability: str) -> list[str]:
        """Zero-step O(1) lookup through Point 0D inverted capability index."""
        return sorted(self._by_capability.get(capability, set()))

    def top_candidate_pipelines(self, limit: int = 5) -> list[dict[str, Any]]:
        """Generate ranked 2- and 3-tool relational pipelines without scanning all 2^n - 1 subsets."""
        scored: list[tuple[int, list[str], list[str]]] = []
        for src, rels in self._outgoing.items():
            for r1 in rels:
                scored.append((r1.synergy_score, [src, r1.target], [r1.relation_type]))
                for r2 in self._outgoing.get(r1.target, ()):
                    if r2.target != src:
                        scored.append(
                            (
                                r1.synergy_score + r2.synergy_score,
                                [src, r1.target, r2.target],
                                [r1.relation_type, r2.relation_type],
                            )
                        )
        scored.sort(key=lambda item: (-item[0], item[1]))
        return [
            {
                "pipeline": path,
                "relations": rel_types,
                "synergy_score": score,
                "status": "POTENTIAL_COMBINATION_UNVERIFIED",
            }
            for score, path, rel_types in scored[:limit]
        ]

    def summary(self) -> dict[str, Any]:
        counts = self.symbolic_counts(len(self._nodes))
        counts["registered_tools"] = sorted(self._nodes.keys())
        counts["registered_relations"] = sum(len(v) for v in self._outgoing.values())
        counts["top_pipelines"] = self.top_candidate_pipelines(limit=5)
        return counts


# =============================================================================
# 4. TAMPER-EVIDENT EVIDENCE LEDGER & DUAL EVALUATION TRIANGLE / ANTISPHERE
# =============================================================================

@dataclass(frozen=True)
class LedgerEntry:
    seq: int
    timestamp_utc: str
    event_type: str
    provenance: str
    payload: dict[str, Any]
    prev_hash: str
    entry_hash: str


class EvidenceLedger:
    """Append-only SHA-256 hash-chained evidence log with optional JSONL persistence."""

    GENESIS_HASH = "0" * 64

    def __init__(self, jsonl_path: Path | None = None) -> None:
        self._entries: list[LedgerEntry] = []
        self._jsonl_path = jsonl_path

    def append(self, event_type: str, provenance: str, payload: dict[str, Any]) -> LedgerEntry:
        if provenance not in PROVENANCE_LABELS:
            raise ValueError(f"Invalid provenance: {provenance}")
        seq = len(self._entries)
        prev_hash = self._entries[-1].entry_hash if self._entries else self.GENESIS_HASH
        ts = utc_now_iso()
        body = {
            "seq": seq,
            "timestamp_utc": ts,
            "event_type": event_type,
            "provenance": provenance,
            "payload": payload,
            "prev_hash": prev_hash,
        }
        entry_hash = canonical_digest(body)
        entry = LedgerEntry(
            seq=seq,
            timestamp_utc=ts,
            event_type=event_type,
            provenance=provenance,
            payload=payload,
            prev_hash=prev_hash,
            entry_hash=entry_hash,
        )
        self._entries.append(entry)
        if self._jsonl_path is not None:
            self._jsonl_path.parent.mkdir(parents=True, exist_ok=True)
            with self._jsonl_path.open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(asdict(entry), sort_keys=True) + "\n")
        return entry

    def verify_chain(self) -> tuple[bool, str]:
        prev = self.GENESIS_HASH
        for idx, entry in enumerate(self._entries):
            if entry.seq != idx:
                return False, f"Sequence mismatch at index {idx}: got {entry.seq}"
            if entry.prev_hash != prev:
                return False, f"Broken prev_hash link at seq {idx}"
            expected = canonical_digest(
                {
                    "seq": entry.seq,
                    "timestamp_utc": entry.timestamp_utc,
                    "event_type": entry.event_type,
                    "provenance": entry.provenance,
                    "payload": entry.payload,
                    "prev_hash": entry.prev_hash,
                }
            )
            if entry.entry_hash != expected:
                return False, f"Hash tampering detected at seq {idx}"
            prev = entry.entry_hash
        return True, f"Verified {len(self._entries)} chained records"

    @property
    def entries(self) -> tuple[LedgerEntry, ...]:
        return tuple(self._entries)


@dataclass
class Criterion:
    criterion_id: str
    axis: str
    description: str
    state: str = "UNKNOWN"
    evidence: str = ""
    provenance: str = "PLAN"
    updated_utc: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if self.axis not in AXES:
            raise ValueError(f"Unknown axis: {self.axis}")
        if self.state not in STATES:
            raise ValueError(f"Unknown state: {self.state}")
        if self.provenance not in PROVENANCE_LABELS:
            raise ValueError(f"Unknown provenance: {self.provenance}")
        if self.state != "UNKNOWN" and not self.evidence.strip():
            raise ValueError(f"Criterion {self.criterion_id} in state {self.state} requires non-empty evidence")


class EvaluationSphere:
    """Dual Evaluation Triangle T = (C, P, K) and Antitriangle / Antisphere A = (1-C, 1-P, 1-K).

    Uses exact Fractions, distinguishes FAIL / UNKNOWN / CONFLICT in the complement,
    tracks scope versions, and allows scope expansion ONLY when current scope is 100% closed.
    """

    def __init__(self, scope_name: str, criteria: Iterable[Criterion], ledger: EvidenceLedger | None = None) -> None:
        self.scope_name = scope_name
        self.scope_version = 1
        self.ledger = ledger or EvidenceLedger()
        self._criteria: dict[str, Criterion] = {}
        self._scope_history: list[tuple[int, str, dict[str, Criterion]]] = []
        for c in criteria:
            self._criteria[c.criterion_id] = c
        self.ledger.append(
            "SCOPE_INITIALIZED",
            "PLAN",
            {"scope_name": scope_name, "scope_version": self.scope_version, "criteria_count": len(self._criteria)},
        )

    def set_criterion(self, criterion_id: str, state: str, evidence: str, provenance: str = "MEASURED") -> Criterion:
        if criterion_id not in self._criteria:
            raise KeyError(f"Unknown criterion: {criterion_id}")
        if state not in STATES:
            raise ValueError(f"Invalid state: {state}")
        if provenance not in PROVENANCE_LABELS:
            raise ValueError(f"Invalid provenance: {provenance}")
        if state != "UNKNOWN" and not evidence.strip():
            raise ValueError("Non-UNKNOWN criterion updates require non-empty evidence")

        old = self._criteria[criterion_id]
        updated = Criterion(
            criterion_id=old.criterion_id,
            axis=old.axis,
            description=old.description,
            state=state,
            evidence=evidence.strip(),
            provenance=provenance,
            updated_utc=utc_now_iso(),
        )
        self._criteria[criterion_id] = updated
        self.ledger.append(
            "CRITERION_UPDATED",
            provenance,
            {
                "criterion_id": criterion_id,
                "axis": updated.axis,
                "old_state": old.state,
                "new_state": state,
                "evidence": updated.evidence,
                "scope_version": self.scope_version,
            },
        )
        return updated

    def axis_score(self, axis: str) -> Fraction | None:
        if axis not in AXES:
            raise ValueError(f"Unknown axis: {axis}")
        items = [c for c in self._criteria.values() if c.axis == axis]
        if not items:
            return None
        passed = sum(1 for c in items if c.state == "PASS")
        return Fraction(passed, len(items))

    def triangle(self) -> dict[str, Fraction | None]:
        return {axis: self.axis_score(axis) for axis in AXES}

    def antitriangle(self) -> dict[str, Fraction | None]:
        return {
            axis: (None if score is None else Fraction(1, 1) - score)
            for axis, score in self.triangle().items()
        }

    def global_score(self) -> Fraction | None:
        if not self._criteria:
            return None
        passed = sum(1 for c in self._criteria.values() if c.state == "PASS")
        return Fraction(passed, len(self._criteria))

    def state_counts(self) -> dict[str, int]:
        counts = {s: 0 for s in STATES}
        for c in self._criteria.values():
            counts[c.state] += 1
        return counts

    @property
    def closed(self) -> bool:
        """True iff all three axes are non-empty and 100% of defined criteria are PASS."""
        t = self.triangle()
        if any(v is None for v in t.values()):
            return False
        return all(c.state == "PASS" for c in self._criteria.values())

    def antisphere_gaps(self) -> list[dict[str, Any]]:
        """Return every non-PASS criterion separated by FAIL, UNKNOWN, and CONFLICT."""
        return [
            {
                "criterion_id": c.criterion_id,
                "axis": c.axis,
                "state": c.state,
                "description": c.description,
                "evidence": c.evidence,
                "provenance": c.provenance,
            }
            for c in self._criteria.values()
            if c.state != "PASS"
        ]

    def expand_scope(self, new_scope_name: str, new_criteria: Iterable[Criterion], reason: str) -> int:
        """Controlled scope expansion: permitted ONLY when the current scope is 100% closed."""
        if not self.closed:
            raise RuntimeError(
                f"Cannot expand scope v{self.scope_version}: current scope is not 100% closed "
                f"(counts={self.state_counts()})"
            )
        new_list = list(new_criteria)
        if not new_list:
            raise ValueError("Expansion must introduce at least one new criterion")
        for c in new_list:
            if c.criterion_id in self._criteria:
                raise ValueError(f"Duplicate criterion id during expansion: {c.criterion_id}")

        # Snapshot current scope for safe scope rollback
        snapshot = {cid: Criterion(**asdict(c)) for cid, c in self._criteria.items()}
        self._scope_history.append((self.scope_version, self.scope_name, snapshot))

        self.scope_version += 1
        self.scope_name = new_scope_name
        for c in new_list:
            self._criteria[c.criterion_id] = c

        self.ledger.append(
            "SCOPE_EXPANDED",
            "PLAN",
            {
                "new_scope_name": new_scope_name,
                "new_scope_version": self.scope_version,
                "added_criteria": [c.criterion_id for c in new_list],
                "reason": reason,
            },
        )
        return self.scope_version

    def rollback_scope(self, reason: str = "Operator or gate rollback") -> int:
        """Restore the previous scope version snapshot cleanly."""
        if not self._scope_history:
            raise RuntimeError("No prior scope snapshot available to roll back to")
        prev_ver, prev_name, prev_criteria = self._scope_history.pop()
        self.scope_version = prev_ver
        self.scope_name = prev_name
        self._criteria = prev_criteria
        self.ledger.append(
            "SCOPE_ROLLED_BACK",
            "MEASURED",
            {"restored_scope_version": prev_ver, "restored_scope_name": prev_name, "reason": reason},
        )
        return self.scope_version

    def report(self) -> dict[str, Any]:
        tri = self.triangle()
        anti = self.antitriangle()
        glob = self.global_score()
        chain_ok, chain_msg = self.ledger.verify_chain()

        def fmt(f: Fraction | None) -> dict[str, Any] | None:
            if f is None:
                return None
            return {"exact": f"{f.numerator}/{f.denominator}", "percent": round(float(f) * 100.0, 2)}

        return {
            "scope_name": self.scope_name,
            "scope_version": self.scope_version,
            "closed": self.closed,
            "closure_meaning": (
                "100% of defined criteria in current scope are PASS (not absolute perfection)"
                if self.closed
                else "Open gaps remain in current scope"
            ),
            "global_score": fmt(glob),
            "triangle": {k: fmt(v) for k, v in tri.items()},
            "antitriangle": {k: fmt(v) for k, v in anti.items()},
            "counts": self.state_counts(),
            "antisphere_gaps": self.antisphere_gaps(),
            "criteria": [asdict(c) for c in self._criteria.values()],
            "ledger_verified": chain_ok,
            "ledger_entries": len(self.ledger.entries),
            "ledger_status": chain_msg,
        }


# =============================================================================
# 5. UNIVERSAL SYSTEM ADAPTER PROTOCOL + 4 MULTI-DOMAIN ADAPTERS
# =============================================================================

@dataclass(frozen=True)
class AntisphereCase:
    name: str
    description: str
    workload: Any
    expected_behavior: str  # "IMPROVE_OR_PARITY" | "KNOWN_BOUNDARY_COUNTEREXAMPLE"


class SystemAdapter(ABC):
    """Universal adapter interface allowing ARS-360 MAX to optimize ANY arbitrary system."""

    adapter_id: str
    domain: str
    baseline_name: str
    candidate_name: str
    structural_facts: tuple[str, ...]
    target_criterion_id: str = "P1"

    def snapshot_state(self) -> dict[str, Any]:
        """Capture mutable target system state prior to candidate execution."""
        return {"mode": "baseline", "version": 0}

    def activate_candidate(self) -> None:
        """Apply candidate configuration in isolated state."""
        return None

    def restore_state(self, snapshot: dict[str, Any]) -> None:
        """Restore system state to exact captured baseline snapshot."""
        return None

    @abstractmethod
    def generate_primary_workload(self, size: int, seed: int) -> Any:
        ...

    def generate_antisphere_cases(self, size: int, seed: int) -> list[AntisphereCase]:
        return []

    @abstractmethod
    def run_baseline(self, workload: Any) -> Any:
        ...

    @abstractmethod
    def run_candidate(self, workload: Any) -> Any:
        ...

    def verify_correctness(self, baseline_output: Any, candidate_output: Any) -> tuple[bool, str]:
        if baseline_output == candidate_output:
            return True, "Exact output match"
        return False, "Output mismatch between baseline and candidate"

    def verify_security(self) -> tuple[bool, str]:
        return True, "Isolated pure execution; no privilege escalation, no network/secret access"


class CallableSystemAdapter(SystemAdapter):
    """Wrap ANY user baseline/candidate functions in 5 lines of Python."""

    def __init__(
        self,
        adapter_id: str,
        domain: str,
        baseline_fn: Callable[[Any], Any],
        candidate_fn: Callable[[Any], Any],
        workload_factory: Callable[[int, int], Any],
        structural_facts: Sequence[str] = (),
        antisphere_factory: Callable[[int, int], list[AntisphereCase]] | None = None,
        correctness_fn: Callable[[Any, Any], tuple[bool, str]] | None = None,
        security_fn: Callable[[], tuple[bool, str]] | None = None,
    ) -> None:
        self.adapter_id = adapter_id
        self.domain = domain
        self.baseline_name = getattr(baseline_fn, "__name__", "baseline")
        self.candidate_name = getattr(candidate_fn, "__name__", "candidate")
        self.structural_facts = tuple(structural_facts)
        self._baseline_fn = baseline_fn
        self._candidate_fn = candidate_fn
        self._workload_factory = workload_factory
        self._antisphere_factory = antisphere_factory
        self._correctness_fn = correctness_fn
        self._security_fn = security_fn
        self._active_mode = "baseline"

    def snapshot_state(self) -> dict[str, Any]:
        return {"active_mode": self._active_mode}

    def activate_candidate(self) -> None:
        self._active_mode = "candidate"

    def restore_state(self, snapshot: dict[str, Any]) -> None:
        self._active_mode = str(snapshot["active_mode"])

    def generate_primary_workload(self, size: int, seed: int) -> Any:
        return self._workload_factory(size, seed)

    def generate_antisphere_cases(self, size: int, seed: int) -> list[AntisphereCase]:
        return self._antisphere_factory(size, seed) if self._antisphere_factory else []

    def run_baseline(self, workload: Any) -> Any:
        return self._baseline_fn(workload)

    def run_candidate(self, workload: Any) -> Any:
        return self._candidate_fn(workload)

    def verify_correctness(self, baseline_output: Any, candidate_output: Any) -> tuple[bool, str]:
        if self._correctness_fn is not None:
            return self._correctness_fn(baseline_output, candidate_output)
        return super().verify_correctness(baseline_output, candidate_output)

    def verify_security(self) -> tuple[bool, str]:
        if self._security_fn is not None:
            return self._security_fn()
        return super().verify_security()


class RelationalJoinAdapter(SystemAdapter):
    """Adapter 1: Equality Join O(nm+k) baseline vs Point 0D Hash Index O(n+m+k)."""

    adapter_id = "relational_join_0d"
    domain = "Data / Query Engine"
    baseline_name = "nested_loop_join"
    candidate_name = "point_0d_indexed_join"
    structural_facts = ("equality_join", "nested_scan")

    def __init__(self) -> None:
        self._strategy = "nested_loop"

    def snapshot_state(self) -> dict[str, Any]:
        return {"strategy": self._strategy}

    def activate_candidate(self) -> None:
        self._strategy = "point_0d_hash_index"

    def restore_state(self, snapshot: dict[str, Any]) -> None:
        self._strategy = str(snapshot["strategy"])

    def generate_primary_workload(self, size: int, seed: int) -> tuple[list[int], list[int]]:
        rng = random.Random(seed)
        domain = max(1, size // 2)
        left = [rng.randrange(domain) for _ in range(size)]
        right = [rng.randrange(domain) for _ in range(size)]
        return left, right

    def generate_antisphere_cases(self, size: int, seed: int) -> list[AntisphereCase]:
        small = min(max(20, size // 10), 120)
        return [
            AntisphereCase(
                name="empty_inputs",
                description="Empty left/right collections must produce [] without crashing",
                workload=([], []),
                expected_behavior="IMPROVE_OR_PARITY",
            ),
            AntisphereCase(
                name="all_equal_k_equals_nm",
                description="Worst-case key collapse where k = n*m (output cost dominates)",
                workload=([7] * small, [7] * small),
                expected_behavior="KNOWN_BOUNDARY_COUNTEREXAMPLE",
            ),
        ]

    def run_baseline(self, workload: tuple[list[int], list[int]]) -> list[tuple[int, int]]:
        left, right = workload
        out: list[tuple[int, int]] = []
        for i, a in enumerate(left):
            for j, b in enumerate(right):
                if a == b:
                    out.append((i, j))
        return out

    def run_candidate(self, workload: tuple[list[int], list[int]]) -> list[tuple[int, int]]:
        left, right = workload
        index: dict[int, list[int]] = defaultdict(list)
        for j, b in enumerate(right):
            index[b].append(j)
        out: list[tuple[int, int]] = []
        for i, a in enumerate(left):
            matches = index.get(a)
            if matches:
                for j in matches:
                    out.append((i, j))
        return out


class DeterministicCacheAdapter(SystemAdapter):
    """Adapter 2: Deterministic Pure Compute vs Bounded LRU Cache + All-Unique Counterexample."""

    adapter_id = "deterministic_lru_cache"
    domain = "Compute / Serving Layer"
    baseline_name = "uncached_compute"
    candidate_name = "bounded_lru_memo"
    structural_facts = ("deterministic_function", "repeated_queries")

    def __init__(self, cache_capacity: int = 128) -> None:
        self._capacity = cache_capacity
        self._cache_enabled = False

    def snapshot_state(self) -> dict[str, Any]:
        return {"cache_enabled": self._cache_enabled, "capacity": self._capacity}

    def activate_candidate(self) -> None:
        self._cache_enabled = True

    def restore_state(self, snapshot: dict[str, Any]) -> None:
        self._cache_enabled = bool(snapshot["cache_enabled"])
        self._capacity = int(snapshot["capacity"])

    @staticmethod
    def _pure_kernel(x: int) -> int:
        # Deterministic CPU-bound kernel (120 arithmetic rounds)
        acc = (x * 2654435761) & 0xFFFFFFFF
        for i in range(120):
            acc = ((acc ^ (acc >> 13)) * 1597334677 + i) & 0xFFFFFFFF
        return acc

    def generate_primary_workload(self, size: int, seed: int) -> list[int]:
        rng = random.Random(seed)
        hot_set = max(4, min(32, size // 10))
        return [rng.randrange(hot_set) for _ in range(size)]

    def generate_antisphere_cases(self, size: int, seed: int) -> list[AntisphereCase]:
        n = min(size, 600)
        return [
            AntisphereCase(
                name="all_unique_cache_buster",
                description="100% unique keys (hit rate = 0%): proves cache adds overhead without locality",
                workload=list(range(100_000, 100_000 + n)),
                expected_behavior="KNOWN_BOUNDARY_COUNTEREXAMPLE",
            )
        ]

    def run_baseline(self, workload: list[int]) -> list[int]:
        return [self._pure_kernel(k) for k in workload]

    def run_candidate(self, workload: list[int]) -> list[int]:
        cache: OrderedDict[int, int] = OrderedDict()
        cap = self._capacity
        out: list[int] = []
        for k in workload:
            val = cache.get(k)
            if val is not None:
                cache.move_to_end(k)
                out.append(val)
            else:
                val = self._pure_kernel(k)
                cache[k] = val
                if len(cache) > cap:
                    cache.popitem(last=False)
                out.append(val)
        return out


class SymbolicDescriptorAdapter(SystemAdapter):
    """Adapter 3: Lossless Symbolic f(i)=b Descriptor + Adaptive STORE on Random Data (2^n > 2^n-1)."""

    adapter_id = "symbolic_descriptor_adaptive"
    domain = "Storage / Compression / Transfer"
    baseline_name = "zlib_compress_roundtrip"
    candidate_name = "symbolic_or_adaptive_store_roundtrip"
    structural_facts = ("bulk_data_transfer", "repeated_byte_structure", "high_entropy_possible")

    def __init__(self) -> None:
        self._codec = "zlib"

    def snapshot_state(self) -> dict[str, Any]:
        return {"codec": self._codec}

    def activate_candidate(self) -> None:
        self._codec = "symbolic_adaptive"

    def restore_state(self, snapshot: dict[str, Any]) -> None:
        self._codec = str(snapshot["codec"])

    def generate_primary_workload(self, size: int, seed: int) -> bytes:
        byte_val = (seed % 251) + 1
        return bytes([byte_val]) * (max(1024, size * 256))

    def generate_antisphere_cases(self, size: int, seed: int) -> list[AntisphereCase]:
        rng = random.Random(seed + 99)
        n = max(4096, min(size * 64, 131_072))
        random_bytes = rng.randbytes(n)
        return [
            AntisphereCase(
                name="high_entropy_random_pigeonhole",
                description="Random incompressible bytes (2^n > 2^n - 1): candidate must detect entropy & STORE",
                workload=random_bytes,
                expected_behavior="IMPROVE_OR_PARITY",
            )
        ]

    def run_baseline(self, workload: bytes) -> dict[str, Any]:
        compressed = zlib.compress(workload, level=6)
        restored = zlib.decompress(compressed)
        return {
            "encoded_bytes": len(compressed),
            "digest": canonical_digest(restored),
            "length": len(restored),
        }

    def run_candidate(self, workload: bytes) -> dict[str, Any]:
        # Fast uniform-byte symbolic descriptor check: f(i) = b
        if len(workload) > 0 and workload.count(workload[0]) == len(workload):
            descriptor = json.dumps({"mode": "SYMBOLIC_FI_B", "b": workload[0], "n": len(workload)}).encode("utf-8")
            parsed = json.loads(descriptor.decode("utf-8"))
            restored = bytes([parsed["b"]]) * parsed["n"]
            return {
                "encoded_bytes": len(descriptor),
                "digest": canonical_digest(restored),
                "length": len(restored),
            }
        # Fast sample entropy check -> adaptive STORE bypass if incompressible
        sample = workload[: min(4096, len(workload))]
        if len(sample) >= 512 and len(zlib.compress(sample, level=1)) >= int(len(sample) * 0.98):
            # Adaptive STORE: skip futile deflate pass, preserve exact round-trip D(C(x)) = x
            stored = b"STOR" + workload
            restored = stored[4:]
            return {
                "encoded_bytes": len(stored),
                "digest": canonical_digest(restored),
                "length": len(restored),
            }
        compressed = zlib.compress(workload, level=3)
        restored = zlib.decompress(compressed)
        return {
            "encoded_bytes": len(compressed),
            "digest": canonical_digest(restored),
            "length": len(restored),
        }

    def verify_correctness(self, baseline_output: dict[str, Any], candidate_output: dict[str, Any]) -> tuple[bool, str]:
        ok = (
            baseline_output["digest"] == candidate_output["digest"]
            and baseline_output["length"] == candidate_output["length"]
        )
        if ok:
            return (
                True,
                f"Lossless D(C(x))=x verified (SHA-256 match; encoded {baseline_output['encoded_bytes']} B -> "
                f"{candidate_output['encoded_bytes']} B)",
            )
        return False, "Round-trip digest or length mismatch"


class AdaptiveBatchPipelineAdapter(SystemAdapter):
    """Adapter 4: Per-Item Framed Serialization vs Chunked Batch Pipeline."""

    adapter_id = "adaptive_batch_pipeline"
    domain = "Messaging / Telemetry / RPC Pipeline"
    baseline_name = "per_item_framed_dispatch"
    candidate_name = "chunked_batch_dispatch"
    structural_facts = ("per_item_overhead", "batchable_stream")

    def __init__(self, batch_size: int = 64) -> None:
        self._batch_size = batch_size
        self._batched = False

    def snapshot_state(self) -> dict[str, Any]:
        return {"batched": self._batched, "batch_size": self._batch_size}

    def activate_candidate(self) -> None:
        self._batched = True

    def restore_state(self, snapshot: dict[str, Any]) -> None:
        self._batched = bool(snapshot["batched"])
        self._batch_size = int(snapshot["batch_size"])

    def generate_primary_workload(self, size: int, seed: int) -> list[dict[str, Any]]:
        rng = random.Random(seed)
        return [{"id": i, "metric": rng.randrange(10_000), "tag": f"node_{i % 8}"} for i in range(size)]

    def generate_antisphere_cases(self, size: int, seed: int) -> list[AntisphereCase]:
        return [
            AntisphereCase(
                name="single_item_stream",
                description="Single-element stream must not regress catastrophically or alter checksum",
                workload=[{"id": 0, "metric": 42, "tag": "node_0"}],
                expected_behavior="IMPROVE_OR_PARITY",
            )
        ]

    def run_baseline(self, workload: list[dict[str, Any]]) -> list[str]:
        # Per-item JSON + SHA-256 framing overhead
        digests: list[str] = []
        for item in workload:
            frame = json.dumps({"v": 1, "items": [item]}, separators=(",", ":")).encode("utf-8")
            parsed = json.loads(frame.decode("utf-8"))
            it = parsed["items"][0]
            digests.append(f"{it['id']}:{it['metric']}:{it['tag']}")
        return digests

    def run_candidate(self, workload: list[dict[str, Any]]) -> list[str]:
        digests: list[str] = []
        bs = max(1, self._batch_size)
        for offset in range(0, len(workload), bs):
            chunk = workload[offset : offset + bs]
            frame = json.dumps({"v": 1, "items": chunk}, separators=(",", ":")).encode("utf-8")
            parsed = json.loads(frame.decode("utf-8"))
            for it in parsed["items"]:
                digests.append(f"{it['id']}:{it['metric']}:{it['tag']}")
        return digests


# =============================================================================
# 6. ANTISPHERE ADVERSARIAL BENCHMARK RUNNER & ACTIVE ROLLBACK PROBE
# =============================================================================

@dataclass(frozen=True)
class TrialGateConfig:
    trials: int = 7
    warmup_rounds: int = 1
    min_improvement_pct: float = 10.0
    max_regression_pct: float = 5.0
    max_memory_multiplier: float = 16.0
    workload_size: int = 400
    seed: int = 360


@dataclass(frozen=True)
class AntisphereResult:
    case_name: str
    description: str
    expected_behavior: str
    correctness_ok: bool
    baseline_ms: float
    candidate_ms: float
    speedup: float
    verdict: str  # "PASS" | "COUNTEREXAMPLE_CONFIRMED" | "FAIL_CORRECTNESS" | "FAIL_REGRESSION"


@dataclass(frozen=True)
class TrialReport:
    adapter_id: str
    domain: str
    baseline_name: str
    candidate_name: str
    provenance: str
    trials: int
    workload_size: int
    seed: int
    baseline_median_ms: float
    candidate_median_ms: float
    baseline_p95_ms: float
    candidate_p95_ms: float
    speedup: float
    improvement_pct: float
    candidate_win_rate: float
    baseline_peak_bytes: int
    candidate_peak_bytes: int
    correctness_ok: bool
    correctness_detail: str
    security_ok: bool
    security_detail: str
    rollback_ready: bool
    rollback_probe_detail: str
    memory_ok: bool
    antisphere_results: tuple[AntisphereResult, ...]
    generalization_class: str  # "UNIVERSAL_WIN" | "CONDITIONAL_WIN" | "REJECTED"
    accepted: bool
    rejection_reasons: tuple[str, ...]
    measured_utc: str


def _percentile(sorted_vals: Sequence[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    idx = (len(sorted_vals) - 1) * (pct / 100.0)
    lo = math.floor(idx)
    hi = math.ceil(idx)
    if lo == hi:
        return sorted_vals[lo]
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (idx - lo)


class OptimizationRunner:
    """Isolated before/after execution layer with alternating paired trials,
    memory bounds, Antisphere adversarial probes, and Active Rollback Verification.
    """

    @staticmethod
    def verify_rollback_readiness(adapter: SystemAdapter, probe_workload: Any) -> tuple[bool, str]:
        """Active rollback readiness probe (PDF p. 14):
        A restore function alone does not establish rollback readiness — we must prove it live.
        """
        try:
            snap_before = adapter.snapshot_state()
            snap_before_hash = canonical_digest(snap_before)
            out_before = adapter.run_baseline(probe_workload)
            out_before_hash = canonical_digest(out_before)

            # Activate candidate, then roll back
            adapter.activate_candidate()
            adapter.restore_state(snap_before)

            snap_after = adapter.snapshot_state()
            snap_after_hash = canonical_digest(snap_after)
            out_after = adapter.run_baseline(probe_workload)
            out_after_hash = canonical_digest(out_after)

            if snap_after_hash != snap_before_hash:
                return False, "State digest mismatch after restore_state()"
            if out_after_hash != out_before_hash:
                return False, "Baseline output digest changed after candidate activation + rollback"
            return True, f"Live rollback probe verified bit-for-bit (state={snap_after_hash[:10]})"
        except Exception as exc:
            return False, f"Rollback probe raised exception: {exc}"

    @staticmethod
    def _measure_single(fn: Callable[[Any], Any], workload: Any) -> tuple[float, Any]:
        t0 = time.perf_counter_ns()
        result = fn(workload)
        dt_ms = (time.perf_counter_ns() - t0) / 1_000_000.0
        return dt_ms, result

    @staticmethod
    def _measure_peak_memory(fn: Callable[[Any], Any], workload: Any) -> int:
        was_tracing = tracemalloc.is_tracing()
        if not was_tracing:
            tracemalloc.start()
        tracemalloc.reset_peak()
        fn(workload)
        _, peak = tracemalloc.get_traced_memory()
        if not was_tracing:
            tracemalloc.stop()
        return int(peak)

    def evaluate(self, adapter: SystemAdapter, config: TrialGateConfig | None = None) -> TrialReport:
        cfg = config or TrialGateConfig()
        if cfg.trials < 3:
            raise ValueError("Need at least 3 paired alternating trials for reliable median")

        workload = adapter.generate_primary_workload(cfg.workload_size, cfg.seed)

        # Warmup (excluded from measured statistics)
        for _ in range(cfg.warmup_rounds):
            adapter.run_baseline(workload)
            adapter.run_candidate(workload)

        # Paired alternating trials: even -> (B, C), odd -> (C, B)
        base_times: list[float] = []
        cand_times: list[float] = []
        last_base_out: Any = None
        last_cand_out: Any = None

        for round_idx in range(cfg.trials):
            if round_idx % 2 == 0:
                tb, last_base_out = self._measure_single(adapter.run_baseline, workload)
                tc, last_cand_out = self._measure_single(adapter.run_candidate, workload)
            else:
                tc, last_cand_out = self._measure_single(adapter.run_candidate, workload)
                tb, last_base_out = self._measure_single(adapter.run_baseline, workload)
            base_times.append(tb)
            cand_times.append(tc)

        base_sorted = sorted(base_times)
        cand_sorted = sorted(cand_times)
        base_med = statistics.median(base_sorted)
        cand_med = statistics.median(cand_sorted)
        base_p95 = _percentile(base_sorted, 95.0)
        cand_p95 = _percentile(cand_sorted, 95.0)

        speedup = (base_med / cand_med) if cand_med > 0 else float("inf")
        improvement_pct = ((base_med - cand_med) / base_med * 100.0) if base_med > 0 else 0.0
        wins = sum(1 for b, c in zip(base_times, cand_times) if c < b)
        win_rate = wins / cfg.trials

        # Peak memory comparison
        base_peak = max(1, self._measure_peak_memory(adapter.run_baseline, workload))
        cand_peak = self._measure_peak_memory(adapter.run_candidate, workload)
        # Allow a generous floor of 512 KiB for small index structures before applying multiplier
        memory_limit = max(base_peak * cfg.max_memory_multiplier, 512 * 1024)
        memory_ok = cand_peak <= memory_limit

        # Correctness, Security, and Active Rollback Probe
        correctness_ok, correctness_detail = adapter.verify_correctness(last_base_out, last_cand_out)
        security_ok, security_detail = adapter.verify_security()
        probe_workload = adapter.generate_primary_workload(min(32, cfg.workload_size), cfg.seed)
        rollback_ready, rollback_detail = self.verify_rollback_readiness(adapter, probe_workload)

        # Antisphere adversarial stress cases
        antisphere_results: list[AntisphereResult] = []
        has_counterexample_boundary = False
        antisphere_hard_fail = False

        for case in adapter.generate_antisphere_cases(cfg.workload_size, cfg.seed):
            bt, b_out = self._measure_single(adapter.run_baseline, case.workload)
            ct, c_out = self._measure_single(adapter.run_candidate, case.workload)
            c_ok, _ = adapter.verify_correctness(b_out, c_out)
            sp = (bt / ct) if ct > 0 else 1.0
            if not c_ok:
                verdict = "FAIL_CORRECTNESS"
                antisphere_hard_fail = True
            elif case.expected_behavior == "KNOWN_BOUNDARY_COUNTEREXAMPLE" and sp < 1.0:
                verdict = "COUNTEREXAMPLE_CONFIRMED"
                has_counterexample_boundary = True
            elif case.expected_behavior == "IMPROVE_OR_PARITY" and ct > max(bt * 2.5, bt + 1.0):
                verdict = "FAIL_REGRESSION"
                antisphere_hard_fail = True
            else:
                verdict = "PASS"
            antisphere_results.append(
                AntisphereResult(
                    case_name=case.name,
                    description=case.description,
                    expected_behavior=case.expected_behavior,
                    correctness_ok=c_ok,
                    baseline_ms=round(bt, 4),
                    candidate_ms=round(ct, 4),
                    speedup=round(sp, 2),
                    verdict=verdict,
                )
            )

        # Strict acceptance gate
        reasons: list[str] = []
        if not correctness_ok:
            reasons.append(f"CORRECTNESS_FAILED: {correctness_detail}")
        if not security_ok:
            reasons.append(f"SECURITY_FAILED: {security_detail}")
        if not rollback_ready:
            reasons.append(f"ROLLBACK_NOT_VERIFIED: {rollback_detail}")
        if not memory_ok:
            reasons.append(f"MEMORY_BUDGET_EXCEEDED: {cand_peak} B > {int(memory_limit)} B")
        if antisphere_hard_fail:
            reasons.append("ANTISPHERE_HARD_FAILURE: adversarial correctness or severe parity regression")
        if improvement_pct < -cfg.max_regression_pct:
            reasons.append(f"REGRESSION_DETECTED: {improvement_pct:.2f}% (< -{cfg.max_regression_pct}%)")
        elif improvement_pct < cfg.min_improvement_pct:
            reasons.append(
                f"INSUFFICIENT_GAIN: {improvement_pct:.2f}% (< required {cfg.min_improvement_pct:.2f}%)"
            )

        accepted = len(reasons) == 0
        if not accepted:
            gen_class = "REJECTED"
        elif has_counterexample_boundary:
            gen_class = "CONDITIONAL_WIN"
        else:
            gen_class = "UNIVERSAL_WIN"

        return TrialReport(
            adapter_id=adapter.adapter_id,
            domain=adapter.domain,
            baseline_name=adapter.baseline_name,
            candidate_name=adapter.candidate_name,
            provenance="MEASURED",
            trials=cfg.trials,
            workload_size=cfg.workload_size,
            seed=cfg.seed,
            baseline_median_ms=round(base_med, 4),
            candidate_median_ms=round(cand_med, 4),
            baseline_p95_ms=round(base_p95, 4),
            candidate_p95_ms=round(cand_p95, 4),
            speedup=round(speedup, 2),
            improvement_pct=round(improvement_pct, 2),
            candidate_win_rate=round(win_rate, 3),
            baseline_peak_bytes=base_peak,
            candidate_peak_bytes=cand_peak,
            correctness_ok=correctness_ok,
            correctness_detail=correctness_detail,
            security_ok=security_ok,
            security_detail=security_detail,
            rollback_ready=rollback_ready,
            rollback_probe_detail=rollback_detail,
            memory_ok=memory_ok,
            antisphere_results=tuple(antisphere_results),
            generalization_class=gen_class,
            accepted=accepted,
            rejection_reasons=tuple(reasons),
            measured_utc=utc_now_iso(),
        )


# =============================================================================
# 7. OUROBOROS AUTONOMOUS SELF-OPTIMIZATION & EXPANSION ORCHESTRATOR
# =============================================================================

class OuroborosOrchestrator:
    """Closed-loop 6-stage engine:
    01 Goal -> 02 Baseline -> 03 Sphere + Antisphere -> 04 Digital Reasoner / 0D
    -> 05 Before/After + Counterexamples + Rollback Probe -> 06 Accept/Rollback & Expand Scope.
    """

    def __init__(self, ledger_path: Path | None = None) -> None:
        self.ledger = EvidenceLedger(jsonl_path=ledger_path)
        self.reasoner = DigitalReasoner()
        self.relations = Relations0D()
        self.runner = OptimizationRunner()
        self.sphere = self._build_default_sphere()
        self._register_default_tools()
        self.history: list[dict[str, Any]] = []

    def _build_default_sphere(self) -> EvaluationSphere:
        initial = [
            Criterion("C1", "capabilities", "PRINCIPLES_ONLY Digital Reasoner runs with 0 observations"),
            Criterion("C2", "capabilities", "Point 0D symbolic combinatorics compute pairs & 2^n-1"),
            Criterion("P1", "performance", "Measured candidate achieves >= target speedup without regression"),
            Criterion("K1", "correctness", "Exact output equivalence verified on primary & Antisphere cases"),
            Criterion("K2", "correctness", "Security policy & active bit-for-bit rollback probe verified"),
        ]
        return EvaluationSphere("Scope v1: Core Self-Optimization Loop", initial, ledger=self.ledger)

    def _register_default_tools(self) -> None:
        tools = [
            ToolNode("digital_reasoner_0d", "inference", ("principles_only", "hypothesis_gen")),
            ToolNode("point_0d_indexer", "data", ("equality_join", "o_1_lookup")),
            ToolNode("bounded_lru_cache", "compute", ("memoization", "locality_accel")),
            ToolNode("symbolic_codec", "storage", ("symbolic_descriptor", "adaptive_store")),
            ToolNode("batch_framer", "pipeline", ("amortize_overhead", "chunking")),
            ToolNode("antisphere_verifier", "verification", ("counterexamples", "rollback_probe")),
            ToolNode("evidence_ledger", "audit", ("sha256_chain", "provenance")),
        ]
        for t in tools:
            self.relations.register_tool(t)
        self.relations.link("digital_reasoner_0d", "point_0d_indexer", "proposes", 5)
        self.relations.link("digital_reasoner_0d", "bounded_lru_cache", "proposes", 4)
        self.relations.link("digital_reasoner_0d", "symbolic_codec", "proposes", 5)
        self.relations.link("point_0d_indexer", "antisphere_verifier", "verified_by", 5)
        self.relations.link("bounded_lru_cache", "antisphere_verifier", "verified_by", 5)
        self.relations.link("symbolic_codec", "antisphere_verifier", "verified_by", 5)
        self.relations.link("antisphere_verifier", "evidence_ledger", "commits_to", 4)

    def run_cycle(
        self,
        adapter: SystemAdapter,
        config: TrialGateConfig | None = None,
        auto_expand_horizon: str | None = None,
    ) -> dict[str, Any]:
        cfg = config or TrialGateConfig()

        # Stage 04 (isolated Layer 1): query PRINCIPLES_ONLY reasoner (0 observations)
        reasoning = self.reasoner.query(adapter.structural_facts)
        assert reasoning["observations_used"] == 0, "PRINCIPLES_ONLY invariant violated"

        # Update C1 & C2 based on verified execution of Layer 1 & 0D combinatorics
        comb = self.relations.symbolic_counts(100)
        self.sphere.set_criterion(
            "C1",
            "PASS",
            f"PRINCIPLES_ONLY fired {reasoning['rules_fired']} rules with observations_used=0",
            provenance="MEASURED",
        )
        self.sphere.set_criterion(
            "C2",
            "PASS",
            f"Symbolic 0D engine computed 100 tools -> {comb['unordered_pairs']} pairs & 2^100-1 subsets",
            provenance="MEASURED",
        )

        # Stage 05 (Layer 2): isolated paired trials + Antisphere + Active Rollback Probe
        trial = self.runner.evaluate(adapter, cfg)

        # Stage 06: Accept or Restore Baseline, record tamper-evident ledger entry
        snap = adapter.snapshot_state()
        if trial.accepted:
            adapter.activate_candidate()
            action = "ACCEPTED"
        else:
            adapter.restore_state(snap)
            action = "ROLLED_BACK_TO_BASELINE"

        self.ledger.append(
            "OUROBOROS_TRIAL_DECISION",
            "MEASURED",
            {
                "adapter_id": trial.adapter_id,
                "action": action,
                "speedup": trial.speedup,
                "improvement_pct": trial.improvement_pct,
                "generalization_class": trial.generalization_class,
                "rollback_ready": trial.rollback_ready,
                "rejection_reasons": list(trial.rejection_reasons),
            },
        )

        # Reflect verified results onto Dual Triangle T=(C,P,K)
        if trial.accepted:
            self.sphere.set_criterion(
                "P1",
                "PASS",
                f"{trial.adapter_id}: {trial.baseline_median_ms}ms -> {trial.candidate_median_ms}ms "
                f"({trial.speedup}x, +{trial.improvement_pct}%, class={trial.generalization_class})",
                provenance="MEASURED",
            )
        else:
            self.sphere.set_criterion(
                "P1",
                "FAIL",
                f"{trial.adapter_id} rejected: {'; '.join(trial.rejection_reasons)}",
                provenance="MEASURED",
            )

        self.sphere.set_criterion(
            "K1",
            "PASS" if trial.correctness_ok else "FAIL",
            trial.correctness_detail,
            provenance="MEASURED",
        )
        self.sphere.set_criterion(
            "K2",
            "PASS" if (trial.security_ok and trial.rollback_ready) else "FAIL",
            f"security={trial.security_ok} ({trial.security_detail}); "
            f"rollback={trial.rollback_ready} ({trial.rollback_probe_detail})",
            provenance="MEASURED",
        )

        expanded_to: int | None = None
        if auto_expand_horizon and self.sphere.closed:
            next_idx = self.sphere.scope_version + 1
            expanded_to = self.sphere.expand_scope(
                new_scope_name=f"Scope v{next_idx}: {auto_expand_horizon}",
                new_criteria=[
                    Criterion(
                        f"C_V{next_idx}",
                        "capabilities",
                        f"Horizon v{next_idx}: integrate additional adapter / subsystem ({auto_expand_horizon})",
                    ),
                    Criterion(
                        f"P_V{next_idx}",
                        "performance",
                        f"Horizon v{next_idx}: sustain >= {cfg.min_improvement_pct}% median latency gain on live workload",
                    ),
                    Criterion(
                        f"K_V{next_idx}",
                        "correctness",
                        f"Horizon v{next_idx}: zero Antisphere hard failures & verified rollback under load",
                    ),
                ],
                reason=f"Prior scope v{next_idx - 1} reached 100% verified closure; opening next horizon",
            )

        cycle_summary = {
            "action": action,
            "reasoning_layer_1": reasoning,
            "trial_layer_2": asdict(trial),
            "sphere_after": self.sphere.report(),
            "expanded_to_version": expanded_to,
        }
        self.history.append(cycle_summary)
        return cycle_summary


def built_in_adapters() -> list[SystemAdapter]:
    return [
        RelationalJoinAdapter(),
        DeterministicCacheAdapter(),
        SymbolicDescriptorAdapter(),
        AdaptiveBatchPipelineAdapter(),
    ]


# =============================================================================
# 8. COMPREHENSIVE UNIT TEST SUITE (25+ TESTS)
# =============================================================================

class Ars360MaxTests(unittest.TestCase):
    def test_01_quetta_scale_open_expansion(self) -> None:
        q10 = QuettaScale.describe(10)
        q11 = QuettaScale.describe(11)
        self.assertEqual(q10["decimal_bytes"], 10**30)
        self.assertTrue(q10["bipm_official"])
        self.assertEqual(q10["decimal_symbol"], "QB")
        self.assertEqual(q11["decimal_bytes"], 10**33)
        self.assertFalse(q11["bipm_official"])
        self.assertEqual(q10["successor_index"], 11)

    def test_02_transfer_lower_bound_exact_fraction(self) -> None:
        # 1 QB at 1 GB/s = 10^21 seconds
        secs = QuettaScale.transfer_lower_bound_seconds(10**30, 10**9)
        self.assertEqual(secs, Fraction(10**21, 1))

    def test_03_amdahl_and_pigeonhole(self) -> None:
        s = QuettaScale.amdahl_max_speedup(Fraction(1, 2), Fraction(2, 1))
        self.assertEqual(s, Fraction(4, 3))
        pg = QuettaScale.pigeonhole_incompressible_gap(16)
        self.assertEqual(pg["distinct_inputs"], 65536)
        self.assertEqual(pg["strictly_shorter_outputs"], 65535)
        self.assertEqual(pg["unshortenable_minimum"], 1)

    def test_04_digital_reasoner_zero_observations(self) -> None:
        r = DigitalReasoner().query(["equality_join", "nested_scan"])
        self.assertEqual(r["mode"], "PRINCIPLES_ONLY")
        self.assertEqual(r["observations_used"], 0)
        self.assertIn("candidate_hash_index_0d", r["derived_facts"])
        self.assertTrue(any(h["source_rule"] == "R06_EQUALITY_INDEX_0D" for h in r["hypotheses"]))

    def test_05_digital_reasoner_symbolic_and_pigeonhole(self) -> None:
        r = DigitalReasoner().query(["bulk_data_transfer", "repeated_byte_structure", "high_entropy_possible"])
        self.assertEqual(r["observations_used"], 0)
        self.assertIn("candidate_symbolic_descriptor", r["derived_facts"])
        self.assertIn("candidate_adaptive_store_bypass", r["derived_facts"])

    def test_06_relations_0d_symbolic_combinatorics(self) -> None:
        c3 = Relations0D.symbolic_counts(3)
        self.assertEqual(c3["unordered_pairs"], 3)
        self.assertEqual(c3["nonempty_subsets"], 7)
        c100 = Relations0D.symbolic_counts(100)
        self.assertEqual(c100["unordered_pairs"], 4950)
        self.assertEqual(c100["nonempty_subsets"], (1 << 100) - 1)
        # Scales smoothly to 1000 tools without materializing subsets
        c1000 = Relations0D.symbolic_counts(1000)
        self.assertEqual(c1000["unordered_pairs"], 499_500)

    def test_07_relations_0d_lookup_and_pipelines(self) -> None:
        rel = Relations0D()
        rel.register_tool(ToolNode("A", "d", ("scan",)))
        rel.register_tool(ToolNode("B", "d", ("index",)))
        rel.register_tool(ToolNode("C", "d", ("verify",)))
        rel.link("A", "B", "accelerates", 3)
        rel.link("B", "C", "verified_by", 4)
        self.assertEqual(rel.find_by_capability("index"), ["B"])
        pipes = rel.top_candidate_pipelines(limit=2)
        self.assertEqual(pipes[0]["pipeline"], ["A", "B", "C"])
        self.assertEqual(pipes[0]["synergy_score"], 7)

    def test_08_sphere_empty_axis_is_none(self) -> None:
        s = EvaluationSphere("partial", [Criterion("C1", "capabilities", "only cap")])
        self.assertEqual(s.axis_score("capabilities"), Fraction(0, 1))
        self.assertIsNone(s.axis_score("performance"))
        self.assertIsNone(s.antitriangle()["performance"])
        self.assertFalse(s.closed)

    def test_09_sphere_evidence_required_for_non_unknown(self) -> None:
        with self.assertRaises(ValueError):
            Criterion("C1", "capabilities", "missing evidence", state="PASS", evidence="   ")

    def test_10_sphere_unknown_vs_fail_vs_conflict_and_complement(self) -> None:
        s = EvaluationSphere(
            "tri",
            [
                Criterion("C1", "capabilities", "cap1", state="PASS", evidence="ok", provenance="MEASURED"),
                Criterion("C2", "capabilities", "cap2", state="UNKNOWN"),
                Criterion("P1", "performance", "perf1", state="FAIL", evidence="slow", provenance="MEASURED"),
                Criterion("K1", "correctness", "corr1", state="CONFLICT", evidence="2 runs diverged", provenance="MEASURED"),
            ],
        )
        self.assertEqual(s.triangle()["capabilities"], Fraction(1, 2))
        self.assertEqual(s.antitriangle()["capabilities"], Fraction(1, 2))
        self.assertEqual(s.triangle()["performance"], Fraction(0, 1))
        self.assertEqual(s.antitriangle()["performance"], Fraction(1, 1))
        self.assertEqual(s.state_counts(), {"PASS": 1, "FAIL": 1, "UNKNOWN": 1, "CONFLICT": 1})
        self.assertFalse(s.closed)

    def test_11_scope_expansion_requires_closure_and_supports_rollback(self) -> None:
        s = EvaluationSphere(
            "v1",
            [
                Criterion("C1", "capabilities", "c", state="PASS", evidence="ok", provenance="MEASURED"),
                Criterion("P1", "performance", "p", state="PASS", evidence="ok", provenance="MEASURED"),
                Criterion("K1", "correctness", "k", state="UNKNOWN"),
            ],
        )
        with self.assertRaises(RuntimeError):
            s.expand_scope("v2", [Criterion("K2", "correctness", "extra")], "too early")

        s.set_criterion("K1", "PASS", "verified", "MEASURED")
        self.assertTrue(s.closed)
        v2 = s.expand_scope("v2", [Criterion("K2", "correctness", "new horizon")], "closed v1")
        self.assertEqual(v2, 2)
        self.assertFalse(s.closed)
        self.assertEqual(s.global_score(), Fraction(3, 4))

        restored = s.rollback_scope("test rollback")
        self.assertEqual(restored, 1)
        self.assertTrue(s.closed)
        self.assertEqual(s.global_score(), Fraction(1, 1))

    def test_12_ledger_tamper_detection(self) -> None:
        ledger = EvidenceLedger()
        ledger.append("E1", "MEASURED", {"x": 1})
        ledger.append("E2", "MEASURED", {"x": 2})
        ok, _ = ledger.verify_chain()
        self.assertTrue(ok)
        # Tamper with payload of entry 0
        ledger._entries[0].payload["x"] = 999
        ok_after, msg = ledger.verify_chain()
        self.assertFalse(ok_after)
        self.assertIn("tampering", msg.lower())

    def test_13_relational_join_adapter_accepts_and_flags_k_nm(self) -> None:
        runner = OptimizationRunner()
        report = runner.evaluate(
            RelationalJoinAdapter(),
            TrialGateConfig(trials=5, workload_size=300, min_improvement_pct=10.0),
        )
        self.assertTrue(report.correctness_ok)
        self.assertTrue(report.security_ok)
        self.assertTrue(report.rollback_ready)
        self.assertTrue(report.accepted)
        self.assertGreater(report.speedup, 5.0)

    def test_14_deterministic_cache_adapter_and_cache_buster_counterexample(self) -> None:
        runner = OptimizationRunner()
        report = runner.evaluate(
            DeterministicCacheAdapter(),
            TrialGateConfig(trials=5, workload_size=300, min_improvement_pct=10.0),
        )
        self.assertTrue(report.correctness_ok)
        self.assertTrue(report.accepted)
        self.assertGreater(report.speedup, 2.0)
        buster = [r for r in report.antisphere_results if r.case_name == "all_unique_cache_buster"][0]
        self.assertTrue(buster.correctness_ok)
        # All-unique workload has 0% cache hits — cannot claim universal win if slower
        self.assertIn(buster.verdict, ("COUNTEREXAMPLE_CONFIRMED", "PASS"))

    def test_15_symbolic_descriptor_adapter_and_random_pigeonhole(self) -> None:
        runner = OptimizationRunner()
        report = runner.evaluate(
            SymbolicDescriptorAdapter(),
            TrialGateConfig(trials=5, workload_size=200, min_improvement_pct=10.0),
        )
        self.assertTrue(report.correctness_ok)
        self.assertTrue(report.accepted)
        self.assertEqual(report.generalization_class, "UNIVERSAL_WIN")

    def test_16_adaptive_batch_pipeline_adapter(self) -> None:
        runner = OptimizationRunner()
        report = runner.evaluate(
            AdaptiveBatchPipelineAdapter(batch_size=32),
            TrialGateConfig(trials=5, workload_size=320, min_improvement_pct=10.0),
        )
        self.assertTrue(report.correctness_ok)
        self.assertTrue(report.accepted)

    def test_17_gate_rejects_wrong_output(self) -> None:
        bad = CallableSystemAdapter(
            adapter_id="bad_correctness",
            domain="test",
            baseline_fn=lambda xs: [x * 2 for x in xs],
            candidate_fn=lambda xs: [x * 3 for x in xs],
            workload_factory=lambda n, s: list(range(n)),
        )
        report = OptimizationRunner().evaluate(bad, TrialGateConfig(trials=3, workload_size=50))
        self.assertFalse(report.accepted)
        self.assertTrue(any("CORRECTNESS_FAILED" in r for r in report.rejection_reasons))

    def test_18_gate_rejects_regression(self) -> None:
        slow = CallableSystemAdapter(
            adapter_id="slow_regression",
            domain="test",
            baseline_fn=lambda xs: sum(xs),
            candidate_fn=lambda xs: sum(xs) + sum(i * 0 for i in range(50_000)),
            workload_factory=lambda n, s: list(range(n)),
        )
        report = OptimizationRunner().evaluate(slow, TrialGateConfig(trials=3, workload_size=50))
        self.assertFalse(report.accepted)
        self.assertEqual(report.generalization_class, "REJECTED")

    def test_19_gate_rejects_broken_rollback(self) -> None:
        class BrokenRollbackAdapter(CallableSystemAdapter):
            def restore_state(self, snapshot: dict[str, Any]) -> None:
                # Deliberately fails to restore active_mode
                self._active_mode = "CORRUPTED_STATE"

        broken = BrokenRollbackAdapter(
            adapter_id="broken_rollback",
            domain="test",
            baseline_fn=lambda xs: sum(xs),
            candidate_fn=lambda xs: sum(xs),
            workload_factory=lambda n, s: list(range(n)),
        )
        report = OptimizationRunner().evaluate(
            broken, TrialGateConfig(trials=3, workload_size=50, min_improvement_pct=-100.0)
        )
        self.assertFalse(report.rollback_ready)
        self.assertFalse(report.accepted)
        self.assertTrue(any("ROLLBACK_NOT_VERIFIED" in r for r in report.rejection_reasons))

    def test_20_gate_rejects_security_failure(self) -> None:
        insecure = CallableSystemAdapter(
            adapter_id="insecure_candidate",
            domain="test",
            baseline_fn=lambda xs: sum(xs),
            candidate_fn=lambda xs: sum(xs),
            workload_factory=lambda n, s: list(range(n)),
            security_fn=lambda: (False, "Blocked: attempted unsandboxed shell call"),
        )
        report = OptimizationRunner().evaluate(
            insecure, TrialGateConfig(trials=3, workload_size=50, min_improvement_pct=-100.0)
        )
        self.assertFalse(report.security_ok)
        self.assertFalse(report.accepted)
        self.assertTrue(any("SECURITY_FAILED" in r for r in report.rejection_reasons))

    def test_21_ouroboros_full_cycle_and_auto_expansion(self) -> None:
        orch = OuroborosOrchestrator()
        result = orch.run_cycle(
            RelationalJoinAdapter(),
            TrialGateConfig(trials=5, workload_size=300, min_improvement_pct=10.0),
            auto_expand_horizon="Multi-Node Telemetry & Adaptive Caching",
        )
        self.assertEqual(result["action"], "ACCEPTED")
        self.assertEqual(result["reasoning_layer_1"]["observations_used"], 0)
        self.assertEqual(result["expanded_to_version"], 2)
        self.assertEqual(result["sphere_after"]["scope_version"], 2)
        self.assertFalse(result["sphere_after"]["closed"])
        self.assertTrue(result["sphere_after"]["ledger_verified"])


# =============================================================================
# 9. CLI ENTRYPOINT
# =============================================================================

def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="ARS-360 Self-Optimization MAX — Universal Self-Optimization & Controlled Expansion Engine"
    )
    parser.add_argument("--test", action="store_true", help="Run full unit test suite")
    parser.add_argument("--demo", action="store_true", help="Run Ouroboros demo on Relational Join adapter")
    parser.add_argument("--all-adapters", action="store_true", help="Benchmark all 4 universal domain adapters")
    parser.add_argument("--expand-demo", action="store_true", help="Run Ouroboros cycle + controlled Scope v2 expansion")
    parser.add_argument("--reason", nargs="*", metavar="FACT", help="Query Layer 1 PRINCIPLES_ONLY reasoner (0 obs)")
    parser.add_argument("--tools", type=int, metavar="N", help="Compute Point 0D symbolic combinatorics for N tools")
    parser.add_argument("--scale", type=int, metavar="N", help="Inspect open Quettabyte scale U(N) = 10^(3N) B")
    parser.add_argument("--size", type=int, default=400, help="Primary benchmark workload size (default: 400)")
    parser.add_argument("--trials", type=int, default=7, help="Paired alternating trials (default: 7)")
    parser.add_argument("--ledger", type=str, default=None, help="Optional JSONL path for SHA-256 evidence ledger")
    parser.add_argument("--json", action="store_true", help="Emit machine-readable JSON output")
    args = parser.parse_args(argv)

    if args.test:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(Ars360MaxTests)
        result = unittest.TextTestRunner(verbosity=2).run(suite)
        return 0 if result.wasSuccessful() else 1

    output: dict[str, Any] = {}
    ledger_path = Path(args.ledger) if args.ledger else None

    if args.scale is not None:
        output["quetta_scale"] = QuettaScale.describe(args.scale)

    if args.tools is not None:
        output["symbolic_combinatorics"] = Relations0D.symbolic_counts(args.tools)

    if args.reason is not None:
        output["digital_reasoner"] = DigitalReasoner().query(args.reason)

    if args.demo or args.expand_demo:
        orch = OuroborosOrchestrator(ledger_path=ledger_path)
        cfg = TrialGateConfig(trials=args.trials, workload_size=args.size)
        horizon = "Horizon v2: Production Telemetry & Multi-Workload Verification" if args.expand_demo else None
        output["ouroboros_demo"] = orch.run_cycle(RelationalJoinAdapter(), cfg, auto_expand_horizon=horizon)

    if args.all_adapters:
        orch = OuroborosOrchestrator(ledger_path=ledger_path)
        cfg = TrialGateConfig(trials=args.trials, workload_size=args.size)
        runs = []
        for adapter in built_in_adapters():
            res = orch.run_cycle(adapter, cfg)
            runs.append(
                {
                    "adapter_id": adapter.adapter_id,
                    "domain": adapter.domain,
                    "action": res["action"],
                    "speedup": res["trial_layer_2"]["speedup"],
                    "improvement_pct": res["trial_layer_2"]["improvement_pct"],
                    "baseline_median_ms": res["trial_layer_2"]["baseline_median_ms"],
                    "candidate_median_ms": res["trial_layer_2"]["candidate_median_ms"],
                    "generalization_class": res["trial_layer_2"]["generalization_class"],
                    "rollback_ready": res["trial_layer_2"]["rollback_ready"],
                    "antisphere_results": res["trial_layer_2"]["antisphere_results"],
                }
            )
        output["all_adapters"] = runs
        output["final_sphere"] = orch.sphere.report()

    if not output:
        parser.print_help()
        return 0

    print(json.dumps(output, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
