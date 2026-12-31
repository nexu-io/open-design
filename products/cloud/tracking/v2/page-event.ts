import type { V2Page, V2PageScene, V2ReferrerKind } from './enums.ts';

export interface V2PageViewedProps {
  page: V2Page;
  scene?: V2PageScene;
  work_id?: string;
  template_id?: string;
  share_id?: string;
  is_owner_view?: boolean;
  referrer_kind?: V2ReferrerKind;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  ref_share_id?: string;
  ref_work_id?: string;
  referral_code?: string;
  load_ms?: number;
}
