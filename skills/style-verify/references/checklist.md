# Style Verify — P0 Gate Checklist

Use when the user asks for a quick gate instead of the full finding table.

| Gate | Check | Pass condition |
| --- | --- | --- |
| Token contract | Every color/spacing/radius value maps to a token in `tokens.css` or `:root` | 0 raw color literals; 0 undefined `var()` |
| Anti-AI-slop P0 | No default indigo accent, no purple/pink two-stop hero gradient, no emoji-as-icon, no lorem ipsum, no invented stats | 0 hits |
| Typography | Display/body roles respected; ALL CAPS tracking >= 0.06em | 0 violations |
| States | Every interactive control has hover + focus-visible + disabled where relevant | 0 missing |
| Accessibility | Labels present; alt text present; visible focus ring; AA contrast for statically resolvable pairs | 0 violations |

Verdict: `PASS` if all gates pass, `FAIL` otherwise. List each failed gate with file:line and fix.
