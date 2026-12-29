// OpenTV creative-direction-review (9a3d4e37). The dialogue excerpts and MIT notice
// travel together in the JSON asset emitted by tsc, including in the API container.
import references from './adaptation.json' with { type: 'json' };

const guides = {
  breakdownSop: references.breakdownSop.join('\n'),
  screenwritingSop: references.screenwritingSop.join('\n'),
  dialogueSop: references.dialogueSop.join('\n'),
  directorSop: references.directorSop.join('\n'),
};

export function loadCreativeSopBundle() {
  return guides;
}

// Carry only grounded performance notes and dialogue into later passes.
// Old analyses and beats without a visible response can omit any of them.
export function beatEvidence(beat: { keyLine?: unknown; visibleAction?: unknown; reaction?: unknown }) {
  const evidence: { keyLine?: string; visibleAction?: string; reaction?: string } = {};
  for (const key of ['keyLine', 'visibleAction', 'reaction'] as const) {
    const value = beat[key];
    if (typeof value === 'string' && value.trim()) evidence[key] = value.trim();
  }
  return evidence;
}
