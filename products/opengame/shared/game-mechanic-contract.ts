export type MechanicParams = Record<string, number>;

export type MechanicPreset = {
  label: string;
  labelZh: string;
  description: string;
  descriptionZh: string;
  parameters: MechanicParams;
};

type MechanicSummary = {
  mechanicId: string;
  title: string;
  titleZh: string;
  coreLoop: string;
  coreLoopZh: string;
  endCondition: string;
  endConditionZh: string;
  safeDefaults: MechanicParams;
};

export type MechanicMetadata = MechanicSummary & {
  presets: Record<'chill' | 'standard' | 'hardcore', MechanicPreset>;
};

export type MechanicCheck = {
  id: string;
  kind: 'rule' | 'balance';
  label: string;
  labelZh: string;
  pass: boolean;
  expected: string;
  actual: string;
  detail: string;
  detailZh: string;
};

export type MechanicReport = MechanicSummary & {
  ok: boolean;
  total: number;
  passed: number;
  failed: number;
  checks: MechanicCheck[];
};

export type MechanicAvailability<T> = { available: false } | ({ available: true } & T);
export type MechanicVerifyInput = { params?: MechanicParams; simulateBroken?: boolean };
