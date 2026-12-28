#!/usr/bin/env bash
# Homebrew test used by CI (macOS and Linux): real brew commands, no simulation.
#   packaging/homebrew/ci-test.sh <new package tarball>
# 1. taps a local copy of this repository's Formula/ as ms1963/mcca and installs the committed formula
#    (a published release from the npm registry),
# 2. points the tapped formula at the locally built tarball and runs brew upgrade (or reinstall for the same version),
# 3. brew test, brew style, brew audit --strict, the package smoke test (install channel, MCP config with stable opt paths),
# 4. brew uninstall: the command is gone, ~/.mcca data stays.
set -euo pipefail
TGZ="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_NO_ENV_HINTS=1 HOMEBREW_NO_ANALYTICS=1
step() { echo; echo "==> $*"; }
version_of() { tar -xzOf "$1" package/package.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).version))'; }

step "Homebrew $(brew --version | head -1), prefix $(brew --prefix)"
NEW="$(version_of "$TGZ")"
OLD="$(sed -n 's#^  url ".*/mcca-\([0-9][^"]*\)\.tgz"$#\1#p' "$REPO/Formula/mcca.rb")"
echo "committed formula: $OLD, local build: $NEW"

step "Tap a local copy of Formula/ as ms1963/mcca"
TAP_SRC="$(mktemp -d)"
cp -R "$REPO/Formula" "$TAP_SRC/"
git -C "$TAP_SRC" init -q
git -C "$TAP_SRC" add Formula
git -C "$TAP_SRC" -c user.name=ci -c user.email=ci@example.invalid commit -qm "mcca $OLD"
brew untap ms1963/mcca >/dev/null 2>&1 || true
brew tap ms1963/mcca "$TAP_SRC"

step "brew install ms1963/mcca/mcca (committed formula, mcca $OLD from the npm registry)"
brew install ms1963/mcca/mcca
export PATH="$(brew --prefix)/bin:$PATH"
mcca --version | tee v.txt
grep -q "v$OLD" v.txt
node -e 'const [a,b]=process.versions.node.split(".").map(Number);if(!(a>=24||(a===22&&b>=13)||(a===23&&b>=4))){console.error("brew node too old: "+process.versions.node);process.exit(1)}'
echo "Homebrew Node.js $(node -v) at $(command -v node)"
mkdir -p "$HOME/.mcca" && echo keep > "$HOME/.mcca/ci-keep.txt"

step "Point the tapped formula at the local build ($NEW) and upgrade"
TAPDIR="$(brew --repository ms1963/mcca)"
SHA="$( (command -v sha256sum >/dev/null && sha256sum "$TGZ" || shasum -a 256 "$TGZ") | cut -d' ' -f1)"
node "$REPO/scripts/update-formula.mjs" "$NEW" --url "file://$TGZ" --sha256 "$SHA" --formula "$TAPDIR/Formula/mcca.rb"
git -C "$TAPDIR" -c user.name=ci -c user.email=ci@example.invalid commit -qam "mcca $NEW (local build)"
if [ "$OLD" = "$NEW" ]; then
  echo "::notice::The committed formula already has version $NEW; using brew reinstall instead of brew upgrade."
  brew reinstall ms1963/mcca/mcca
else
  brew upgrade ms1963/mcca/mcca
fi
mcca --version | tee v.txt
grep -q "v$NEW" v.txt

step "brew test / style / audit"
brew test ms1963/mcca/mcca
brew style ms1963/mcca/mcca
brew audit --strict ms1963/mcca/mcca

step "Smoke test of the Homebrew install"
MCCA_SMOKE_EXPECT_INSTALL=homebrew node "$REPO/scripts/smoke-package.mjs" mcca

step "Old versions are removed by brew cleanup"
brew cleanup mcca || true
ls "$(brew --cellar)/mcca"
if [ "$OLD" != "$NEW" ] && [ -e "$(brew --cellar)/mcca/$OLD" ]; then echo "old Cellar version still there" >&2; exit 1; fi

step "brew uninstall: command gone, user data kept"
brew uninstall mcca
hash -r
if command -v mcca >/dev/null 2>&1; then echo "mcca is still on PATH: $(command -v mcca)" >&2; exit 1; fi
test ! -e "$(brew --cellar)/mcca"
test -f "$HOME/.mcca/ci-keep.txt"
rm -f "$HOME/.mcca/ci-keep.txt"
brew untap ms1963/mcca
echo; echo "HOMEBREW TEST PASSED"
