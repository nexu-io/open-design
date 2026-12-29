import promptLocales from "./scenario-prompt-locales.json" with { type: "json" };

// Prompt text and brief terms used by both Studio and the scenario service.
export const scenarioPromptLocales: Record<string, { actions: Record<string, string>; terms: Record<string, string> }> = promptLocales;
