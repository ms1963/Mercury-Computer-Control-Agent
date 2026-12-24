# Contributing to MCCA

Thanks for helping. Bug reports, fixes, tests on systems we cannot reach (Windows and macOS desktops, GNOME/KDE on Wayland) and documentation fixes are all welcome.

## Ground rules

- **Real by default.** MCCA operates the real desktop. Simulation is only used in tests, through the API option `simulate: true` and `mcca demo --simulate`. No hidden mock modes, no silent fallbacks: if something cannot work, fail with a clear message. `tests/architecture/simulation_boundary.test.ts` enforces this.
- **No runtime dependencies and no build step.** MCCA runs TypeScript directly with Node.js 22.13+ and `--experimental-strip-types`, so no `enum`s, no constructor parameter properties and no other syntax that needs a transform.
- **Safety first.** Changes that touch the guardrails, the approval flow, the emergency stop, redaction or the audit log need tests that show the safe behaviour, including the failure paths.
- **Honest docs.** Say what is verified live and what is not. Update the README, `docs/` and `CHANGELOG.md` in the same pull request.
- Small, focused pull requests are easier to review.

## Development setup

```bash
git clone https://github.com/ms1963/Mercury-Computer-Control-Agent.git
cd Mercury-Computer-Control-Agent
npm install                 # development tools only (TypeScript, Biome)
npm run typecheck
npm run lint                # fails on warnings
npm test                    # live X11 tests are skipped with a reason without DISPLAY
DISPLAY=:99 npm test        # with Xvfb: xvfb, xdotool, imagemagick, xcalc, xclip, xinput, x11-xserver-utils, tesseract-ocr
```

## Tests

Tests live in `tests/<area>/<name>.test.ts` (areas: `architecture`, `cli`, `learning`, `live`, `mcp`, `os`, `perception`, `planner`, `runtime`, `safety`, `voice`, `web`), fixtures in `tests/fixtures/`. They use `node:test` and run serially. Live tests must skip with a clear reason when their tools are missing, and the CI live jobs check that they actually ran (`MCCA_REQUIRE_LIVE_X11`, "pass 1 / skipped 0"), so they cannot pass by skipping there.

A new source file must either be used by the runtime (the CLI in `bin/mcca.ts` or the MCP server) or be listed in `src/experimental.ts`; `tests/architecture/experimental_boundary.test.ts` checks this.

## Pull requests

1. Fork, create a branch from `main`, make the change with tests.
2. Run `npm run typecheck`, `npm run lint` and `npm test`.
3. Fill in the pull request template, including what you verified and on which system.

CI runs the suite on Ubuntu (Node 22.x and 22.13.0), macOS and Windows, plus live jobs on Xvfb, headless sway and the Windows/macOS runners.

## Security issues

Please do not open public issues for vulnerabilities; see [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
