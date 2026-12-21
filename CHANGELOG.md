# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.2] - 2026-12-21

### Added
- One-line installers `install.sh` (macOS/Linux) and `install.ps1` (Windows) that install MCCA to `~/.mcca/repo` and create a global `mcca` command.
- Interactive setup wizard (`mcca setup`, non-interactive via `--provider/--key/--lang`), `mcca config`, `mcca mcp install` (Claude Desktop registration), `mcca listen`, `mcca version`, and the `mcca "<goal>"` shortcut.
- GitHub Actions: CI (Linux/macOS/Windows, Node 22) and tag-triggered release packaging workflow.
- Tests for setup and onboarding (134 tests in total).
- README: installer and setup wizard documented.

### Fixed
- `mcca mcp` called a non-existent `handleMessage`; it now uses `MCPServer.handleJsonRpc`.
- `mcca listen` passed the wrong constructor arguments to `ConversationalVoiceBridge` and crashed; commands are now routed to the agent.
- `mcca "<goal>"` no longer lower-cases the goal.
- `mcca version` reads the version from `package.json` instead of a hard-coded `v1.2.0`.
- Security: the setup wizard wrote `.env` (including the API key) into the current working directory — possibly a git checkout — and the test suite overwrote the repository `.env`. It now writes `~/.mcca/.env` next to `config.json`, both with mode 0600.

## [0.1.1] - 2026-12-21

### Added
- Step-by-step installation guide in `README.md` (Node.js setup per OS, clone from GitHub, dependencies and tests, provider configuration via `.env`, running, Docker, updating, uninstalling) and a Quick Install block near the top.

### Fixed
- Docker image `CMD` pointed to the non-existent `src/cli/index.ts`; the container now starts the web console (`bin/mcca.ts web --port 3000`).
- Documentation: minimum Node.js version corrected to 22.6, test counts updated to 129, real repository URL in `INSTALL.md`.

## [0.1.0] - 2026-12-21

First public release of the Mercury Computer Control Agent (MCCA).

### Added
- Autonomous computer-control agent core (perception, planning, OS control, safety guardrails, learning engines).
- Observational learning, interactive video demonstration recorder and duplex voice interface.
- Multi-seat virtual desktop execution and web visualizer.
- Universal LLM / VLM connectivity (OpenRouter, Ollama and other providers).
- zk-SNARK compliance circuits and audit prover.
- MCP server, CLI (`bin/mcca.ts`) and web control console.
- English and German i18n.
- Docker / docker-compose deployment.
- Project logo, favicon and social preview image.
- MIT License.

[0.1.2]: https://github.com/ms1963/Mercury-Computer-Control-Agent/releases/tag/v0.1.2
[0.1.1]: https://github.com/ms1963/Mercury-Computer-Control-Agent/releases/tag/v0.1.1
[0.1.0]: https://github.com/ms1963/Mercury-Computer-Control-Agent/releases/tag/v0.1.0
