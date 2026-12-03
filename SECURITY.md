# Security policy

This repository is public. If you find a vulnerability, report it privately and do not open a public issue or pull request.

- Use GitHub's private vulnerability reporting (Security tab, "Report a vulnerability") or message the owner on LinkedIn: https://www.linkedin.com/in/juanescobarsv/
- Include the affected route or package, steps to reproduce and the impact. Never include real secrets or tokens.
- Expect an acknowledgement within a few days. There is no bug bounty.

Scope notes: ticket text is treated as untrusted data in every prompt, "Ask your data" never runs user-written SQL and its tools use the read-only `churn_ro` role (ADR-014, ADR-018), and the public deployment is a read-only demo of recorded data (`PUBLIC_DEMO=1`, ADR-038) with no live model calls. Never commit secrets; `.env` is gitignored.
