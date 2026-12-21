<p align="center">
  <img src="assets/logo.png" alt="MCCA logo" width="220">
</p>

# MCCA Installation & Deployment Guide 🛠

This guide outlines prerequisites, installation steps, native system dependencies, and verification procedures for deploying the Mercury Computer Control Agent (MCCA).

---

## 1. System Requirements

* **Node.js:** v22.6.0 or higher (supports native TypeScript stripping `--experimental-strip-types` and built-in `node:sqlite`).
* **Operating Systems:**
  * Linux (X11 / Wayland)
  * macOS 12+ (Monterey, Ventura, Sonoma, Sequoia)
  * Microsoft Windows 10 / 11 / Server 2022
* **Hardware:**
  * Minimum: 2 CPU cores, 4 GB RAM.
  * Recommended: 4+ CPU cores, 16 GB RAM (especially when operating multi-monitor topologies with local Ollama VLMs).

---

## 2. Installation Steps

### Clone & Install Dependencies
```bash
git clone https://github.com/ms1963/Mercury-Computer-Control-Agent.git
cd Mercury-Computer-Control-Agent
npm install
```

### Verify System Health
Run the automated test runner to verify all subsystems:
```bash
npm test
```
Expected output:
```text
# tests 134
# suites 42
# pass 134
# fail 0
```

---

## 3. Optional Native OS Bindings

While MCCA includes a high-fidelity **Virtual OS Controller** (`VirtualOSController.ts`) out-of-the-box for headless testing and containerized CI/CD, production native desktop deployment can utilize native hardware bridges:

### Native Mouse & Keyboard Control
```bash
npm install @nut-tree/nut-js
# or
npm install robotjs
```

### Local Tesseract OCR Engine (Fallback)
```bash
# Ubuntu / Debian
sudo apt-get install -y tesseract-ocr libtesseract-dev

# macOS (Homebrew)
brew install tesseract

# Windows (Chocolatey)
choco install tesseract
```

### Chrome DevTools Protocol (CDP) for Browser Workflows
To control Chromium-based browsers via DOM & hybrid routing:
```bash
google-chrome --remote-debugging-port=9222 &
```
Configure `CDPBrowserBridge` in `mcca.config.json` with port `9222`.

---

## 4. Multi-Screen Configuration

MCCA's `DisplayManager` automatically discovers connected monitors. If configuring custom monitor virtual offsets or DPI scalings in headless environments:

Create or edit `mcca.config.json`:
```json
{
  "displays": [
    {
      "id": "display-1",
      "name": "Primary Workplace Monitor",
      "resolution": "1920x1080",
      "scaleFactor": 1.0,
      "bounds": [0, 0, 1920, 1080],
      "isPrimary": true
    },
    {
      "id": "display-2",
      "name": "Secondary Productivity Monitor",
      "resolution": "2560x1440",
      "scaleFactor": 1.0,
      "bounds": [1920, 0, 4480, 1440],
      "isPrimary": false
    }
  ],
  "storage": {
    "dbPath": "./mcca_memory.sqlite",
    "walMode": true
  }
}
```

---

## 5. Verification Checklist

1. **CLI Execution Check:**
   ```bash
   node --experimental-strip-types ./bin/mcca.ts --help
   ```
2. **Interactive REPL Check:**
   ```bash
   node --experimental-strip-types ./bin/mcca.ts shell
   mcca> status
   mcca> memory count
   mcca> exit
   ```
3. **Observational Mini Dialog Verification:**
   ```bash
   node --experimental-strip-types ./bin/mcca.ts observe status
   ```
