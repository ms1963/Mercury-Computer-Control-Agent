#!/usr/bin/env bash
# ==============================================================================
# Mercury Computer Control Agent (MCCA) — Official One-Line Installer
# Repository: https://github.com/ms1963/Mercury-Computer-Control-Agent
# ==============================================================================
set -e

BOLD="\033[1m"
GREEN="\033[0;32m"
CYAN="\033[0;36m"
YELLOW="\033[1;33m"
RED="\033[0;31m"
RESET="\033[0m"

echo -e "${CYAN}${BOLD}"
cat << "BANNER"
  __  __  ____ ____    _    
 |  \/  |/ ___/ ___|  / \   
 | |\/| | |  | |     / _ \  
 | |  | | |__| |___ / ___ \ 
 |_|  |_|\____\____/_/   \_\
BANNER
echo -e "  Mercury Computer Control Agent (MCCA)${RESET}"
echo -e "  Sovereign, Multi-Seat Autonomous Computer Use Agent"
echo -e "  https://github.com/ms1963/Mercury-Computer-Control-Agent\n"

# 1. Detect Operating System and Architecture
OS="$(uname -s)"
ARCH="$(uname -m)"
echo -e "${CYAN}➜${RESET} Detected Platform: ${BOLD}${OS} (${ARCH})${RESET}"

# 2. Check Node.js >= 22.13.0 (node:sqlite without a flag; 23.x needs 23.4+)
echo -e "${CYAN}➜${RESET} Checking Node.js runtime..."
if ! command -v node >/dev/null 2>&1; then
  echo -e "${RED}✖ Node.js is not installed.${RESET}"
  echo -e "MCCA requires Node.js >= 22.13.0. Please install it via:"
  echo -e "  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs"
  echo -e "  or via nvm: nvm install 22 && nvm use 22"
  exit 1
fi

NODE_VERSION=$(node -v | sed 's/v//')
MAJOR_VERSION=$(echo "$NODE_VERSION" | cut -d'.' -f1)
MINOR_VERSION=$(echo "$NODE_VERSION" | cut -d'.' -f2)

if [ "$MAJOR_VERSION" -lt 22 ] || { [ "$MAJOR_VERSION" -eq 22 ] && [ "$MINOR_VERSION" -lt 13 ]; } || { [ "$MAJOR_VERSION" -eq 23 ] && [ "$MINOR_VERSION" -lt 4 ]; }; then
  echo -e "${YELLOW}⚠ Detected Node.js v${NODE_VERSION}. MCCA requires Node.js >= 22.13.0 (TypeScript stripping and node:sqlite without flags).${RESET}"
  echo -e "Please upgrade to Node.js 22.13+ (e.g. nvm install 22 && nvm use 22)."
  exit 1
fi
echo -e "${GREEN}✔ Node.js v${NODE_VERSION} satisfied.${RESET}"

# 3. Installation Directory
INSTALL_DIR="${HOME}/.mcca/repo"
BIN_DIR="${HOME}/.local/bin"
mkdir -p "${BIN_DIR}"

if [ -d "${INSTALL_DIR}/.git" ]; then
  echo -e "${CYAN}➜${RESET} Updating existing MCCA installation in ${INSTALL_DIR}..."
  cd "${INSTALL_DIR}"
  if ! git pull --quiet --ff-only origin main; then
    echo -e "${YELLOW}⚠ Could not update ${INSTALL_DIR} (network error or local changes). The existing version stays installed; run 'git -C ${INSTALL_DIR} status' to see why.${RESET}"
  fi
else
  echo -e "${CYAN}➜${RESET} Cloning MCCA repository into ${INSTALL_DIR}..."
  rm -rf "${INSTALL_DIR}"
  mkdir -p "${INSTALL_DIR}"
  git clone --depth 1 https://github.com/ms1963/Mercury-Computer-Control-Agent.git "${INSTALL_DIR}" --quiet
fi

# 4. Create Global Launcher Script
WRAPPER_SCRIPT="${BIN_DIR}/mcca"
cat << WRAPPER > "${WRAPPER_SCRIPT}"
#!/usr/bin/env bash
exec node --experimental-strip-types --disable-warning=ExperimentalWarning "${INSTALL_DIR}/bin/mcca.ts" "\$@"
WRAPPER
chmod +x "${WRAPPER_SCRIPT}"

# 5. Ensure ~/.local/bin is in PATH
SHELL_RC=""
if [ -n "${ZSH_VERSION:-}" ] || [ "$(basename "${SHELL}")" = "zsh" ]; then
  SHELL_RC="${HOME}/.zshrc"
elif [ -n "${BASH_VERSION:-}" ] || [ "$(basename "${SHELL}")" = "bash" ]; then
  SHELL_RC="${HOME}/.bashrc"
fi

if [[ ":$PATH:" != *":${BIN_DIR}:"* ]]; then
  if [ -n "${SHELL_RC}" ] && [ -f "${SHELL_RC}" ]; then
    echo "export PATH=\"${BIN_DIR}:\$PATH\"" >> "${SHELL_RC}"
    echo -e "${GREEN}✔ Added ${BIN_DIR} to PATH in ${SHELL_RC}.${RESET}"
  fi
fi

echo -e "\n${GREEN}${BOLD}🎉 MCCA successfully installed!${RESET}\n"
echo -e "To configure your perception engine (OpenRouter, Ollama, LMStudio, Claude, etc.):"
echo -e "  ${CYAN}${BOLD}mcca setup${RESET}\n"
echo -e "To launch the autonomous desktop shell:"
echo -e "  ${CYAN}${BOLD}mcca shell${RESET}\n"
echo -e "To run a direct task:"
echo -e "  ${CYAN}${BOLD}mcca run \"Open LibreOffice and write a summary\"${RESET}\n"
