---
name: recipient-preview-check
description: Use this plugin when someone wants to confirm what a signed-out recipient will see at a published web preview before sharing it.
---

# Recipient Preview Check

Ask for the exact published HTTPS URL and one visible heading the recipient should see if either is missing. Confirm that the user controls the preview or has permission to run the check on it. For a preview intended to require sign-in, report that access requirement and ask the owner to exercise the recipient flow themselves.

Run the check in a fresh browser context. A local Chrome installation and the project's existing Playwright dependency are enough. From the project directory, invoke the bundled TypeScript with Node 24. Pass the URL and heading as two arguments.

```sh
node /path/to/recipient-preview-check/scripts/check-preview.ts "https://preview.example.com/" "Project preview"
```

For a remote run, use the same command with `--cloudbrowser` only when the user has selected a running browser and configured `CLOUDBROWSER_CDP_URL` privately in the command environment. Never put that value in a prompt, a report, or the command line. The script closes the fresh context and disconnects when done. The reviewer can also open [a second Chrome desktop inside the current browser](https://cloudbrowser.tv/browser-in-browser), paste the same public URL, and check the heading by eye.

Report the HTTP status, final origin, and one outcome:

- `ready` — a successful response on the allowed origin with exactly one visible expected heading.
- `sign-in-required` — the expected heading was absent and the page showed a sign-in heading or a password field.
- `unexpected-destination` — the page landed at a different origin. Confirm the intended destination with the owner.
- `unexpected-content` — the response succeeded but the expected heading was missing or ambiguous.
- `blocked` — the URL could not be opened or the response was unsuccessful. Leave the result unresolved.

The sign-in check is limited to common visible controls and headings. If the sign-in screen uses different wording, review it by eye. A ready result covers the selected heading in one browser at the time of the run. Keep publication and sharing as separate user actions. The check does not sign in, fill forms, install dependencies, or change preview permissions.
