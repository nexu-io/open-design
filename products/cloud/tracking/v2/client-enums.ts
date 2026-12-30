export const V2_CLIENT_EVENT_NAMES = [
  'page_viewed',
  'element_viewed',
  'element_clicked',
  'search_finished',
  'work_load_finished',
] as const;
export type V2ClientEventName = (typeof V2_CLIENT_EVENT_NAMES)[number];
