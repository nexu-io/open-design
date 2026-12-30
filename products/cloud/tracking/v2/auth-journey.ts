import { V2_HOOK_IDS } from './enums.ts';
import {
  V2_AUTH_JOURNEY_STAGES,
  V2_AUTH_JOURNEY_TRANSPORTS,
  type V2AuthJourneyStage,
  type V2AuthJourneyTransport,
} from './auth-journey-enums.ts';
import type { V2HookId } from './enums.ts';

export interface V2AuthJourneyStageProps {
  journey_id: string;
  stage: V2AuthJourneyStage;
  transport: V2AuthJourneyTransport;
  hook_id?: V2HookId;
  entry_id?: string;
  attempt_id?: string;
}

const ID_FIELD = { type: 'string', maxLength: 128, pattern: /^[A-Za-z0-9._:@/-]+$/ } as const;

export const AUTH_JOURNEY_STAGE_EVENT_SPEC = {
  name: 'auth_journey_stage_reached',
  priority: 'P0',
  emitter: 'server',
  owner: 'opendesign_server',
  requireTraceId: false,
  fields: {
    journey_id: { type: 'uuid', required: true },
    stage: { type: 'enum', required: true, enumValues: V2_AUTH_JOURNEY_STAGES, enumGroup: 'auth_journey_stage_reached' },
    transport: { type: 'enum', required: true, enumValues: V2_AUTH_JOURNEY_TRANSPORTS, enumGroup: 'auth_journey_transport' },
    hook_id: { type: 'enum', enumValues: V2_HOOK_IDS, enumGroup: 'hook_id' },
    entry_id: ID_FIELD,
    attempt_id: ID_FIELD,
  },
} as const;
