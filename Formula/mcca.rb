# Homebrew formula for MCCA (tap: brew tap ms1963/mcca https://github.com/ms1963/Mercury-Computer-Control-Agent).
# url and sha256 are updated for each release with: node scripts/update-formula.mjs <version>
class Mcca < Formula
  desc "AI agent operating the desktop through screenshots, mouse and keyboard"
  homepage "https://github.com/ms1963/Mercury-Computer-Control-Agent"
  url "https://registry.npmjs.org/@ms1963/mcca/-/mcca-0.10.1.tgz"
  sha256 "24802da11c47e0e4fc29e8b973f7d3a877977c398b2e278b99ac6cdb63adc627"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  def caveats
    <<~EOS
      Start the guided setup in your browser with:
        mcca start
      Settings, keys, memory and the audit log are kept in ~/.mcca (not removed by brew uninstall).
      On macOS, allow your terminal under System Settings > Privacy & Security > Screen Recording and Accessibility.
    EOS
  end

  test do
    ENV["MCCA_HOME"] = (testpath/".mcca").to_s
    assert_match "v#{version}", shell_output("#{bin}/mcca --version")
    assert_match "mcca start", shell_output("#{bin}/mcca help")

    # The MCP server answers "initialize" on stdin and exits when stdin closes.
    init = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05",' \
           '"capabilities":{},"clientInfo":{"name":"brew-test","version":"1"}}}'
    output = pipe_output("#{bin}/mcca mcp", "#{init}\n", 0)
    assert_match '"serverInfo"', output
    assert_match "\"version\":\"#{version}\"", output
  end
end
