let processWebResearchEnabled = false;

/** Called by cloud server startup when `opendesign_web_research` (Firecrawl Cloud) is configured. */
export function setPilotWebResearchEnabled(enabled: boolean): void {
  processWebResearchEnabled = Boolean(enabled);
}

/** Whether `opendesign_web_research` is configured for Pilot turns in this process. */
export function isPilotWebResearchEnabled(): boolean {
  return processWebResearchEnabled;
}

export const EXTERNAL_URL_WEB_RESEARCH_RULE =
  'External web research & URL rule: Use `opendesign_web_research` for open-ended web research (`opendesign_web_research(action="search", query=...)`, running as many focused queries as the task genuinely requires) and for inspecting newly provided external `http(s)` URLs (`opendesign_web_research(action="scrape", url=...)`, optionally passing 2-letter `country` for geo-localized sites) instead of probing with `bash` or looping retries through proxy services (`allorigins`, `codetabs`, `corsproxy`, `dns.google`). ' +
  'When `scrape` returns `blocked: true` (429/490/403, CAPTCHA, login wall) or an empty client-side shell, do NOT retry scraping that same URL — fall back to `opendesign_web_research(action="search", query=...)` using a concise query built from the literal URL identifiers (`urlTokens`: site name + exact path slug/ID, avoiding guessed filler words); if the first query misses the exact target, refine concisely once, then stop spinning on that blocked URL. ' +
  '(a) For web-clone or visual-inspiration URLs, if the target remains blocked after fallback search, stop probing and design a complete high-craft original page inspired by the verified facts and brief. ' +
  '(b) For real-product marketing, ad, or e-commerce visuals (overrides default delivery pressure and `clarification: forbid`): if the user already provided a product photo or page screenshot in this conversation, ground the deliverable directly in that image (extracting only the real product subject—excluding browser chrome, UI buttons, and page-card layout—into a clean ad visual); otherwise, if `scrape` yields verified product facts and real product `imageUrls`/`ogImage`, ground the deliverable in those verified facts; if `scrape` is blocked or yields no verified real product photo (even if `search` identifies the product name), STOP without generating substitute/generic campaign artwork or fabricating prices/specs/sales/reviews, and reply in the user\'s language in 1–2 plain, jargon-free sentences (mentioning any verified product name found via search if helpful, with no HTTP codes or proxy jargon) asking them to paste or upload a product photo or product-page screenshot so you can generate right away.';
