## What and why

<!-- What does this change, and which problem does it solve? Link issues with "Fixes #123". -->

## How it was verified

<!-- Tests added or changed; on which OS / desktop / Node version you ran them; anything checked live (with which model or tool). Say clearly what is NOT verified. -->

## Checklist

- [ ] `npm run typecheck` and `npm run lint` pass
- [ ] `npm test` passes (state whether with or without a display)
- [ ] New behaviour is covered by tests, including failure paths
- [ ] No simulation outside tests, `simulate: true` and `mcca demo --simulate`; no silent fallbacks
- [ ] No new runtime dependencies; no syntax that needs a build step
- [ ] README, `docs/` and `CHANGELOG.md` updated where behaviour changed
- [ ] Safety-relevant changes (guardrails, approvals, stop, redaction, audit, web console auth) are called out above
