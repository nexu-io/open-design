// The runtime writes under agent/, but portable projects (including pre-#12
// projects) use sessions/. Prefer a continued conversation over its original.
export const RUNTIME_SESSIONS = 'agent/sessions';
export const PORTABLE_SESSIONS = 'sessions';
export const SESSION_DIRECTORIES = [RUNTIME_SESSIONS, PORTABLE_SESSIONS] as const;
