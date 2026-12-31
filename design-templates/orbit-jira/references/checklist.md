# Orbit · Jira briefing checklist

Run this before the canonical filesystem or `text_artifact` handoff. P0 = must pass; P1 = should pass; P2 = nice to have.

## P0 — must pass

- [ ] **Every issue on the page came from Jira.** Keys, summaries, statuses, priorities, assignees, and dates match what the connector returned. No sample issue from `example.html` (`PAY-…`) survives in the output.
- [ ] **No invented numbers.** The sprint counts are tallies of returned issues per status category, and they add up to the sprint's issue total. If the whole sprint could not be read, the bar and legend are removed instead of showing partial counts. No story points, velocity, percentages, or burndown unless Jira returned them — and the page has no slot for them.
- [ ] **Missing data is removed or labelled, never guessed.** No active sprint → no sprint block. No goal → no goal line. Empty field → `None` / `Unassigned` in the muted style, or the field pair is dropped. No changelog → no History block.
- [ ] **Lozenge colour follows the status category.** To Do → grey, In Progress → blue, Done → green. The lozenge text is the workflow's own status name.
- [ ] **Data came through Open Design's Jira connector.** Every Jira read went through `tools connectors`. No other Jira integration available to the agent (an MCP server, a CLI, a browser session) was used, even if it was already signed in.
- [ ] **Read-only.** Nothing was created, transitioned, commented on, or assigned in Jira while building the digest.
- [ ] **Bounded reads.** The open-work and 24-hour searches asked for 20 results or fewer. The sprint search asked for one page of up to 100 issues with only `status`, `priority`, and `assignee`, plus one page per status category when that page came back full. No project-wide or unbounded listing.
- [ ] **No names borrowed from the example.** The current user appears as `you` / `You` unless the request or connector data explicitly names them. Priya, Tomás, and Lena do not appear unless they are real people in the returned data.
- [ ] **Links are real or hidden.** `data-site` on `<body>` is the connected site's `https://` origin, or the attribute is removed so the "Open in Jira" links stay hidden. Never `example.atlassian.net`.
- [ ] **Structure matches `example.html`.** Same sections in the same order, same class names, same closing `<script>`. No sidebar, chart, extra group, or extra field.
- [ ] **Plain-language page.** No JQL, tool names, error text, HTTP codes, or account ids anywhere a reader can see.
- [ ] **No emoji as icons, no gradients, no web-font import.** Type, priority, flag, and theme marks are the inline SVGs from the example.
- [ ] **No `scrollIntoView()` calls.** It breaks the preview iframe.

## P1 — should pass

- [ ] **At most three rows per group**, ordered as `SKILL.md` describes. The first row of "Needs your attention" is opened by default; every other row is closed.
- [ ] **The second line of each row says why the issue is here**, in a short phrase a teammate would say out loud.
- [ ] **Empty groups read well.** Count `0` and one muted sentence instead of an empty box.
- [ ] **Descriptions are trimmed to two or three sentences** and keep the issue's own wording. Inline code stays in `<code>`.
- [ ] **Dates use one format** across the page (`12 May`, `11 May, 17:52`), in the user's time zone when it is known.
- [ ] **The tally on "Moved since yesterday" matches its rows.**
- [ ] **"What I checked today" is one or two sentences** and names what was quiet as well as what was reviewed.
- [ ] **Narrow widths hold.** At 375px wide the summary wraps onto a second line and nothing scrolls sideways.

## P2 — nice to have

- [ ] **Both themes read cleanly.** Toggle with `T` and check lozenge contrast in dark.
- [ ] **Keyboard works end to end.** `↑` / `↓` move the opened issue, `Enter` on a focused row opens it.
- [ ] **Avatar colours vary by person**, and the same person keeps one colour across the page.

## Anti-slop spot-check

Look at the page for two seconds. If it reads as a generic dashboard — big number tiles, a donut chart, cards with drop shadows — go back to `example.html`. The page is a short, dense list a person can act on before stand-up, and nothing else.
