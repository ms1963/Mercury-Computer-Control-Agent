#!/usr/bin/env bash
# ==============================================================================
# Mercury Computer Control Agent (MCCA) - one-line installer for Linux and macOS
#   curl -fsSL https://raw.githubusercontent.com/ms1963/Mercury-Computer-Control-Agent/main/install.sh | bash
#
# What it does (nothing else):
#   1. Uses your Node.js if it is new enough (>= 22.13; 23.x needs >= 23.4). Otherwise it downloads the
#      official Node.js build from nodejs.org into ~/.mcca/node and checks its SHA-256. Your system Node is
#      never changed.
#   2. Downloads the MCCA release package from GitHub, checks its SHA-256 and installs it into ~/.mcca/app.
#   3. Writes the launcher ~/.local/bin/mcca and puts ~/.local/bin on your PATH.
#   4. On Linux: lists missing desktop helper programs and offers the exact install command (asks first).
#   Your settings, keys, memory and audit log in ~/.mcca are never deleted or overwritten.
#
# Uninstall: rm -rf ~/.mcca/app ~/.mcca/node ~/.local/bin/mcca   (add ~/.mcca to also delete settings and data)
#
# Options (environment variables):
#   MCCA_VERSION=0.9.1        install this version instead of the latest release
#   MCCA_RELEASE_URL=<url>    folder with mcca-v<version>-package.tgz and SHA256SUMS.txt (mirrors, tests)
#   MCCA_NODE_DIST_URL=<url>  Node.js download mirror (default https://nodejs.org/dist)
#   MCCA_NODE_MAJOR=22        Node.js major version to download when needed
#   MCCA_USE_PRIVATE_NODE=1   always use the private Node.js in ~/.mcca/node
#   MCCA_NO_START=1           do not offer to run "mcca start" at the end
#   MCCA_ASSUME_NO=1          answer "no" to every question (nothing is installed with sudo)
#   MCCA_NO_PATH_EDIT=1       do not add ~/.local/bin to shell startup files
# ==============================================================================
set -euo pipefail
umask 022

REPO="ms1963/Mercury-Computer-Control-Agent"
MCCA_DIR="${HOME}/.mcca"
APP_DIR="${MCCA_DIR}/app"
NODE_DIR="${MCCA_DIR}/node"
BIN_DIR="${HOME}/.local/bin"
LAUNCHER="${BIN_DIR}/mcca"
NODE_DIST="${MCCA_NODE_DIST_URL:-https://nodejs.org/dist}"
NODE_MAJOR="${MCCA_NODE_MAJOR:-22}"

if [ -t 1 ]; then B="\033[1m"; G="\033[0;32m"; C="\033[0;36m"; Y="\033[1;33m"; R="\033[0;31m"; N="\033[0m"; else B=""; G=""; C=""; Y=""; R=""; N=""; fi
step() { printf "${C}==>${N} %s\n" "$*"; }
ok() { printf "${G}OK${N}  %s\n" "$*"; }
warn() { printf "${Y}Note:${N} %s\n" "$*"; }
die() { printf "${R}Error:${N} %s\n" "$*" >&2; exit 1; }

TMP="$(mktemp -d "${TMPDIR:-/tmp}/mcca-install.XXXXXX")"
cleanup() { rm -rf "${TMP}"; }
trap cleanup EXIT

# ---------- questions: via /dev/tty, so they also work under "curl ... | bash" ----------
HAVE_TTY=0
if [ "${MCCA_ASSUME_NO:-}" != "1" ] && { : </dev/tty; } 2>/dev/null; then HAVE_TTY=1; fi
# ask "<question>" <default y|n>: returns 0 for yes. Without a terminal the answer is always no.
ask() {
  local q="$1" def="$2" ans=""
  [ "${HAVE_TTY}" = "1" ] || return 1
  if [ "${def}" = "y" ]; then printf "%s [Y/n] " "${q}" >/dev/tty; else printf "%s [y/N] " "${q}" >/dev/tty; fi
  IFS= read -r ans </dev/tty || ans=""
  if [ -z "${ans}" ]; then ans="${def}"; fi
  case "${ans}" in [Yy]*) return 0 ;; *) return 1 ;; esac
}

download() { # download <url> <file>
  if command -v curl >/dev/null 2>&1; then curl -fsSL --retry 3 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then wget -q -O "$2" "$1"
  else die "Neither curl nor wget is installed. Install one of them and run the installer again."; fi
}
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  else die "No SHA-256 tool found (sha256sum or shasum)."; fi
}
verify() { # verify <file> <expected-sha256> <what>
  local got; got="$(sha256_of "$1")"
  [ -n "$2" ] || die "No checksum found for $3; refusing to install it."
  [ "${got}" = "$2" ] || die "The checksum of $3 does not match (expected $2, got ${got}). The download may be damaged or tampered with; nothing was changed."
}

# Prints 0 when "vMAJOR.MINOR.PATCH" satisfies MCCA's minimum (>= 22.13, and >= 23.4 on 23.x).
node_ok() {
  local v="${1#v}" major minor
  major="${v%%.*}"; minor="${v#*.}"; minor="${minor%%.*}"
  case "${major}${minor}" in *[!0-9]*|"") return 1 ;; esac
  [ "${major}" -gt 23 ] && return 0
  [ "${major}" -eq 23 ] && [ "${minor}" -ge 4 ] && return 0
  [ "${major}" -eq 22 ] && [ "${minor}" -ge 13 ] && return 0
  return 1
}

printf "\n${B}Mercury Computer Control Agent (MCCA) installer${N}\nhttps://github.com/${REPO}\n\n"

# ---------- platform ----------
OS="$(uname -s)"; ARCH="$(uname -m)"
case "${OS}" in
  Linux) NODE_OS="linux" ;;
  Darwin) NODE_OS="darwin" ;;
  *) die "This installer supports Linux and macOS (detected ${OS}). On Windows use install.ps1 (see docs/INSTALL.md)." ;;
esac
case "${ARCH}" in
  x86_64|amd64) NODE_ARCH="x64" ;;
  arm64|aarch64) NODE_ARCH="arm64" ;;
  *) die "Unsupported processor ${ARCH}. MCCA supports x64 and arm64. You can still install Node.js >= 22.13 yourself and run: npm install -g @ms1963/mcca" ;;
esac
if [ "${NODE_OS}" = "linux" ]; then
  if ls /lib/ld-musl-* >/dev/null 2>&1 || (ldd --version 2>&1 | grep -qi musl); then
    die "This Linux uses musl libc (for example Alpine). nodejs.org has no official build for it. Install Node.js >= 22.13 with your package manager (apk add nodejs npm), then run: npm install -g @ms1963/mcca"
  fi
fi
ok "Platform: ${OS} ${ARCH}"

# ---------- Node.js ----------
NODE_BIN=""
if [ "${MCCA_USE_PRIVATE_NODE:-}" != "1" ] && command -v node >/dev/null 2>&1; then
  SYS_NODE="$(command -v node)"
  SYS_VER="$("${SYS_NODE}" -v 2>/dev/null || true)"
  if node_ok "${SYS_VER}"; then NODE_BIN="${SYS_NODE}"; ok "Using your Node.js ${SYS_VER} (${SYS_NODE})"
  else warn "Your Node.js ${SYS_VER:-?} is too old for MCCA (needs 22.13 or newer). MCCA gets its own copy; your Node.js stays as it is."; fi
fi
if [ -z "${NODE_BIN}" ] && [ -x "${NODE_DIR}/bin/node" ] && node_ok "$("${NODE_DIR}/bin/node" -v 2>/dev/null || true)"; then
  NODE_BIN="${NODE_DIR}/bin/node"; ok "Using MCCA's private Node.js $("${NODE_BIN}" -v) (${NODE_DIR})"
fi
if [ -z "${NODE_BIN}" ]; then
  step "Downloading Node.js ${NODE_MAJOR} for MCCA from ${NODE_DIST} (only for MCCA, into ${NODE_DIR})"
  download "${NODE_DIST}/latest-v${NODE_MAJOR}.x/SHASUMS256.txt" "${TMP}/SHASUMS256.txt" || die "Could not download the Node.js checksum list. Check your internet connection."
  NODE_FILE="$(awk -v s="-${NODE_OS}-${NODE_ARCH}.tar.gz" '{ if (length($2) > length(s) && substr($2, length($2) - length(s) + 1) == s && $2 ~ /^node-v[0-9]/) print $2 }' "${TMP}/SHASUMS256.txt" | head -n 1)"
  [ -n "${NODE_FILE}" ] || die "nodejs.org has no Node.js ${NODE_MAJOR} build for ${NODE_OS}-${NODE_ARCH}."
  NODE_SUM="$(awk -v f="${NODE_FILE}" '$2 == f { print $1 }' "${TMP}/SHASUMS256.txt")"
  download "${NODE_DIST}/latest-v${NODE_MAJOR}.x/${NODE_FILE}" "${TMP}/${NODE_FILE}" || die "Could not download ${NODE_FILE}."
  verify "${TMP}/${NODE_FILE}" "${NODE_SUM}" "${NODE_FILE}"
  mkdir -p "${TMP}/node" && tar -xzf "${TMP}/${NODE_FILE}" -C "${TMP}/node" --strip-components=1
  node_ok "$("${TMP}/node/bin/node" -v)" || die "The downloaded Node.js does not start or is too old."
  mkdir -p "${MCCA_DIR}"
  rm -rf "${NODE_DIR}.new" && mv "${TMP}/node" "${NODE_DIR}.new"
  rm -rf "${NODE_DIR}.old"; if [ -d "${NODE_DIR}" ]; then mv "${NODE_DIR}" "${NODE_DIR}.old"; fi
  mv "${NODE_DIR}.new" "${NODE_DIR}" && rm -rf "${NODE_DIR}.old"
  NODE_BIN="${NODE_DIR}/bin/node"
  ok "Node.js $("${NODE_BIN}" -v) installed for MCCA (checksum verified)"
fi

# ---------- MCCA release package ----------
if [ -n "${MCCA_RELEASE_URL:-}" ]; then BASE="${MCCA_RELEASE_URL%/}"
elif [ -n "${MCCA_VERSION:-}" ]; then BASE="https://github.com/${REPO}/releases/download/v${MCCA_VERSION#v}"
else BASE="https://github.com/${REPO}/releases/latest/download"; fi
step "Downloading MCCA from ${BASE}"
download "${BASE}/SHA256SUMS.txt" "${TMP}/SHA256SUMS.txt" || die "Could not download the MCCA checksum list from ${BASE}. Check your internet connection; nothing was changed."
if [ -n "${MCCA_VERSION:-}" ]; then PKG="mcca-v${MCCA_VERSION#v}-package.tgz"
else PKG="$(awk '{ f = $2; sub(/^\*/, "", f); if (f ~ /^mcca-v[0-9][0-9A-Za-z.+-]*-package\.tgz$/) print f }' "${TMP}/SHA256SUMS.txt" | head -n 1)"; fi
[ -n "${PKG}" ] || die "This release has no installable package (mcca-v<version>-package.tgz)."
PKG_SUM="$(awk -v f="${PKG}" '{ g = $2; sub(/^\*/, "", g); if (g == f) print $1 }' "${TMP}/SHA256SUMS.txt")"
VERSION="${PKG#mcca-v}"; VERSION="${VERSION%-package.tgz}"
download "${BASE}/${PKG}" "${TMP}/${PKG}" || die "Could not download ${PKG}; nothing was changed."
verify "${TMP}/${PKG}" "${PKG_SUM}" "${PKG}"
mkdir -p "${TMP}/pkg" && tar -xzf "${TMP}/${PKG}" -C "${TMP}/pkg"
[ -f "${TMP}/pkg/package/bin/mcca.js" ] || die "${PKG} does not contain bin/mcca.js; nothing was changed."
"${NODE_BIN}" "${TMP}/pkg/package/bin/mcca.js" version >/dev/null 2>&1 || die "The downloaded MCCA ${VERSION} does not start with ${NODE_BIN}; nothing was changed."
mkdir -p "${APP_DIR}"
rm -rf "${APP_DIR}/${VERSION}.new" && mv "${TMP}/pkg/package" "${APP_DIR}/${VERSION}.new"
rm -rf "${APP_DIR:?}/${VERSION}.old"
if [ -d "${APP_DIR}/${VERSION}" ]; then mv "${APP_DIR}/${VERSION}" "${APP_DIR}/${VERSION}.old"; fi
mv "${APP_DIR}/${VERSION}.new" "${APP_DIR}/${VERSION}" && rm -rf "${APP_DIR:?}/${VERSION}.old"
ok "MCCA ${VERSION} downloaded and verified"

# ---------- launcher (written to a temporary file, then moved into place in one step) ----------
mkdir -p "${BIN_DIR}"
cat > "${TMP}/mcca" <<EOF
#!/bin/sh
# MCCA launcher written by install.sh. Uninstall: rm -rf ~/.mcca/app ~/.mcca/node ~/.local/bin/mcca
exec "${NODE_BIN}" "${APP_DIR}/${VERSION}/bin/mcca.js" "\$@"
EOF
chmod 755 "${TMP}/mcca"
mv -f "${TMP}/mcca" "${LAUNCHER}"
for old in "${APP_DIR}"/*; do
  if [ -d "${old}" ] && [ "${old}" != "${APP_DIR}/${VERSION}" ]; then rm -rf "${old}"; fi
done
"${LAUNCHER}" version >/dev/null || die "The launcher ${LAUNCHER} does not work."
ok "Installed: $("${LAUNCHER}" version)"

# ---------- old git-based installation (MCCA <= 0.8.x) ----------
OLD="${MCCA_DIR}/repo"
if [ -d "${OLD}" ]; then
  CHANGED=1
  if [ -d "${OLD}/.git" ] && command -v git >/dev/null 2>&1; then
    if [ -z "$(git -C "${OLD}" status --porcelain 2>/dev/null)" ] && git -C "${OLD}" rev-parse HEAD >/dev/null 2>&1; then CHANGED=0; fi
  fi
  if [ "${CHANGED}" = "0" ]; then
    rm -rf "${OLD}"; ok "Removed the old git-based copy in ${OLD} (it had no local changes)."
  else
    BACKUP="${MCCA_DIR}/repo-backup-$(date +%Y%m%d-%H%M%S)"
    mv "${OLD}" "${BACKUP}"; warn "The old copy in ${OLD} had local changes (or could not be checked). It was moved to ${BACKUP}. Delete it when you no longer need it."
  fi
fi

# ---------- PATH ----------
ON_PATH=0; PATH_EDITED=0
case ":${PATH}:" in *":${BIN_DIR}:"*) ON_PATH=1 ;; esac
if [ "${ON_PATH}" = "0" ] && [ "${MCCA_NO_PATH_EDIT:-}" != "1" ]; then
  LINE="export PATH=\"\$HOME/.local/bin:\$PATH\"  # added by the MCCA installer"
  FILES=""
  case "$(basename "${SHELL:-}")" in
    zsh) FILES="${HOME}/.zshrc" ;;
    bash) if [ "${NODE_OS}" = "darwin" ]; then FILES="${HOME}/.bash_profile"; else FILES="${HOME}/.bashrc"; fi ;;
  esac
  FILES="${FILES} ${HOME}/.profile"
  for f in ${FILES}; do
    if [ ! -f "${f}" ] || ! grep -q "added by the MCCA installer" "${f}"; then printf '\n%s\n' "${LINE}" >> "${f}"; fi
  done
  PATH_EDITED=1
  ok "Added ${BIN_DIR} to your PATH (in ${FILES# }). New terminal windows find \"mcca\" automatically."
fi

# ---------- Linux desktop helper programs (same table as src/setup/LinuxTools.ts) ----------
if [ "${NODE_OS}" = "linux" ]; then
  PM=""
  for p in apt-get dnf pacman zypper; do command -v "${p}" >/dev/null 2>&1 && { PM="${p}"; break; }; done
  pkg_for() { # pkg_for <apt-get> <dnf> <pacman> <zypper>
    case "${PM}" in apt-get) echo "$1" ;; dnf) echo "$2" ;; pacman) echo "$3" ;; zypper) echo "$4" ;; esac
  }
  have_any() { for c in "$@"; do command -v "${c}" >/dev/null 2>&1 && return 0; done; return 1; }
  BACKEND="$(printf '%s' "${MCCA_LINUX_BACKEND:-auto}" | tr '[:upper:]' '[:lower:]')"
  if [ "${BACKEND}" != "x11" ] && [ "${BACKEND}" != "wayland" ]; then
    BACKEND="x11"
    if [ -n "${WAYLAND_DISPLAY:-}" ] && { [ -z "${DISPLAY:-}" ] || [ "${XDG_SESSION_TYPE:-}" = "wayland" ]; }; then BACKEND="wayland"; fi
  fi
  MISSING=""; PKGS=""
  add() { MISSING="${MISSING}${MISSING:+, }$1"; if [ -n "$2" ]; then PKGS="${PKGS}${PKGS:+ }$2"; fi; }
  if [ "${BACKEND}" = "wayland" ]; then
    have_any grim gnome-screenshot spectacle || add "screenshots" "$(pkg_for grim grim grim grim)"
    have_any wtype ydotool || add "keyboard input" "$(pkg_for wtype wtype wtype wtype)"
  else
    have_any xdotool || add "mouse and keyboard control" "$(pkg_for xdotool xdotool xdotool xdotool)"
    have_any import scrot gnome-screenshot || add "screenshots" "$(pkg_for imagemagick ImageMagick imagemagick ImageMagick)"
    have_any xclip xsel || add "copy and paste (optional)" "$(pkg_for xclip xclip xclip xclip)"
    have_any xmodmap || add "emergency stop hotkey (optional)" "$(pkg_for x11-xserver-utils xmodmap xorg-xmodmap xmodmap)"
    python3 -c 'import tkinter' >/dev/null 2>&1 || add "on-screen guidance (optional)" "$(pkg_for python3-tk python3-tkinter tk python3-tk)"
  fi
  if [ -n "${MISSING}" ]; then
    warn "MCCA uses a few helper programs on Linux. Missing: ${MISSING}."
    if [ -n "${PM}" ] && [ -n "${PKGS}" ]; then
      SUDO="sudo "; if [ "$(id -u)" = "0" ]; then SUDO=""; fi
      case "${PM}" in
        apt-get) CMD="${SUDO}apt-get install -y ${PKGS}" ;;
        dnf) CMD="${SUDO}dnf install -y ${PKGS}" ;;
        pacman) CMD="${SUDO}pacman -S --needed --noconfirm ${PKGS}" ;;
        zypper) CMD="${SUDO}zypper install -y ${PKGS}" ;;
      esac
      printf "    This command installs them:\n      ${B}%s${N}\n" "${CMD}"
      if ask "    Run it now? It may ask for your password." n; then
        # shellcheck disable=SC2086
        if sh -c "${CMD}" </dev/tty; then ok "Helper programs installed."
        else warn "The command failed. Run it yourself later; \"mcca start\" shows what is still missing."; fi
      else
        printf "    Nothing was installed. Run the command above yourself whenever you like.\n"
      fi
    else
      printf "    Install them with your system's software manager (packages: %s).\n" "${PKGS:-see docs/INSTALL.md}"
    fi
  fi
fi

# ---------- next steps ----------
MCCA_CMD="mcca"; if [ "${ON_PATH}" != "1" ]; then MCCA_CMD="${LAUNCHER}"; fi
printf "\n${G}${B}MCCA ${VERSION} is installed.${N}\n\n"
printf "Next step: type ${B}%s start${N}\n" "${MCCA_CMD}"
printf "  A page opens in your browser. It helps you choose an AI model, paste your key,\n"
printf "  check that MCCA may use your screen, and run a first small test task.\n"
if [ "${PATH_EDITED}" = "1" ]; then printf "  (In a new terminal window plain \"mcca start\" works too.)\n"; fi
printf "\nUpdate: run this installer again.  Uninstall: rm -rf ~/.mcca/app ~/.mcca/node ~/.local/bin/mcca\n"
printf "(Your settings and data stay in ~/.mcca; delete that folder too to remove everything.)\n\n"

if [ "${MCCA_NO_START:-}" != "1" ] && ask "Start the guided setup now?" y; then
  exec "${LAUNCHER}" start </dev/tty
fi
