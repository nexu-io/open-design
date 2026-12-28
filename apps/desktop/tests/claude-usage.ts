// Smoke only. Keep a fixed set of numbers. Provider text, IDs, paths and tool
// inputs must never reach the smoke report.
export function claudeUsage() {
  const counts: Record<string, number> = {};
  const first = new Map<string, { used: number; reset: number }>();
  const count = (key: string, n: unknown) => {
    if (typeof n === "number" && Number.isSafeInteger(n) && n >= 0) counts[key] = n;
  };
  return {
    counts,
    observe(frame, send) {
      if (frame.type === "system" && frame.subtype === "init")
        send({ type: "control_request", request_id: "smoke-context", request: { subtype: "get_context_usage" } });
      if (frame.type === "control_response" && frame.response?.request_id === "smoke-context") {
        const rows = frame.response.response?.categories;
        if (Array.isArray(rows)) for (const row of rows) {
          if (row.id === "system_prompt" || row.name === "System prompt") count("systemPrompt", row.tokens);
          if (row.id === "mcp_tools" || row.name === "MCP tools") count("mcpTools", row.tokens);
          if (row.id === "system_tools" || row.name === "System tools") count("systemTools", row.tokens);
        }
      }
      if (frame.type === "result") {
        count("uncachedInput", frame.usage?.input_tokens);
        count("cacheRead", frame.usage?.cache_read_input_tokens);
        count("cacheWrite", frame.usage?.cache_creation_input_tokens);
        count("output", frame.usage?.output_tokens);
        if (counts.uncachedInput !== undefined && counts.cacheRead !== undefined && counts.cacheWrite !== undefined)
          counts.input = counts.uncachedInput + counts.cacheRead + counts.cacheWrite;
      }
      if (frame.type !== "rate_limit_event") return;
      for (const name of ["five_hour", "seven_day"]) {
        const window = frame.rate_limit_info?.unifiedWindows?.[name];
        const used = window?.utilization, reset = window?.resetsAt;
        if (!Number.isFinite(used) || used < 0 || used > 1 || !Number.isSafeInteger(reset)) continue;
        const start = first.get(name);
        if (!start) first.set(name, { used, reset });
        else if (start.reset === reset && used >= start.used)
          counts[name + "DeltaPct"] = Math.round((used - start.used) * 10000) / 100;
      }
    },
  };
}
