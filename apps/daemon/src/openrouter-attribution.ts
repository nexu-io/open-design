// OpenRouter app attribution headers, sent on every request to openrouter.ai
// so usage is credited to OpenDesign: https://openrouter.ai/docs/app-attribution
// `HTTP-Referer` is the app's URL and `X-OpenRouter-Title` its display name
// (`X-Title` is the legacy alias of `X-OpenRouter-Title`).
export const OPENROUTER_ATTRIBUTION_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'HTTP-Referer': 'https://open-design.ai',
  'X-OpenRouter-Title': 'OpenDesign',
});
