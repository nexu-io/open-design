import { describe, expect, it } from 'vitest';
import { trailerStepLabel } from './trailerStepLabel';

describe('trailerStepLabel', () => {
  it('names the clip being recorded when the run reports its clips', () => {
    expect(trailerStepLabel({ status: 'recording', recordedClips: 0, totalClips: 3 })).toEqual({ message: 'Recording gameplay ({current}/{total})…', values: { current: 1, total: 3 } });
    expect(trailerStepLabel({ status: 'recording', recordedClips: 1, totalClips: 3 }).values).toEqual({ current: 2, total: 3 });
    expect(trailerStepLabel({ status: 'recording', recordedClips: 3, totalClips: 3 }).values).toEqual({ current: 3, total: 3 });
  });

  it('keeps the plain step for runs without clip counts and for later steps', () => {
    expect(trailerStepLabel({ status: 'recording' })).toEqual({ message: 'Recording gameplay…' });
    expect(trailerStepLabel({ status: 'composing', recordedClips: 3, totalClips: 3 })).toEqual({ message: 'Cutting the trailer…' });
    expect(trailerStepLabel({ status: 'rendering' })).toEqual({ message: 'Rendering video…' });
  });
});
