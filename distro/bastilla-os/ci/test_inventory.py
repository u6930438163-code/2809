import unittest
from inventory import evaluate, debian_lt


class InventoryTest(unittest.TestCase):
    def test_source_version_used_and_nonaffected_ignored(self):
        row = dict(binary_package="binary", version="9.0", source_package="source",
                   source_version="1:2.0-1")
        tracker = {"source": {
            "CVE-2026-10001": {"releases": {"trixie": {
                "status": "resolved", "fixed_version": "1:2.0-2", "urgency": "high"}}},
            "CVE-2026-10002": {"releases": {"trixie": {
                "status": "resolved", "fixed_version": "0"}}},
            "CVE-2026-10003": {"releases": {"bookworm": {"status": "open"}}}}}
        sbom, findings = evaluate([row], tracker, "trixie", debian_lt)
        self.assertEqual(len(sbom), 1)
        self.assertEqual([f["id"] for f in findings], ["CVE-2026-10001"])
        row["source_version"] = "1:2.0-2"
        self.assertEqual(evaluate([row], tracker, "trixie", debian_lt)[1], [])

    def test_no_empty_inventory(self):
        with self.assertRaises(ValueError):
            evaluate([], {}, "trixie", debian_lt)


if __name__ == "__main__":
    unittest.main()
