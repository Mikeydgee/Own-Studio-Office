export interface DrawingGateFile {
  id: string;
  name: string;
  checkStatus: string;
  voided?: boolean;
}

export interface DrawingGateResult {
  ok: boolean;
  blocked: number;
  message: string;
}

export interface SignOffFinding {
  severity?: string;
  status?: string;
}

export const drawingGateBlockedMessage =
  'A drawing check has not been signed off. Open Drawings and complete the check before issuing or publishing.';

/** Every active drawing file needs a signed-off check. A project with no uploaded drawing files passes. */
export function evaluateDrawingGate(files: DrawingGateFile[]): DrawingGateResult {
  const active = (Array.isArray(files) ? files : []).filter((file) => file && !file.voided);
  if (active.length === 0) return { ok: true, blocked: 0, message: 'No drawing files need a check before issue.' };
  const blocked = active.filter((file) => file.checkStatus !== 'signed-off').length;
  if (blocked > 0) return { ok: false, blocked, message: drawingGateBlockedMessage };
  return { ok: true, blocked: 0, message: 'All active drawing files have a signed-off check.' };
}

/** Sign-off needs a complete check. Open high-severity findings need the owner's written reason. */
export function canSignOff({ status, findings }: { status: string; findings: SignOffFinding[] }): {
  allowed: boolean;
  needsReason: boolean;
  message: string;
} {
  if (status !== 'complete') {
    return { allowed: false, needsReason: false, message: 'Run the drawing check before sign-off.' };
  }
  const openHigh = (Array.isArray(findings) ? findings : []).filter((finding) =>
    finding && finding.status !== 'resolved' && finding.severity === 'high').length;
  if (openHigh > 0) {
    return {
      allowed: true,
      needsReason: true,
      message: `${openHigh} high-severity ${openHigh === 1 ? 'finding is' : 'findings are'} still open. Record an owner override reason or resolve ${openHigh === 1 ? 'it' : 'them'} before sign-off.`
    };
  }
  return { allowed: true, needsReason: false, message: 'Ready for owner sign-off.' };
}

const statusLabels: Record<string, string> = {
  unchecked: 'Waiting for check',
  queued: 'Check queued',
  running: 'Check running',
  complete: 'Check complete, awaiting sign-off',
  failed: 'Check failed, retry required',
  'signed-off': 'Signed off'
};

export function gateStateLabel(checkStatus: string): string {
  return Object.hasOwn(statusLabels, checkStatus) ? statusLabels[checkStatus] : 'Waiting for check';
}

export const drawingSupportNotice = 'Decision support. Check with building control or an approved inspector.';
