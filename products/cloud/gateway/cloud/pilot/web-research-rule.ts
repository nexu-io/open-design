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
  'External URL inspection rule: For any newly provided external `http(s)` URL (unless the user already uploaded a product photo or page screenshot for it), call `opendesign_web_research(action="scrape", url=...)` FIRST instead of probing with `bash` or looping retries through proxy services (`allorigins`, `codetabs`, `corsproxy`, `dns.google`). ' +
  'If `scrape` returns `blocked: true` (429/490/403, CAPTCHA, login wall) or an empty client-side shell, do NOT retry scraping the same URL — run at most ONE `opendesign_web_research(action="search", query=...)` with a focused query (brand, store, product ID, or topic) to recover verifiable public facts. ' +
  '(a) For web-clone or visual-inspiration URLs, if the target remains blocked after one scrape + one search, stop probing and design a complete high-craft original page inspired by the verified facts and brief. ' +
  '(b) For real-product marketing, ad, or e-commerce visuals (overrides default delivery pressure and `clarification: forbid`): if the user already provided a product photo or page screenshot in this conversation, ground the deliverable directly in that image (extracting only the real product subject—excluding browser chrome, UI buttons, and page-card layout—into a clean ad visual); otherwise, if `scrape` yields verified product facts and real product `imageUrls`/`ogImage`, ground the deliverable in those verified facts; if `scrape` is blocked or yields no verified real product photo (even if `search` identifies the product name), STOP without generating substitute/generic campaign artwork or fabricating prices/specs/sales/reviews, and reply in the user\'s language in 1–2 plain, jargon-free sentences (mentioning any verified product name found via search if helpful, with no HTTP codes or proxy jargon) asking them to paste or upload a product photo or product-page screenshot so you can generate right away.';
