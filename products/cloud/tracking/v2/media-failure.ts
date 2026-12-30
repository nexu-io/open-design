/** Only an explicit AMR code identifies these failures. HTTP 409 and 503 have other causes. */
export function mediaSubmissionFailure(...codes: unknown[]) {
  for (const code of codes) {
    if (typeof code !== 'string') continue;
    switch (code.trim().toLowerCase()) {
      case 'upstream_request_state_unknown': // OpenTV's persisted job code
      case 'request_state_unknown':
        return { failureCode: 'request_state_unknown', failureCategory: 'infra' } as const;
      case 'server_busy':
        return { failureCode: 'server_busy', failureCategory: 'upstream' } as const;
    }
  }
}
