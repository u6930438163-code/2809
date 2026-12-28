import {
  canonicalStringify,
  sha256,
  type AttestationVerdict,
  type ClaimedAgentOutput,
  type ZeroFabricationEvidence,
} from './types';

export class ZeroFabricationError extends Error {
  constructor(public readonly violations: string[]) {
    super(`Zero-Fabrication Gate rejected commit: ${violations.join(' | ')}`);
    this.name = 'ZeroFabricationError';
  }
}

/**
 * Enforces strict alignment between agent claims and real runtime/host evidence.
 * Prevents simulated online flags, fabricated OS upgrades, or inflated hardware telemetry
 * from ever being committed into the deterministic WAL mesh.
 */
export function verifyZeroFabrication(
  claim: ClaimedAgentOutput,
  evidence: ZeroFabricationEvidence
): AttestationVerdict {
  const violations: string[] = [];

  if (evidence.simulated === true) {
    violations.push('SIMULATED_EXECUTION_FORBIDDEN');
  }

  if (claim.declaredOnline === true) {
    if (!evidence.credentialsPresent) {
      violations.push('FABRICATED_ONLINE_WITHOUT_CREDENTIALS');
    }
    if (evidence.probeExitCode !== undefined && evidence.probeExitCode !== 0) {
      violations.push(`FABRICATED_ONLINE_WITH_FAILED_PROBE (exitCode=${evidence.probeExitCode})`);
    }
  }

  if (
    claim.declaredOsCodename &&
    evidence.observedOsCodename &&
    claim.declaredOsCodename.toLowerCase() !== evidence.observedOsCodename.toLowerCase()
  ) {
    violations.push(
      `OS_MISMATCH (claimed=${claim.declaredOsCodename}, observed=${evidence.observedOsCodename})`
    );
  }

  if (
    typeof claim.declaredRamMb === 'number' &&
    typeof evidence.observedRamMb === 'number' &&
    claim.declaredRamMb > evidence.observedRamMb * 1.05
  ) {
    violations.push(
      `RAM_INFLATION (claimed=${claim.declaredRamMb}MB, observed=${evidence.observedRamMb}MB)`
    );
  }

  if (!claim.stateKey || !/^[a-zA-Z0-9._:/-]{1,128}$/.test(claim.stateKey)) {
    violations.push('INVALID_STATE_KEY');
  }

  const evidenceDigest = sha256(canonicalStringify(evidence));
  return {
    verified: violations.length === 0,
    violations,
    evidenceDigest,
  };
}
