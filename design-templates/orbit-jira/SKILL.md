---
name: orbit-jira
description: |
  Open Orbit briefing skill — selected by the Orbit pipeline when
  Jira is the user's only connected connector, or when the user
  explicitly scopes their daily digest to Jira. Pulls the past 24
  hours of issue movement, status transitions, assignments, and
  active-sprint progress from the user's authenticated Jira connection
  and renders the digest as a Jira-style issue list with a sprint
  summary. This skill should not be triggered manually — it is invoked
  by Orbit's daily-digest scheduler against live Jira data.
triggers:
  - "jira briefing"
  - "jira digest"
  - "sprint digest"
  - "jira 简报"
  - "冲刺汇总"
od:
  mode: prototype
  platform: desktop
  scenario: orbit
  preview:
    type: html
    entry: index.html
  design_system:
    requires: false
  example_prompt: "Generate today's Open Orbit Jira briefing. Jira is my only connected connector — pull yesterday's issue movement, status transitions, assignments, and active-sprint progress and render them as a Jira-style issue list with a sprint summary."
---

# Orbit · Jira Briefing

Single-connector Orbit template scoped to Jira.

## Source-of-truth protocol (read this first)

**Step 1.** Open and read the shipped `example.html` in this folder
before writing any output. That file is the canonical design — your
job is to **reproduce it**, not reinterpret it.

**Step 2.** Mirror the example's structure 1:1:
- Same DOM hierarchy and class names
- Same top line (Orbit breadcrumb + theme switch), exactly those items
- Same sprint summary block (name, dates, goal, three-part bar, legend)
- Same two issue groups in the same order ("Needs your attention" →
  "Moved since yesterday"), with the first issue opened by default
- Same issue-type marks, priority marks, and status lozenges
- Same `<script>` block at the end (open / theme / keyboard / Jira links)

**Step 3.** Replace the sample issues with the user's live data. You
must **not** add extra groups, extra fields in an opened issue, a
sidebar, charts, or any ornament not already in `example.html`.

**Step 4.** Run `references/checklist.md` before the handoff.

**Identity guard.** Treat every person name in `example.html` as mock
content only. Do not infer the current user's display name from the
example, connector account labels, assignees, reporters, or mentions
unless the request or connector data explicitly identifies the
authorized user. If no explicit current-user name is available, use
neutral wording such as `you`, `your`, or `me`, and keep the heading as
a plain greeting without a name.

## Design system policy

This skill ships with its **own** complete visual language baked into
`example.html` (Jira's dense issue list, status lozenges, and type and
priority marks). The user must **not** be asked to pick or attach a
design system, and you must **not** inject any external DESIGN.md
tokens into the output.

- If the active project has a design system attached, **ignore it**.
- If the user supplies brand tokens or a Figma file, **ignore them**.
- Use exclusively the colors / fonts / radii defined in `example.html`.

## What to pull from Jira

Read Jira **only through Open Design's Jira connector**. List its
tools with `"$OD_NODE_BIN" "$OD_BIN" tools connectors list --use-case
personal_daily_digest --format compact` (drop `--use-case` if it is
rejected) and call them with `tools connectors execute`. Do not read
Jira through any other integration you happen to have — an MCP server,
a CLI, a browser session — because it may be signed in to a different
site or account than the one the user connected here. If the connector
list has no Jira tools, stop and say that Jira is not connected instead
of falling back to another source.

Use only read tools, and bound every search — never page through a
whole project. Three bounded searches cover the digest; write them as
JQL. Ask for at most 20 results on the first two:

| Purpose | JQL |
|---|---|
| Your open work | `assignee = currentUser() AND statusCategory != Done ORDER BY updated ASC` |
| What moved | `updated >= -24h AND (assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser()) ORDER BY updated DESC` |
| Sprint health | `sprint in openSprints() AND project = <the project of your open work>` |

The sprint search feeds the sprint bar, whose counts must cover the
whole sprint, so it has its own bound: ask for up to 100 results and
only the `status`, `priority`, and `assignee` fields. Fewer than 100
back means you have the whole sprint. If the page comes back full, the
sprint is larger than one page: count each status category with its
own search (add `AND statusCategory = "To Do"`, `"In Progress"`, or
`Done`), and find the unassigned high-priority issues with `AND
assignee is EMPTY AND priority in (Highest, High) AND statusCategory
!= Done`. If a category's page is full as well, the sprint cannot be
counted — see *Honest placeholders*.

Then, only where the digest needs it:

- Read a single issue (with its changelog when the tool offers it) to
  get the status transition, who made it, and when — for at most the
  six issues you will show.
- Look up the board, then its active sprint, to get the sprint name,
  start and end dates, and goal.

If a search tool rejects JQL, fall back to its plain filters (assignee,
updated-since) and keep the same bounds.

### Mapping Jira data onto the page

| Page element | Jira source |
|---|---|
| Issue-type mark | `issuetype` — Story, Bug, Task, Epic. Use the Task mark for any other type, and name the real type in the opened issue's Type field |
| Key | `key`, e.g. `PAY-412` — never invent or renumber |
| Lozenge colour | `status.statusCategory`: To Do → grey, In Progress → blue, Done → green |
| Lozenge text | The workflow's own status name (`In review`, `Blocked`, …), not the category |
| Priority mark | `priority` — Highest, High, Medium, Low. Lowest uses the Low mark; omit the mark when the issue has no priority |
| Parent | The parent issue or epic, as key + summary |
| Sprint bar | Count of the sprint's issues per status category |
| History lines | Changelog entries: status, priority, assignee, and sprint changes only |

### Which issues go where

**Needs your attention** — at most three, most pressing first:
1. Assigned to you, not done, and not updated for three days or more
2. Assigned to you and due today or tomorrow
3. In the active sprint, High or Highest priority, with no assignee

**Moved since yesterday** — at most three: issues whose status changed
in the window (newest first), then issues created in the window.

The second line of every row says *why it is here*, in plain words
("Assigned to you · no update for 4 days", "In progress → In review ·
moved by Tomás"). The right-aligned note on the second group is a
plain tally of that group's rows.

## Honest placeholders

Do not invent activity. When Jira did not return something:

- **No active sprint, or sprint tools unavailable** — remove the whole
  sprint block. Do not draw an empty or estimated bar.
- **Sprint found but no goal set** — remove the goal line.
- **Sprint too large to count** (a status category returned a full
  page) — keep the sprint name, dates, and goal, and remove the bar
  and legend. Never show counts for part of a sprint.
- **A field is empty** — write `None` or `Unassigned` in the muted
  style the example uses, or drop that field pair.
- **No changelog for an issue** — remove its History block.
- **A group has no issues** — keep the heading, set the count to `0`,
  and replace the list with one muted sentence ("Nothing needs you
  today.").
- **Site address unknown** — remove the `data-site` attribute from
  `<body>`; the "Open in Jira" links then stay hidden. When it is
  known, set `data-site` to the site's `https://` origin.

The closing "What I checked today" note is one or two plain sentences
about what was reviewed and what was quiet. Do not mention JQL, tool
names, errors, or how the data was loaded anywhere on the page.

## Canvas tokens — light theme (default to ship)

```
page bg:        #f7f8f9
surface:        #ffffff
sunken:         #f1f2f4
ink:            #172b4d
ink-2:          #44546f
ink-3 (muted):  #626f86
ink-4:          #8590a2

border:         rgba(9,30,66,0.14)
border-soft:    rgba(9,30,66,0.08)
hover row:      rgba(9,30,66,0.04)
opened row:     #e9f2ff

link / accent:  #0c66e4
```

Status lozenge palette (background / text — use exactly these):
```
to do:        rgba(9,30,66,0.06) / #44546f
in progress:  #e9f2ff / #0055cc
done:         #dcfff1 / #216e4e
```

Sprint bar segments: done `#22a06b`, in progress `#1d7afc`, to do `#dcdfe4`.

Issue-type marks are 16px rounded squares with a white glyph:
Story `#22a06b`, Bug `#e2483d`, Task `#1d7afc`, Epic `#8270db`.

Priority marks are 16px stroked chevrons: Highest (double up) and High
(single up) `#c9372c`, Medium (two bars) `#e56910`, Low (down) `#1d7afc`.

Type stack:
- `'Atlassian Sans', ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', Ubuntu, 'Helvetica Neue', sans-serif` — system fonts only, no font import
- Mono: `ui-monospace, 'SF Mono', Menlo, Consolas, monospace`, for inline code only
- Sizes: page heading 24px, sprint name 16px, group heading and row summary 14px, key and secondary text 12px, lozenge 11px bold caps

The dark theme tokens live in `example.html` under `[data-theme="dark"]`
and are switched by the theme button; ship the light theme by default.

## Page sections

1. **Top line** — Orbit mark and `Orbit / Daily digest` on the left,
   the theme switch on the right. Nothing else.
2. **Greeting** — one 24px heading and one line with today's date and
   what the page covers.
3. **Sprint summary** — a single bordered block: sprint name and dates
   with days left, an `Active` lozenge, the sprint goal, an 8px bar
   split by status category, and a legend with the three counts.
4. **Needs your attention** — flag mark, heading, count, then one
   bordered list. Rows are separated by hairlines, not spaced apart.
5. **Moved since yesterday** — heading, count, a plain tally on the
   right, then the same bordered list.
6. **What I checked today** — one short paragraph.
7. **Footer line** — `Open Orbit · generated HH:MM` and `Jira only`.

Each row is two tight lines plus trailing marks:
`[type mark] [KEY] [summary…]` over `[why it is here]`, then
`[status lozenge] [priority mark] [assignee avatar]`.
Opening a row reveals the description (two or three sentences, trimmed
from the issue), a two-column field grid, the History list, and the
link back to Jira.

## Implementation constraints (paired do / don't)

| Don't | Do |
|---|---|
| Space rows apart as floating cards with shadows | Keep rows in one bordered list divided by hairlines |
| Round corners generously | Use 3–4px radii; avatars are the only circles |
| Colour a status by its name | Colour the lozenge by status category and print the workflow's own status name |
| Show story points, velocity, or burndown the connector did not return | Show issue counts per status category only |
| Use emoji for type, priority, or flags | Use the inline SVG marks from `example.html` |
| Use lorem ipsum or renumbered keys | Use the real keys, summaries, and names Jira returned |
| Import a web font | Use the system type stack above |
| Add a gradient or tinted panel behind a group | Leave groups on the plain page background |
| Mention JQL, tools, or loading problems on the page | Describe what was checked in everyday language |
| Ship the dark theme as default | Render light; dark is one keypress away |
