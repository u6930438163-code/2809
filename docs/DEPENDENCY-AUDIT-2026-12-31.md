# Dependency security audit, 2026-12-31

Scope: exact historical lockfile and dependency-only remediation. Independent npm Audit and OSV confirmed 10 affected advisories in four resolved versions, before the patch; npm reports additional propagated package names. Source and GUI unaffected.

| Package | Before | After | Actual CVEs in audit |
|---|---|---|---|
| cross-spawn | 7.0.6 | 7.1.1 | CVE-2026-137199, CVE-2026-137198, CVE-2026-137197 |
| vite | 8.3.5 | 8.3.8 | CVE-2026-140097 |
| hono | 4.13.16 | 4.13.26 | CVE-2026-154431 |
| ws | 8.22.0 | 8.23.4 | CVE-2026-162251, CVE-2026-140009, CVE-2026-162250, CVE-2026-162253, CVE-2026-162252 |

Post-patch, npm audit reported zero known vulnerabilities and OSV query returned zero matches across 385 unique package/version pairs. Dependency-only `npm ci --ignore-scripts`, lint, GUI build, backend build and 21 focused chat/MCP/security tests passed. These results do not prove the absence of all vulnerabilities, and do not cover the installed Debian system, browser, GPU or remote services. The actual Debian image needs its own inventory, CVE and boot verification. No services or model credentials have been activated by this audit.
