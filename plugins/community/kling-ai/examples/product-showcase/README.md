# Product Showcase Walkthrough

Example flow for generating a product showcase clip using Kling AI's Remote MCP:

1. **Preflight**
   - Call `who_am_i` on the user's selected endpoint (`kling-ai-global` at `https://kling.ai/mcp/plugin` or `kling-ai-cn` at `https://klingai.com/mcp/plugin`) to inspect supported models and parameters.
   - Call `query_membership_and_credits` to verify available credits.
2. **Confirm Parameters**
   - Present the prompt, model (`Kling 4.5 Preview`), `16:9` aspect ratio, `5s` duration, and draft mode to the user and wait for confirmation.
3. **Generate & Poll**
   - Submit a draft preview with `text_to_video` (or `image_to_video` when starting from a hero product still).
   - Poll `query_tasks` with exponential backoff until `works[].url` is returned.
   - If the user approves the draft motion, upgrade via `draft_to_final_video`.
