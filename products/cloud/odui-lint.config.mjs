/** @type {import('open-design-ui-lint/cli').RunUiLintOptions} */
export default {
  include: [
    'studio/src',
    'packages/game/src',
    'packages/game-model-preview',
    'packages/opendesign-studio/src',
    'packages/opendesign-share-web/src',
  ],
  tailwindEntryPoint: 'studio/src/styles/studio.css',
  extraTokenFiles: [
    'packages/design-system/tokens.css',
    'packages/design-system/studio/tokens.css',
    'packages/design-system/material.css',
    'packages/design-system/studio/application.css',
  ],
  ignoredCssFiles: [
    'packages/design-system/tokens.css',
    'packages/design-system/studio/tokens.css',
    'packages/design-system/material.css',
    'studio/src/scenario/scenario.css',
  ],
  disallowedControlImports: [
    'studio/src/components/ui/Button',
    'studio/src/components/ui/IconButton',
    'studio/src/components/ui/Slider',
  ],
};
