# Security policy

## Supported versions

Only the latest release receives security fixes. `main` always holds the latest release.

| Version | Supported |
|---|---|
| 0.7.x | yes |
| < 0.7 | no |

## Reporting a vulnerability

Please report vulnerabilities **privately** through GitHub's private vulnerability reporting:

1. Open the [Security tab](https://github.com/ms1963/Mercury-Computer-Control-Agent/security) of this repository.
2. Choose **Report a vulnerability** ([direct link](https://github.com/ms1963/Mercury-Computer-Control-Agent/security/advisories/new)).
3. Describe the issue, the affected version and, if possible, steps to reproduce.

Do not open a public issue, pull request or discussion for a vulnerability before a fix is released.

You will get an answer through the advisory. Fixes are released as a new version and the advisory is published once users can update.

## Scope

MCCA controls a real computer, so these areas matter most:

- ways for a model, a web page or other screen content to get around the goal gate, the action guardrails, the launch policy or the operator approval;
- the emergency stop not stopping a task;
- the web console (token check, Host check, CSP, step previews) being reachable or usable from other origins or machines;
- screenshots, previews or secrets reaching the model, the disk or the network when they should not (for example despite `MCCA_REDACT_SCREENSHOTS=1`);
- audit log entries that can be changed or removed without `mcca audit` noticing;
- weaknesses in the credential vault.

Known limits that are documented in the README (for example that redaction only finds text OCR can read) are not vulnerabilities by themselves.
