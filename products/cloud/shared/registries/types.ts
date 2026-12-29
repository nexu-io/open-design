/**
 * Browser-safe declarative contracts for OpenDesign registries and CI budget gates.
 */
import type { CatalogDimension } from '../model-catalog.ts';

export type JsonSchema = Record<string, unknown>;

export type StudioConcurrencyMode = 'none' | 'expected_revision' | 'revision_and_version';

export type StudioPostWriteHook = 'mark_building' | 'lint_html_timeline' | 'none';

export type StudioSchemaMode = 'inline' | 'on_demand';

export type StudioApprovalPolicy = 'none' | 'external_action' | 'billed';

export type ResponseEnvelopeKind = 'json' | 'multimodal_blocks' | 'playable_url';

export const gameAssetCatalogDimensions = {
  models_2d: '2d',
  models_3d: '3d',
  textures: 'texture',
  audio: 'audio',
} as const satisfies Record<string, CatalogDimension>;

type GameAssetCatalogKind = keyof typeof gameAssetCatalogDimensions;

export function isGameAssetCatalogKind(kind: unknown): kind is GameAssetCatalogKind {
  return typeof kind === 'string' && Object.hasOwn(gameAssetCatalogDimensions, kind);
}

export type CatalogKind =
  | 'templates'
  | 'skills'
  | 'design_systems'
  | GameAssetCatalogKind
  | 'workflows'
  | 'community'
  | 'html_community';

export interface StudioScenarioSpec {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
}

export interface StudioFilePolicy {
  readonly concurrency: StudioConcurrencyMode;
  readonly maxFilesPerBatch: number;
  readonly maxBatchBytes: number;
  readonly readonlyTemplateGuard: boolean;
  readonly postWriteHook: StudioPostWriteHook;
  readonly requiredLockFields: readonly string[];
}

export interface StudioOperationSpec {
  readonly id: string;
  readonly summary: string;
  readonly readOnly: boolean;
  readonly schemaMode: StudioSchemaMode;
  readonly inputSchema: JsonSchema;
  readonly asyncJob?: boolean;
  readonly approvalPolicy?: StudioApprovalPolicy;
  readonly responseEnvelope?: ResponseEnvelopeKind;
  /** Optional per-action read-only predicate for mixed tools such as WeChat status vs upload. */
  readonly readOnlySubActions?: readonly string[];
  /** Optional environment feature flag gating availability of advanced studio operations. */
  readonly featureFlag?: string;
}

export interface StudioShellGuiSpec {
  readonly routePrefix: string;
  readonly artifactKind: string;
  readonly composerIcon: string;
  readonly navOrder: number;
  readonly composerVisible: boolean;
}

export interface StudioSpec {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly scenarios: readonly StudioScenarioSpec[];
  readonly createConfigSchema: JsonSchema;
  readonly projectWriteActions?: readonly string[];
  readonly filePolicy: StudioFilePolicy;
  readonly versioning: { readonly supported: boolean };
  readonly verifiers: Readonly<Record<string, StudioOperationSpec>>;
  readonly actions: Readonly<Record<string, StudioOperationSpec>>;
  readonly workflow: { readonly startUri: string; readonly skillSlug: string };
  readonly runtime: { readonly engineId: string; readonly startup: 'eager' | 'lazy' };
  readonly shellGui: StudioShellGuiSpec;
}

export const KERNEL_GATE_LIMITS = Object.freeze({
  maxBaseTools: 15,
  maxSingleToolBytes: 5000,
  maxRegularDescriptionChars: 700,
  maxRedlineDescriptionChars: 1200,
  maxTotalPayloadBytes: 31540,
  maxInstructionsBytes: 2 * 1024,
  redlineTools: Object.freeze([
    'opendesign_capability_run',
    'opendesign_publish',
  ] as const),
});

export type KernelGateViolation = {
  rule: string;
  tool?: string;
  actual: number;
  limit: number;
  detail: string;
};

export type KernelGateReport = {
  ok: boolean;
  baseToolCount: number;
  totalPayloadBytes: number;
  maxSingleToolBytes: number;
  instructionsBytes: number;
  perTool: Array<{
    name: string;
    bytes: number;
    descriptionChars: number;
    descriptionLimit: number;
    isRedline: boolean;
  }>;
  violations: KernelGateViolation[];
};
