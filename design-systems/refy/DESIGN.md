# refy

> Category: Modern & Minimal
> Open source agentic design system for web and React Native. Compact, neutral and readable for continuous work, with one green action color and themes defined in one token file.

refy is a component library (React and TypeScript for the web, React Native for mobile) built to be read by AI agents. Its catalog, rules and component APIs reach the agent through an MCP server, and `refy_validate` rejects code that breaks them. This package carries the visual language of the default theme so OpenDesign can compose artifacts in the same style. Site: https://refy.design. Source: https://github.com/viniciuscoimbra/refy-design (Apache 2.0).

## 1. Visual Theme & Atmosphere

- **Visual style:** compact, precise, quiet. Interfaces for people who work in them all day.
- **Color stance:** white and near-white neutral surfaces; color is reserved for the primary action and for status.
- **Design intent:** density stays the same in light and dark mode. Mode changes color, never geometry, radius, border width or font.

## 2. Color

- `--bg` and `--surface` are pure white (`#ffffff`); `--surface-warm` (`#f7f7f7`) separates a secondary panel.
- Text runs on a four-step ink scale: `--fg` `#0e0e10` for titles and body, `--fg-2` `#3e3e44` for secondary text, `--muted` and `--meta` for hints and metadata.
- `--accent` `#087f5b` is the only action color. It carries white text (`--accent-on`), darkens to `#066649` on hover and `#054f39` when pressed.
- Status colors keep their meaning: success `#087f5b`, warning `#92400e`, danger `#dc2626`. Never use them as decoration.
- Every text and state pair meets WCAG AA contrast in light and dark mode.

## 3. Typography

- Headings: Manrope, tight leading (1.06) and negative tracking (-0.03em) at display sizes.
- Body and controls: Source Sans 3, base 14px, small 13px, leading 1.55.
- Code and values: Source Code Pro.
- Scale: 12, 13, 14, 17, 20, 30, 42 and 52px. Weight and size build the hierarchy; color does not.

## 4. Spacing & Grid

- 4px base step: 4, 8, 12, 16, 20, 24, 32 and 48px.
- Controls are 34px tall (28px small); fields are 38px.
- Page sections breathe at 96px on desktop, 64px on tablet and 48px on phone, with a 24px side margin on mobile.

## 5. Layout & Composition

- Content width tops out at 1200px.
- Documentation-style pages use a left navigation, the content column and an "on this page" index on the right.
- Whole screens are composed from library components: navigation, page header, cards, tables, forms. A page never restyles a component from the outside.

## 6. Components

- Buttons are compact, with primary (filled green), secondary (outlined) and ghost (text only) variants.
- Fields always have a visible label; errors sit under the field in danger color with text, never color alone.
- Cards use a 1px `--border` ring and no shadow at rest; raised shadow is for overlays only (menus, dialogs, popovers).
- Radius scale: 4px small, 8px medium (controls), 12px large (cards and dialogs), pill for chips and badges.
- Focus is a 3px ring in a translucent accent, visible on every interactive element.

## 7. Motion & Interaction

- Feedback (press, toggle) takes 120ms; context changes (menus, popovers) take 180ms; page transitions 300ms.
- One easing curve: `cubic-bezier(0.2, 0.8, 0.2, 1)`.
- Pressed controls scale to 0.97.
- With reduced motion, movement drops to zero.

## 8. Accessibility

- AA contrast is checked per theme, in both modes, by `refy_theme_validate`.
- Keyboard order follows reading order; every component documents its keys and focus behavior.

## 9. Anti-patterns

- Literal colors or font names in a screen instead of tokens.
- Raw `button`, `input` or `select` where a library component exists.
- A second accent color, gradients on text, or colored left borders on callouts.
- Shadows on resting cards, or several shadow depths on one screen.
- Changing spacing or radius between light and dark mode.
