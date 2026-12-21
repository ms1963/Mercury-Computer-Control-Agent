export const de = {
  common: {
    ready: 'Bereit',
    running: 'Wird ausgeführt',
    paused: 'Pausiert',
    stopped: 'Gestoppt',
    error: 'Fehler: {{message}}',
    success: 'Vorgang erfolgreich abgeschlossen.',
    warning: 'Warnung: {{warning}}',
    confirm: 'Bitte bestätigen Sie diese Aktion (j/n): '
  },
  cli: {
    welcome: 'Mercury Computer Control Agent (MCCA) Enterprise Shell v{{version}}',
    status: 'Systemstatus: {{status}} | Betriebssystem: {{os}} | Bildschirm: {{width}}x{{height}}',
    commandPrompt: 'mcca [{{locale}}]> ',
    unknownCommand: 'Unbekannter Befehl: {{cmd}}. Geben Sie "help" ein, um verfügbare Befehle anzuzeigen.',
    helpTitle: 'Verfügbare MCCA CLI-Befehle:',
    switchingLocale: 'Sprache gewechselt zu {{localeName}} ({{locale}}).'
  },
  agent: {
    goalStarted: 'Führe autonomes Desktop-Ziel aus: "{{goal}}"',
    goalCompleted: 'Desktop-Ziel erfolgreich in {{steps}} Schritten erreicht ({{durationMs}}ms).',
    goalFailed: 'Autonome Ausführung abgebrochen: {{reason}}',
    stepExecuting: 'Schritt {{stepIndex}}: {{action}} bei ({{x}}, {{y}})',
    settlingUI: 'Warte auf Stabilisierung der Benutzeroberfläche und DOM-Elemente...'
  },
  safety: {
    riskSafe: 'Aktionsrisiko: NIEDRIG (Deterministische sichere Ausführung)',
    riskApproval: 'Aktionsrisiko: MITTEL (Erfordert Bedienerfreigabe für Ziel: {{target}})',
    riskBlocked: 'Aktionsrisiko: KRITISCH (Blockiert: Zerstörerischer Befehl "{{command}}" durch Sicherheitsrichtlinie untersagt)',
    killSwitchEngaged: 'NOT-AUS-SCHALTER AKTIVIERT! Sämtliche virtuellen Eingaben und Agentenprozesse gestoppt.',
    piiDetected: 'PII-Schutz: Sensible Daten maskiert (Muster: {{type}}).'
  },
  voice: {
    listening: 'Warte auf Sprachbefehle...',
    wakeWordDetected: 'Aktivierungswort erkannt: {{wakeWord}}. Verarbeite Anweisung...',
    speaking: 'Sprachausgabe wird synthetisiert...',
    bargeIn: 'Bediener hat Sprachausgabe unterbrochen. Wiedergabe gestoppt.'
  },
  multiseat: {
    seatCreated: 'Virtueller Desktop-Arbeitsplatz "{{seatName}}" auf Bildschirm {{display}} initialisiert.',
    stealthDispatch: 'Hintergrundaktion {{action}} an Arbeitsplatz {{seatId}} gesendet, ohne den Hauptcursor zu bewegen.',
    foregroundStolenWarning: 'Physischer Cursorschutz aktiv: Verhindere Fokusdiebstahl durch Hintergrundfenster.'
  },
  zk: {
    proofGenerated: 'zk-SNARK Groth16-Compliance-Beweis generiert (R1CS-Bedingungen erfüllt: {{constraints}}).',
    piiConstraintVerified: 'Null-PII-Bedingung verifiziert: piiDetectedFlag = 0.'
  }
};
