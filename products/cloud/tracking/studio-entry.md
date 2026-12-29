# Studio entry measurement

Use the existing client v2 stream to compare visible choices, explicit selections and landing composer send attempts. The two funnels have different denominators.

| Surface | Action | Measurement and negative control |
| --- | --- | --- |
| Design deck | View a module | `design_studio/design_module_select` viewed at 50% visibility. Positions 1–9 follow `DESIGN_DECK_ITEMS` in order (prototype, image, mobile_app, deck, web_clone, live_artifact, document, poster, webgl). |
| Design deck | Change module | Existing click on the same area and element with position and module. Exclude initial selection and reselects. Separate composer selectors by area. |
| Design library | Manually change filter | Existing `template_library/filter` click. Programmatic filter sync from a module is silent. |
| Motion | Toggle a scene | One `composer/scene_select` or `scene_clear` click with the toggled scene and one-based position. This does not fill a draft. |
| Motion | Choose a starter, random suggestion or Tab completion | Reuse `onboarding/prompt`, `prompt_starters/random_inspiration` and `composer/starter_prompt` clicks. Each replaces the in-memory source. |
| Motion gallery | View or use template | `template_library/use_template` viewed at 50% visibility or clicked on use, with catalog template ID and one-based position. Hover is silent. |
| Landing composer | Button or Enter | One `composer/send_button` or `send_enter` click per eligible action including a guest sign-in attempt. Exclude empty, disabled, automatic and follow-up sends. |

Group views by visit, page, scene, area, element and slot (Design) or template ID (Motion). Repeat views within this key collapse. Use distinct visits for click-through rates. For the first attempt per studio and visit, take the earliest eligible send click. Retries are separate actions. Design reports the current module, including defaults. This does not imply an explicit module selection.

Motion sends carry the latest observed source. A native edit to a suggestion adds `_edited`. Clearing text or replacing the entire selection discards the suggestion. A new owner, scope, visit or inactive slot loses attribution. Unobserved or restored origins use `unknown`. No text, search string, chat ID or login attribution ID is copied. Template IDs identify catalog items only.

Send clicks measure intent. Use existing server outcomes for generation and usable work. There is no exact chat-level join here. The transport owns event IDs, retry deduplication, route scene enrichment and privacy gates. The following delta covers new bindings and controlled send values. Unchanged selectors and the shared route context follow `v2/contract.ts`.

```tracking-v2
{
  "schema_version": 2,
  "events": {
    "element_viewed": {
      "emitter": "client",
      "private_params": {
        "page": {"type":"enum","enum_ref":"page","required":"required"},
        "area": {"type":"enum","enum":["design_studio","template_library"],"required":"required"},
        "element": {"type":"enum","enum":["design_module_select","use_template"],"required":"required"},
        "position": {"type":"integer","required":"optional"},
        "template_id": {"type":"string","required":"optional"}
      },
      "samples": [
        {"page":"studio","area":"design_studio","element":"design_module_select","position":1},
        {"page":"studio","area":"template_library","element":"use_template","position":2,"template_id":"tpl-2"}
      ]
    },
    "element_clicked": {
      "emitter": "client",
      "private_params": {
        "page": {"type":"enum","enum_ref":"page","required":"required"},
        "area": {"type":"enum","enum":["composer","template_library"],"required":"required"},
        "element": {"type":"enum","enum":["use_template","scene_select","scene_clear","send_button","send_enter"],"required":"required"},
        "position": {"type":"integer","required":"optional"},
        "template_id": {"type":"string","required":"optional"},
        "option_value": {"type":"enum","enum":["explain","launch","social","logo","type","prototype","image","mobile_app","deck","web_clone","live_artifact","document","poster","webgl","manual","paste","unknown","prompt","prompt_edited","starter_prompt","starter_prompt_edited","random_inspiration","random_inspiration_edited","use_template","use_template_edited"],"required":"optional"}
      },
      "samples": [
        {"page":"studio","area":"composer","element":"scene_select","option_value":"social","position":3},
        {"page":"studio","area":"composer","element":"send_enter","option_value":"use_template_edited","template_id":"tpl-2"}
      ]
    }
  }
}
```
