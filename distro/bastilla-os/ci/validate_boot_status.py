#!/usr/bin/env python3
"""Fail-closed validator for the actual daemon CLI status envelope."""
import json
import sys

MAX_STATUS_BYTES = 16_384


def valid_status(raw: bytes) -> bool:
    if not raw or len(raw) > MAX_STATUS_BYTES:
        return False

    def unique_keys(pairs):
        obj = {}
        for key, value in pairs:
            if key in obj:
                raise ValueError("duplicate key")
            obj[key] = value
        return obj

    try:
        envelope = json.loads(raw, object_pairs_hook=unique_keys)
        if not isinstance(envelope, dict) or envelope.get("ok") is not True:
            return False
        result = envelope.get("result")
        return (
            isinstance(result, dict)
            and result.get("scheduler_running") is True
            and type(result.get("concurrency_limit")) is int
            and result["concurrency_limit"] == 2
            and result.get("storage") == "sqlite-wal"
            and "scheduler_error" in result
            and result["scheduler_error"] is None
            and result.get("paused") is False
        )
    except (ValueError, UnicodeError, RecursionError):
        return False


if __name__ == "__main__":
    sys.exit(0 if valid_status(sys.stdin.buffer.read(MAX_STATUS_BYTES + 1)) else 1)
