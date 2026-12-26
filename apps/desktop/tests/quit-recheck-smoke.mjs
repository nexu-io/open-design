// Split fixtures keep each process independent, including the boot sentinel.
const mode = process.argv.at(-1);
if (mode === "before" || mode === "during") await import("./quit-transition.mjs");
else if (mode === "refresh") await import("./quit-refresh.mjs");
else if (mode === "--offline-start") await import("./support-smoke.mjs");
else await import("./quit-veto.mjs");
