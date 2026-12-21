export const en = {
  common: {
    ready: 'Ready',
    running: 'Running',
    paused: 'Paused',
    stopped: 'Stopped',
    error: 'Error: {{message}}',
    success: 'Operation completed successfully.',
    warning: 'Warning: {{warning}}',
    confirm: 'Please confirm this action (y/n): '
  },
  cli: {
    welcome: 'Mercury Computer Control Agent (MCCA) Enterprise Shell v{{version}}',
    status: 'System Status: {{status}} | OS: {{os}} | Screen: {{width}}x{{height}}',
    commandPrompt: 'mcca [{{locale}}]> ',
    unknownCommand: 'Unknown command: {{cmd}}. Type "help" for a list of available commands.',
    helpTitle: 'Available MCCA CLI Commands:',
    switchingLocale: 'Switched language to {{localeName}} ({{locale}}).'
  },
  agent: {
    goalStarted: 'Executing autonomous desktop goal: "{{goal}}"',
    goalCompleted: 'Successfully achieved desktop goal in {{steps}} steps ({{durationMs}}ms).',
    goalFailed: 'Autonomous execution halted: {{reason}}',
    stepExecuting: 'Step {{stepIndex}}: {{action}} at ({{x}}, {{y}})',
    settlingUI: 'Waiting for UI rendering and DOM elements to settle...'
  },
  safety: {
    riskSafe: 'Action risk: LOW (Deterministic safe execution)',
    riskApproval: 'Action risk: MEDIUM (Requires operator approval for target: {{target}})',
    riskBlocked: 'Action risk: CRITICAL (Blocked: Destructive command "{{command}}" prohibited by security policy)',
    killSwitchEngaged: 'EMERGENCY KILL-SWITCH ENGAGED! Halting all virtual input and agent processes.',
    piiDetected: 'PII Shield: Redacted sensitive string (pattern: {{type}}).'
  },
  voice: {
    listening: 'Listening for voice commands...',
    wakeWordDetected: 'Wake word detected: {{wakeWord}}. Processing instruction...',
    speaking: 'Synthesizing voice response...',
    bargeIn: 'Operator interrupted speech. Stopping playback.'
  },
  multiseat: {
    seatCreated: 'Virtual desktop seat "{{seatName}}" initialized on display {{display}}.',
    stealthDispatch: 'Dispatched background action {{action}} to seat {{seatId}} without moving primary cursor.',
    foregroundStolenWarning: 'Physical cursor protection active: Preventing background window from stealing focus.'
  },
  zk: {
    proofGenerated: 'zk-SNARK Groth16 compliance proof generated (R1CS constraints satisfied: {{constraints}}).',
    piiConstraintVerified: 'Zero-PII constraint verified: piiDetectedFlag = 0.'
  }
};
