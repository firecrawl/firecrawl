---
name: Bug report
about: Create a report to help us improve
title: "[Bug] "
labels: bug
assignees: ''

---

**Severity**
Pick one. Maintainers apply the matching `sev:*` label.
- [ ] `sev:1-critical` — Data loss, security exposure, or a core scrape/crawl path completely broken with no workaround.
- [ ] `sev:2-high` — A core scrape/crawl path fails or returns wrong data for many users, with only a costly workaround.
- [ ] `sev:3-medium` — A feature is broken or degraded for some users, with a reasonable workaround.
- [ ] `sev:4-low` — Cosmetic, documentation, or edge-case issue that does not block normal use.

**Who is hurt**
Who is affected and how (e.g. all self-hosted deployments, Python SDK users calling `scrape`, one specific engine).

**Done when**
The concrete, verifiable outcome that means this bug is fixed (e.g. `scrape` returns Markdown for the attached URL).

**Why this severity**
Why the bug belongs at the severity picked above.

**Describe the Bug**
Provide a clear and concise description of what the bug is.

**To Reproduce**
Steps to reproduce the issue:
1. Configure the environment or settings with '...'
2. Run the command '...'
3. Observe the error or unexpected output at '...'
4. Log output/error message

**Expected Behavior**
A clear and concise description of what you expected to happen.

**Screenshots**
If applicable, add screenshots or copies of the command line output to help explain the issue.

**Environment (please complete the following information):**
- OS: [e.g. macOS, Linux, Windows]
- Deployment Type: [Cloud (firecrawl.dev) / Self-hosted]
- Firecrawl Version: [e.g. 1.2.3]
- Node.js Version: [e.g. 14.x]

**Logs**
If applicable, include detailed logs to help understand the problem.

**Additional Context**
Add any other context about the problem here, such as configuration specifics, network conditions, data volumes, etc.
