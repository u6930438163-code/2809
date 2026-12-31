import unittest
from inventory import evaluate, debian_lt, normalize_urgency, summarized


def row(binary="binary", source="source", version="9.0", source_version="1:2.0-1"):
    return dict(binary_package=binary, version=version, source_package=source, source_version=source_version)


def cve(status="open", urgency="not yet assigned", fixed=None, release="trixie", **extras):
    entry = dict(status=status, urgency=urgency, **extras)
    if fixed is not None:
        entry["fixed_version"] = fixed
    return {"releases": {release: entry}}


class InventoryTest(unittest.TestCase):
    def test_source_version_used_and_nonaffected_retained(self):
        tracker = {"source": {
            "CVE-2026-10001": cve("resolved", "high", "1:2.0-2"),
            "CVE-2026-10002": cve("resolved", fixed="0"),
            "CVE-2026-10003": cve(release="bookworm")}}
        sbom, all_matches, coverage = evaluate([row()], tracker, "trixie", debian_lt)
        summary, findings = summarized(sbom, all_matches, coverage)
        self.assertEqual(len(sbom), 1)
        self.assertEqual([f["id"] for f in findings], ["CVE-2026-10001"])
        self.assertEqual(summary["blockingCount"], 1)
        self.assertEqual(summary["classifications"]["not-affected"], 1)
        self.assertEqual(summary["classifications"]["no-release-claim"], 1)
        _, matches, _ = evaluate([row(source_version="1:2.0-2")], tracker, "trixie", debian_lt)
        self.assertEqual(matches[0]["classification"], "fixed-at-installed-version")

    def test_deduplicate_binary_packages_but_not_source_versions(self):
        tracker = {"source": {"CVE-2026-10001": cve()}}
        sbom, all_matches, coverage = evaluate([
            row("a"), row("b"), row("c", source_version="1:2.0-2")], tracker, "trixie", debian_lt)
        summary, findings = summarized(sbom, all_matches, coverage)
        self.assertEqual(len(sbom), 3)
        self.assertEqual(len(findings), 2)
        self.assertEqual(len(findings[0]["binaries"]), 2)
        self.assertEqual(summary["affectedUniqueCveIds"], 1)
        self.assertEqual(summary["redFlags"]["affectedUnknownUrgency"], 2)

    def test_urgency_suffix_and_conservative_triage(self):
        self.assertEqual(normalize_urgency("HIGH**"), "high")
        self.assertEqual(normalize_urgency("medium *"), "medium")
        self.assertEqual(normalize_urgency("not yet assigned"), "unknown")
        tracker = {"source": {
            "CVE-2026-10001": cve(urgency="high**", nodsa_reason="ignored"),
            "CVE-2026-10002": cve("undetermined", "high"),
            "CVE-2026-10003": cve("resolved"),
            "CVE-2026-10004": cve("open", "unimportant"),
            "CVE-2026-10005": cve("end-of-life", "low"),
            "CVE-2026-10006": cve("open", "medium", fixed="0")}}
        sbom, all_matches, coverage = evaluate([row(), row("x", source="not-in-tracker")],
                                              tracker, "trixie", debian_lt)
        summary, findings = summarized(sbom, all_matches, coverage)
        self.assertEqual(summary["blockingCount"], 2)
        self.assertEqual(summary["redFlags"]["undetermined"], 3)
        self.assertEqual(summary["redFlags"]["unsupported"], 1)
        self.assertEqual(summary["redFlags"]["sourceVersionsWithoutTrackerEntry"], 1)
        self.assertEqual(summary["classifications"]["debian-unimportant"], 1)
        self.assertEqual(len(findings), 1)

    def test_debian_epoch_tilde_and_bin_nmu_order(self):
        self.assertTrue(debian_lt("1:2.1~rc1-1", "1:2.1-1"))
        self.assertFalse(debian_lt("2:0.1-1", "1:9.9-9"))
        self.assertFalse(debian_lt("1.2-1+b1", "1.2-1"))

    def test_no_empty_inventory(self):
        with self.assertRaises(ValueError):
            evaluate([], {}, "trixie", debian_lt)


if __name__ == "__main__":
    unittest.main()
