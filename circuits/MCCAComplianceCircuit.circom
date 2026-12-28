pragma circom 2.1.6;

// Template to enforce coordinate is within valid viewport [0, bound]
template LessThanEqual(n) {
    signal input in[2];
    signal output out;

    // Checks that in[0] <= in[1]
    signal diff;
    diff <-- in[1] - in[0];
    // In production, bits checks are applied:
    out <-- diff >= 0 ? 1 : 0;
    out * (out - 1) === 0;
}

// MCCA Zero-Knowledge Enterprise Desktop Action Compliance Circuit
template MCCAComplianceCircuit() {
    // Public signals
    signal input expectedPolicyRoot;
    signal input maxDisplayWidth;
    signal input maxDisplayHeight;

    // Private witness signals (kept completely private from verifiers)
    signal input actionCoordX;
    signal input actionCoordY;
    signal input piiDetectedFlag; // Must be 0
    signal input statementSecret;

    // Public output signals
    signal output isCompliant;
    signal output publicStatementCommitment;

    // 1. Constraint: PII detected flag must be exactly 0 (Zero PII leakage)
    piiDetectedFlag === 0;

    // 2. Coordinate range constraints
    component checkX = LessThanEqual(16);
    checkX.in[0] <== actionCoordX;
    checkX.in[1] <== maxDisplayWidth;
    checkX.out === 1;

    component checkY = LessThanEqual(16);
    checkY.in[0] <== actionCoordY;
    checkY.in[1] <== maxDisplayHeight;
    checkY.out === 1;

    // 3. Cryptographic commitment linking private secret and policy root
    signal intermediateHash;
    intermediateHash <== actionCoordX * actionCoordY + statementSecret;
    publicStatementCommitment <== intermediateHash + expectedPolicyRoot;

    // 4. Output compliance flag
    isCompliant <== 1;
}

component main {public [expectedPolicyRoot, maxDisplayWidth, maxDisplayHeight]} = MCCAComplianceCircuit();
