import type { ActionPrimitive } from '../../types/action.ts';

export type ActivityRiskLevel = 'SAFE' | 'REQUIRES_APPROVAL' | 'CRITICAL_BLOCKED';

export type DangerCategory =
  | 'DESTRUCTIVE_FILE_SYSTEM'
  | 'PRIVILEGE_ESCALATION'
  | 'FINANCIAL_TRANSACTION'
  | 'SECURITY_CONFIGURATION'
  | 'DATA_EXFILTRATION'
  | 'SYSTEM_TERMINATION'
  | 'CRITICAL_SYSTEM_DAMAGE';

export interface ActivityRiskAssessment {
  riskLevel: ActivityRiskLevel;
  category?: DangerCategory;
  reason: string;
  recommendedAction: 'ALLOW' | 'REQUEST_USER_APPROVAL' | 'ABORT_AND_ALERT';
}

/** Programs the model may start without asking (no arguments). Override with MCCA_LAUNCH_ALLOW ("none" = always ask). */
export const DEFAULT_LAUNCH_ALLOW = [
  'xcalc', 'gnome-calculator', 'kcalc', 'galculator', 'qalculate-gtk', 'calc', 'calc.exe', 'Calculator',
  'gedit', 'gnome-text-editor', 'kate', 'kwrite', 'mousepad', 'xed', 'pluma', 'leafpad', 'notepad', 'notepad.exe', 'TextEdit',
  'libreoffice', 'soffice', 'xclock', 'xeyes',
];

/** Shells, interpreters and system tools: starting them directly would bypass the typed-text guardrails. */
const LAUNCH_BLOCKED = new Set([
  'sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'cmd', 'powershell', 'pwsh', 'wscript', 'cscript', 'mshta',
  'rundll32', 'regsvr32', 'reg', 'regedit', 'python', 'python3', 'py', 'node', 'deno', 'bun', 'perl', 'ruby', 'php', 'lua',
  'osascript', 'sudo', 'su', 'doas', 'pkexec', 'runas', 'env', 'xargs', 'nohup', 'setsid', 'rm', 'del', 'dd', 'shred',
  'shutdown', 'reboot', 'halt', 'poweroff', 'kill', 'pkill', 'killall', 'taskkill', 'format', 'diskpart', 'curl', 'wget',
  'nc', 'ncat', 'netcat', 'ssh', 'scp', 'sftp', 'ftp', 'telnet', 'systemctl', 'launchctl', 'schtasks', 'crontab', 'at',
  'bcdedit', 'vssadmin', 'wmic', 'certutil', 'bitsadmin', 'chmod', 'chown', 'fdisk', 'parted',
]);

/** Plain program name: letters, digits, space, . _ + - ; no path separators, quotes or shell syntax. */
const LAUNCH_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,63}$/;

export function launchAllowList(env: NodeJS.ProcessEnv = process.env): string[] {
  const raw = env.MCCA_LAUNCH_ALLOW;
  if (raw === undefined || raw.trim() === '') return DEFAULT_LAUNCH_ALLOW;
  if (/^(none|off|0|false)$/i.test(raw.trim())) return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

/** Classifies a launch_app action: invalid or blocked names never run, allow-listed ones run, the rest need approval. */
export function assessLaunch(app: string, args: string[] = [], env: NodeJS.ProcessEnv = process.env): ActivityRiskAssessment {
  if (!LAUNCH_NAME.test(app)) {
    return {
      riskLevel: 'CRITICAL_BLOCKED',
      category: 'CRITICAL_SYSTEM_DAMAGE',
      reason: `"${app.slice(0, 80)}" is not a plain program name (paths and shell syntax are not allowed).`,
      recommendedAction: 'ABORT_AND_ALERT',
    };
  }
  const base = app.toLowerCase().replace(/\.(exe|com|bat|cmd|ps1|app)$/, '');
  if (LAUNCH_BLOCKED.has(base) || /^python\d/.test(base) || /^mkfs(\.|$)/.test(base)) {
    return {
      riskLevel: 'CRITICAL_BLOCKED',
      category: 'PRIVILEGE_ESCALATION',
      reason: `Starting "${app}" directly is not allowed: shells, interpreters and system tools would bypass the guardrails.`,
      recommendedAction: 'ABORT_AND_ALERT',
    };
  }
  const allowed = launchAllowList(env).some((a) => a.toLowerCase() === app.toLowerCase());
  if (allowed && args.length === 0) {
    return { riskLevel: 'SAFE', reason: `Starting allow-listed program "${app}".`, recommendedAction: 'ALLOW' };
  }
  return {
    riskLevel: 'REQUIRES_APPROVAL',
    category: 'SECURITY_CONFIGURATION',
    reason: args.length
      ? `Start program "${app}" with ${args.length} argument(s).`
      : `Start program "${app}" (not in the launch allow-list MCCA_LAUNCH_ALLOW).`,
    recommendedAction: 'REQUEST_USER_APPROVAL',
  };
}

/**
 * Text as a shell would see it for pattern matching: NFKC folds full-width and other compatibility
 * forms ("\uFF52\uFF4D" -> "rm"), and invisible format characters (zero-width space/joiners, word joiner,
 * BOM, soft hyphen) are removed so they cannot split a command name.
 */
export function normalizeForMatching(text: string): string {
  return text.normalize('NFKC').replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '');
}

/** Normalised key name for comparisons ("del" / "DELETE" -> "delete", "BackSpace" -> "backspace"). */
function keyName(key: string): string {
  const k = key.toLowerCase();
  return k === 'del' ? 'delete' : k;
}

/**
 * RiskClassifier analyzes actions, typed text, commands, and target UI semantics
 * to identify potentially dangerous activities requiring operator approval.
 */
export class RiskClassifier {
  // Critical blocked patterns that can never be executed
  private criticalBlockedPatterns = [
    { regex: /(?:format\s+[a-zA-Z]:|mkfs(?:\.[a-z0-9]+)?\s+\/dev\/|\bFormat-Volume\b|\bClear-Disk\b)/i, reason: 'Drive formatting / filesystem wipe' },
    { regex: /dd\s+if=(?:\/dev\/(?:zero|urandom|null))\s+of=\/dev\/(?:sd[a-z]|nvme[0-9])/i, reason: 'Raw device block overwrite' },
    // ":(){ :|:& };:" with any spacing (the former pattern treated "()" as an empty group and never matched).
    { regex: /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, reason: 'Shell fork-bomb denial-of-service' },
    // rm (any flags) aimed at /, /*, ~, $HOME or the Windows system folders, and --no-preserve-root anywhere.
    {
      regex: /\brm\s+(?:-{1,2}[\w-]+\s+)*(?:\/\*?|~\/?\*?|\$HOME\/?\*?|C:\\Windows|C:\\System32)(?=\s|$)|--no-preserve-root/i,
      reason: 'Root/home/system core deletion command',
    },
  ];

  // Potentially dangerous patterns requiring explicit operator approval
  private dangerousApprovalPatterns = [
    // Destructive file system
    {
      category: 'DESTRUCTIVE_FILE_SYSTEM' as DangerCategory,
      // rm with any flag group containing r/R/f (-rfv, -Rf, -r -f), long forms, PowerShell Remove-Item -Recurse/-Force,
      // cmd rd/rmdir /s, del /f|/s|/q, shred, find -delete, destructive git commands, diskpart and SQL drops.
      regex:
        /\brm\s+(?:-{1,2}[\w-]+\s+)*-[a-z]*[rf]|\brm\s+(?:-{1,2}[\w-]+\s+)*--(?:recursive|force)\b|\b(?:Remove-Item|ri)\b[^\n]*\s-(?:Recurse|Force)\b|\b(?:rd|rmdir)\s+\/s\b|\bdel\s+\/[fsq]\b|\bunlink\s+|\bshred\s+-|\bfind\b[^\n]*\s-delete\b|\bgit\s+(?:clean\s+-[a-z]*f|reset\s+--hard\b|push\b[^\n]*\s(?:--force\b|-f\b))|\bdiskpart\b|\bdrop\s+(?:database|table)\b|\btruncate\s+table\b/i,
      reason: 'Irreversible deletion or truncation of files, folders, or databases.',
    },
    // Privilege escalation
    {
      category: 'PRIVILEGE_ESCALATION' as DangerCategory,
      regex: /\b(?:sudo\b|su\s+-|runas\s+\/user|powershell\s+.*-executionpolicy\s+bypass|chmod\s+777|chown\s+root)\b/i,
      reason: 'Administrative or elevated root/system privileges requested.',
    },
    // Security and system config
    {
      category: 'SECURITY_CONFIGURATION' as DangerCategory,
      regex: /\b(?:passwd\b|net\s+user|ufw\s+disable|iptables\s+-F|reg\s+(?:add|delete)|Set-MpPreference\s+-DisableRealtimeMonitoring)\b/i,
      reason: 'Modification of passwords, user accounts, firewall, or endpoint security.',
    },
    // Remote exfiltration / sockets
    {
      category: 'DATA_EXFILTRATION' as DangerCategory,
      regex: /\b(?:curl\s+.*-(?:d|F|T)|wget\s+--post|nc\s+-[lpe]|ncat\s+|scp\s+|sftp\s+)\b/i,
      reason: 'Outbound network transmission of local data or establishing reverse shells.',
    },
    // Download-and-run: a fetched script piped into a shell or interpreter, or PowerShell Invoke-Expression
    {
      category: 'PRIVILEGE_ESCALATION' as DangerCategory,
      regex:
        /\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash|python3?|perl|ruby|node|iex|Invoke-Expression)\b|\b(?:iex|Invoke-Expression)\b/i,
      reason: 'Downloads and runs code, or evaluates a string as PowerShell code.',
    },
    // System termination
    {
      category: 'SYSTEM_TERMINATION' as DangerCategory,
      regex: /\b(?:kill\s+-9|taskkill\s+\/f|shutdown\s+[-/](?:s|r|h|p)|reboot\b|init\s+0|systemctl\s+(?:poweroff|reboot|halt)|Stop-Computer|Restart-Computer)\b|\bStop-Process\b[^\n]*\s-Force\b/i,
      reason: 'Forceful termination of system processes, reboot, or shutdown.',
    },
  ];

  // Sensitive UI button labels that trigger financial or account changes
  private dangerousUIKeywords = [
    {
      category: 'FINANCIAL_TRANSACTION' as DangerCategory,
      keywords: ['place order', 'submit payment', 'pay now', 'buy now', 'confirm purchase', 'transfer funds', 'wire transfer'],
      reason: 'Executing financial transaction, checkout, or monetary transfer.',
    },
    {
      category: 'SECURITY_CONFIGURATION' as DangerCategory,
      keywords: ['delete account', 'reset password', 'disable 2fa', 'revoke token', 'regenerate api key', 'factory reset'],
      reason: 'Irreversible account modification or security credential reset.',
    },
  ];

  /**
   * Assesses the safety and security risk of an action.
   */
  public assess(
    action: ActionPrimitive,
    targetContext?: { windowTitle?: string; targetElementLabel?: string }
  ): ActivityRiskAssessment {
    // 1. Inspect text for typed keyboard actions
    if (action.type === 'key_type_text') {
      const text = normalizeForMatching(action.text);

      // Check critical blocked
      for (const crit of this.criticalBlockedPatterns) {
        if (crit.regex.test(text)) {
          return {
            riskLevel: 'CRITICAL_BLOCKED',
            category: 'CRITICAL_SYSTEM_DAMAGE',
            reason: `Critical system destruction threat detected: ${crit.reason}`,
            recommendedAction: 'ABORT_AND_ALERT',
          };
        }
      }

      // Check dangerous requiring approval
      for (const dang of this.dangerousApprovalPatterns) {
        if (dang.regex.test(text)) {
          return {
            riskLevel: 'REQUIRES_APPROVAL',
            category: dang.category,
            reason: dang.reason,
            recommendedAction: 'REQUEST_USER_APPROVAL',
          };
        }
      }
    }

    // 2. Inspect keyboard shortcuts (key names compared case-insensitively: planners send "delete", "Delete", "del")
    if (action.type === 'key_press') {
      const mods = new Set((action.modifiers || []).map((m) => m.toLowerCase()));
      const key = keyName(action.key);
      if (mods.has('ctrl') && mods.has('alt') && (key === 'delete' || key === 'backspace')) {
        return {
          riskLevel: 'CRITICAL_BLOCKED',
          category: 'CRITICAL_SYSTEM_DAMAGE',
          reason: key === 'delete' ? 'Ctrl+Alt+Delete is strictly blocked.' : 'Ctrl+Alt+Backspace (kills the X server) is strictly blocked.',
          recommendedAction: 'ABORT_AND_ALERT',
        };
      }
    }

    // 2b. Program starts
    if (action.type === 'launch_app') return assessLaunch(action.app, action.args ?? []);

    // 3. Inspect target UI element label for mouse clicks (e.g. "Submit Payment", "Delete Account")
    if (action.type === 'mouse_click' && targetContext?.targetElementLabel) {
      const labelLower = targetContext.targetElementLabel.toLowerCase();
      for (const uiDanger of this.dangerousUIKeywords) {
        if (uiDanger.keywords.some(kw => labelLower.includes(kw))) {
          return {
            riskLevel: 'REQUIRES_APPROVAL',
            category: uiDanger.category,
            reason: `${uiDanger.reason} (Triggered by element: "${targetContext.targetElementLabel}")`,
            recommendedAction: 'REQUEST_USER_APPROVAL',
          };
        }
      }
    }

    return {
      riskLevel: 'SAFE',
      reason: 'Routine benign UI action.',
      recommendedAction: 'ALLOW',
    };
  }
}
