import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { setCachedCloudDisklessMode } from "./utils/cloudRuntime";
import { setCloudFeatureOverridesForTest } from "./utils/cloudFeatures";
import { escapeRegex } from "./utils/regex";
import { getHistoryShortcutLabel } from "./utils/historyShortcuts";
import { settingsSectionLabel } from "./motion/settingsMeta";
import {
  LAZY_PAGE_MODULE_PATHS,
  resolveInitialI18nNamespaces,
  resolveInitialRoutePreloadKey,
} from "./router/lazyPages";
import { resolvePreloadLocaleNamespaces } from "../../src/entrypoints/route-preloads";
import { readWorkspacePage } from "./motion/workspacePageRouting";
import {
  isWorkspacePageOpen,
  resolveActiveWorkspaceRoute,
  resolveNavTrackingPage,
  resolveRouteArrival,
  routeArrivalTarget,
  workspaceRouteRegistry,
} from "./router/routeRegistry";

const studioSrcDir = import.meta.dirname;
const resolveExts = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx"];
const jsToTsSwaps: readonly [RegExp, readonly string[]][] = [
  [/\.jsx$/i, [".tsx", ".ts"]],
  [/\.js$/i, [".ts", ".tsx"]],
  [/\.mjs$/i, [".mts", ".ts"]],
  [/\.cjs$/i, [".cts", ".ts"]],
];

function resolveRelativeModule(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const base = path.resolve(path.dirname(fromFile), specifier);
  for (const ext of resolveExts) {
    const candidate = base + ext;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  for (const [pattern, replacements] of jsToTsSwaps) {
    if (!pattern.test(base)) continue;
    for (const replacement of replacements) {
      const candidate = base.replace(pattern, replacement);
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
  }
  return null;
}

function isTypeOnlyImport(clause: ts.ImportClause | undefined): boolean {
  if (!clause) return false; // Side-effect import: `import "pkg"`
  if (clause.isTypeOnly) return true;
  if (clause.name) return false; // Default value import
  const bindings = clause.namedBindings;
  if (!bindings) return false;
  if (ts.isNamespaceImport(bindings)) return false;
  return bindings.elements.length > 0 && bindings.elements.every((el) => el.isTypeOnly);
}

function isTypeOnlyExport(node: ts.ExportDeclaration): boolean {
  if (node.isTypeOnly) return true;
  const clause = node.exportClause;
  if (!clause || ts.isNamespaceExport(clause)) return false;
  return clause.elements.length > 0 && clause.elements.every((el) => el.isTypeOnly);
}

function collectRuntimeSpecifiers(sourceText: string, fileName: string): string[] {
  const scriptKind = fileName.endsWith(".tsx") || fileName.endsWith(".jsx")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, false, scriptKind);
  const specifiers: string[] = [];

  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      if (!isTypeOnlyImport(statement.importClause)) {
        specifiers.push(statement.moduleSpecifier.text);
      }
    } else if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      if (!isTypeOnlyExport(statement)) {
        specifiers.push(statement.moduleSpecifier.text);
      }
    }
  }

  return specifiers;
}

function collectStaticImportGraph(entryFile: string): {
  files: Set<string>;
  externals: Set<string>;
} {
  const files = new Set<string>([entryFile]);
  const externals = new Set<string>();
  const queue = [entryFile];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (!/\.(?:[cm]?[jt]sx?)$/i.test(current)) continue;
    const source = readFileSync(current, "utf8");
    for (const specifier of collectRuntimeSpecifiers(source, current)) {
      if (specifier.startsWith(".")) {
        const resolved = resolveRelativeModule(current, specifier);
        if (resolved && !files.has(resolved)) {
          files.add(resolved);
          queue.push(resolved);
        }
      } else {
        externals.add(specifier);
      }
    }
  }

  return { files, externals };
}

describe("Studio entry shell dependency boundary", () => {
  it.each([
    ["components/StudioLeftPanels.tsx", "SourceEditor"],
    ["scenario/AdsHeroComposer.tsx", "LazyStudioLauncherModelPicker"],
    ["motion/MotionAppShell.tsx", "LazyMotionEditorHost"],
  ])("keeps %s on the shared Vite recovery path", (file, view) => {
    const source = readFileSync(path.resolve(studioSrcDir, file), "utf8");
    expect(source).toContain(`const ${view} = lazyWithChunkReload(`);
    expect(source).toContain("viteOnly: true");
  });

  it("keeps early Explore discovery independent of React, the page and the routing catalog", () => {
    const graph = collectStaticImportGraph(path.resolve(studioSrcDir, "startStudio.ts"));
    for (const file of ["main.tsx", "motion/ExploreStudios.tsx", "router/lazyPages.ts", "../../shared/studio-catalog.ts"]) {
      expect(graph.files.has(path.resolve(studioSrcDir, file)), file).toBe(false);
    }
    expect(graph.externals.has("react")).toBe(false);
    const i18nDir = path.resolve(studioSrcDir, "i18n") + path.sep;
    for (const file of graph.files) {
      expect(file.startsWith(i18nDir) && file.endsWith(".json"), file).toBe(false);
    }
  });

  it("keeps @hyperframes/parsers barrel, heavy editor helpers, and lazy workspace pages out of main.tsx static graph", () => {
    const mainEntry = path.resolve(studioSrcDir, "main.tsx");
    const graph = collectStaticImportGraph(mainEntry);

    // Positive traversal controls so a broken resolver cannot make negative assertions pass vacuously.
    expect(graph.files.has(path.resolve(studioSrcDir, "motion/MotionAppShell.tsx"))).toBe(true);
    expect(graph.files.has(path.resolve(studioSrcDir, "motion/MotionApp.tsx"))).toBe(true);
    expect(graph.files.has(path.resolve(studioSrcDir, "motion/WorkspaceFrame.tsx"))).toBe(true);
    expect(graph.files.has(path.resolve(studioSrcDir, "router/RouteViewport.tsx"))).toBe(true);
    expect(graph.externals.has("react")).toBe(true);

    const forbiddenExternals = [
      "@hyperframes/parsers",
      "@babel/parser",
      "@phosphor-icons/react",
      "recast",
      "esprima",
      "acorn",
      "cssomnom",
      "linkedom",
      "@mcp-b/global",
    ];
    for (const pkg of forbiddenExternals) {
      expect(graph.externals.has(pkg), `main.tsx must not statically import ${pkg}`).toBe(false);
    }
    const hyperframesImports = [...graph.externals].filter((pkg) => pkg.startsWith("@hyperframes/"));
    expect(hyperframesImports, `main.tsx must not statically import @hyperframes/* runtime packages`).toEqual([]);

    const forbiddenEditorModules = [
      "motion/AccountSettingsPanel.tsx",
      "motion/AgentSettings.tsx",
      "../../shared/provider-presets.json",
      "motion/MotionStudioHost.tsx",
      "motion/WorkspaceSearchResults.tsx",
      "motion/ImageMegaMenu.tsx",
      "motion/VideoMegaMenu.tsx",
      "motion/AudioNavMenu.tsx",
      "motion/ScenarioMegaMenu.tsx",
      "motion/skillCatalog.ts",
      "motion/model-hubs/gemini-4/videos.json",
      "../../shared/black-friday-references.json",
      "player/store/playerStore.ts",
      "player/lib/thumbnailPageLifecycle.ts",
      "webmcp/polyfill.ts",
      "utils/sourcePatcher.ts",
      "utils/studioHelpers.ts",
      "i18n/sourceCatalog.ts",
      "i18n/skill-library/index.ts",
      "i18n/mcp-ui/index.ts",
      "motion/skills.css",
      "motion/assets.css",
      "motion/sceneDiscovery.css",
      "motion/WorkspaceSearch.tsx",
      "motion/workspace-search.css",
      "motion/cinemaTemplates.ts",
      "motion/sceneShowcase.ts",
      "motion/modelHubs.ts",
      "motion/ArtifactViewer.tsx",
      "motion/MotionStudioHost.tsx",
      "motion/Magi2LaunchModal.tsx",
      "motion/ImageMegaMenu.tsx",
      "motion/VideoMegaMenu.tsx",
      "motion/AudioNavMenu.tsx",
      "motion/creativeStudios.ts",
      "motion/soundTabs.ts",
      "player/store/playerStore.ts",
      "player/lib/thumbnailPageLifecycle.ts",
      "player/lib/thumbnailScheduler.ts",
      "webmcp/registrar.ts",
      "../../tracking/tool-fields.ts",
      "../../shared/integration.ts",
      "../../shared/capability-registry.ts",
      "../../shared/generation-options.ts",
      "../../shared/video-features.ts",
      "../../shared/image-features.ts",
      "../../packages/multimodal-models/src/normalize.ts",
      "../../shared/scenarios.ts",
      "../../shared/black-friday-collection.ts",
      "../../shared/community-games.ts",
      "../../shared/webmcp-tools.ts",
      "../../packages/design-system/studio.css",
      "../../packages/design-system/studio/editor-workspace.css",
      "../../packages/design-system/studio/mcp.css",
      "../../packages/design-system/studio/discovery.css",
      "../../packages/design-system/studio/media-detail.css",
      "../../packages/design-system/studio/audio-assets.css",
      "../../packages/design-system/icons.svg",
      ...LAZY_PAGE_MODULE_PATHS,
    ];
    for (const rel of forbiddenEditorModules) {
      const fullPath = path.resolve(studioSrcDir, rel);
      expect(existsSync(fullPath), `guarded module must exist: ${rel}`).toBe(true);
      expect(graph.files.has(fullPath), `main.tsx must not statically import ${rel}`).toBe(false);
    }

    // Keep Tailwind v4 scanning production sources only, never *.test.{ts,tsx} fixtures.
    const studioCss = readFileSync(path.resolve(studioSrcDir, "styles/studio.css"), "utf8");
    expect(studioCss).toContain('@source not "../**/*.test.{ts,tsx}";');

    // Ensure no raw Studio i18n locale JSON files or per-locale virtual bundles are statically pulled into main.tsx.
    const i18nDir = path.resolve(studioSrcDir, "i18n") + path.sep;
    for (const file of graph.files) {
      expect(
        file.startsWith(i18nDir) && file.endsWith(".json"),
        `main.tsx must not statically import locale dictionary JSON: ${file}`,
      ).toBe(false);
    }
    for (const ext of graph.externals) {
      expect(
        ext.startsWith("virtual:openmotion-i18n/locale/"),
        `main.tsx must load per-locale virtual chunks dynamically, not statically: ${ext}`,
      ).toBe(false);
    }
  });

  it("keeps WorkspaceBreadcrumb decoupled from SettingsCenter", () => {
    const breadcrumb = path.resolve(studioSrcDir, "motion/WorkspaceBreadcrumb.tsx");
    const settingsCenter = path.resolve(studioSrcDir, "motion/SettingsCenter.tsx");
    const graph = collectStaticImportGraph(breadcrumb);
    expect(graph.files.has(path.resolve(studioSrcDir, "motion/settingsMeta.ts"))).toBe(true);
    expect(graph.files.has(settingsCenter)).toBe(false);
  });

  it("keeps the full integration guide out of Motion and template browsing", () => {
    for (const page of ["MotionStudioPage", "TemplateLibraryOverlay", "SkillsPage"]) {
      const graph = collectStaticImportGraph(path.resolve(studioSrcDir, "motion", page + ".tsx"));
      expect(graph.files.has(path.resolve(studioSrcDir, "../../shared/integration.ts")), page).toBe(false);
    }
  });

  it.each(["HomeTemplateGallery", "SuperAgentWorkspace"])("keeps %s free of interaction-only dependencies", entry => {
    const graph = collectStaticImportGraph(path.resolve(studioSrcDir, `super-agent/${entry}.tsx`));
    for (const rel of [
      "motion/game/gameCatalogRuntime.ts",
      "motion/game/gameBundledCatalog.ts",
      "../../shared/community-games.ts",
      "super-agent/ModeResourceShowcase.tsx",
      "super-agent/ConversationPromptEditor.tsx",
    ]) {
      expect(graph.files.has(path.resolve(studioSrcDir, rel)), rel).toBe(false);
    }
    expect([...graph.externals].filter(id => /^(?:lexical$|@lexical\/)/.test(id))).toEqual([]);
  });

  it("keeps SuperAgentWorkspace initial landing decoupled from chat timeline, lightbox, and gamePublishStore", () => {
    const entry = path.resolve(studioSrcDir, "super-agent/SuperAgentWorkspace.tsx");
    const graph = collectStaticImportGraph(entry);
    for (const rel of [
      "motion/AccountSettingsPanel.tsx",
      "motion/AgentSettings.tsx",
      "../../shared/provider-presets.json",
      "super-agent/ExecutionTimeline.tsx",
      "super-agent/SupportingAssetsSection.tsx",
      "super-agent/ChangedFilesTree.tsx",
      "super-agent/gamePublish/gamePublishStore.ts",
      "super-agent/gamePublish/gamePackage.ts",
    ]) {
      const fullPath = path.resolve(studioSrcDir, rel);
      expect(existsSync(fullPath), `guarded module must exist: ${rel}`).toBe(true);
      expect(graph.files.has(fullPath), `SuperAgentWorkspace must not statically import ${rel}`).toBe(false);
    }
  });

  it("keeps ExploreStudios, HomeLanding, and BriefStep decoupled from heavy ModelHub showcase catalogs", () => {
    const nanoBananaCatalog = "motion/model-hubs/nano-banana-3/catalog.json";
    const hubGraph = collectStaticImportGraph(path.resolve(studioSrcDir, "motion/ModelHub.tsx"));
    expect(hubGraph.files.has(path.resolve(studioSrcDir, nanoBananaCatalog))).toBe(true);
    const explore = path.resolve(studioSrcDir, "motion/ExploreStudios.tsx");
    const exploreGraph = collectStaticImportGraph(explore);
    expect(exploreGraph.files.has(path.resolve(studioSrcDir, "motion/ExploreYearEndArcadeHero.tsx"))).toBe(false);
    expect(exploreGraph.files.has(path.resolve(studioSrcDir, "motion/ExploreBlackFridaySpotlight.tsx"))).toBe(true);
    for (const heavyModule of [
      "motion/modelHubs.ts",
      "motion/gemini4Videos.ts",
      "motion/model-hubs/curatedCases.ts",
      nanoBananaCatalog,
      "motion/model-hubs/happywanCases.ts",
      "motion/model-hubs/seedance26Cases.ts",
    ]) {
      expect(exploreGraph.files.has(path.resolve(studioSrcDir, heavyModule)), `ExploreStudios must not statically import ${heavyModule}`).toBe(false);
    }

    const homeLanding = path.resolve(studioSrcDir, "motion/HomeLanding.tsx");
    const homeGraph = collectStaticImportGraph(homeLanding);
    expect(homeGraph.files.has(path.resolve(studioSrcDir, "motion/modelHubCards.ts"))).toBe(true);
    expect(homeGraph.files.has(path.resolve(studioSrcDir, "motion/HorizontalRail.tsx"))).toBe(true);
    for (const heavyModule of [
      "motion/modelHubs.ts",
      "motion/gemini4Videos.ts",
      "motion/model-hubs/curatedCases.ts",
      nanoBananaCatalog,
      "motion/model-hubs/happywanCases.ts",
      "motion/model-hubs/seedance26Cases.ts",
    ]) {
      expect(homeGraph.files.has(path.resolve(studioSrcDir, heavyModule)), `HomeLanding must not statically import ${heavyModule}`).toBe(false);
    }

    const briefStep = path.resolve(studioSrcDir, "scenario/steps/BriefStep.tsx");
    const briefGraph = collectStaticImportGraph(briefStep);
    expect(briefGraph.files.has(path.resolve(studioSrcDir, "motion/gemini4Spotlight.ts"))).toBe(true);
    for (const heavyModule of [
      "motion/modelHubs.ts",
      "motion/model-hubs/curatedCases.ts",
      nanoBananaCatalog,
      "motion/model-hubs/happywanCases.ts",
      "motion/model-hubs/seedance26Cases.ts",
    ]) {
      expect(briefGraph.files.has(path.resolve(studioSrcDir, heavyModule)), `BriefStep must not statically import ${heavyModule}`).toBe(false);
    }

    const homeGallery = path.resolve(studioSrcDir, "super-agent/HomeTemplateGallery.tsx");
    const galleryGraph = collectStaticImportGraph(homeGallery);
    for (const heavyModule of [
      "motion/modelHubs.ts",
      "motion/model-hubs/curatedCases.ts",
      nanoBananaCatalog,
      "motion/model-hubs/happywanCases.ts",
      "motion/model-hubs/seedance26Cases.ts",
    ]) {
      expect(galleryGraph.files.has(path.resolve(studioSrcDir, heavyModule)), `HomeTemplateGallery must not statically import ${heavyModule}`).toBe(false);
    }
  });

  it("keeps Tailwind @source scoped to unified open-design-ui chunks without legacy tabs alias", () => {
    const studioCss = readFileSync(path.resolve(studioSrcDir, "styles/studio.css"), "utf8");
    expect(studioCss).not.toContain("open-design-ui-tabs");
    expect(studioCss).toContain('@import "open-design-ui/tokens.css";');
    expect(studioCss).toContain('@source "../../../node_modules/open-design-ui/dist/chunks/*.js";');
    const tabsEntry = readFileSync(path.resolve(studioSrcDir, "../../node_modules/open-design-ui/dist/tabs.js"), "utf8");
    expect(tabsEntry).toContain("./chunks/");
  });

  it("captures side-effect imports and resolves bundler .js -> .ts/.tsx specifiers", () => {
    const sample = [
      'import "@hyperframes/parsers";',
      'import type { Foo } from "type-only-pkg";',
      'import { type Bar } from "inline-type-only-pkg";',
      'import { type Baz, realValue } from "mixed-pkg";',
      'export { helper } from "./utils/regex.js";',
      'export type { SettingsSectionMeta } from "./motion/settingsMeta.js";',
    ].join("\n");

    expect(collectRuntimeSpecifiers(sample, "virtual.tsx")).toEqual([
      "@hyperframes/parsers",
      "mixed-pkg",
      "./utils/regex.js",
    ]);

    expect(
      resolveRelativeModule(path.resolve(studioSrcDir, "main.tsx"), "./utils/regex.js"),
    ).toBe(path.resolve(studioSrcDir, "utils/regex.ts"));
    expect(
      resolveRelativeModule(
        path.resolve(studioSrcDir, "components/editor/PropertyPanelFlat.tsx"),
        "./propertyPanelAudioFxGroup.js",
      ),
    ).toBe(path.resolve(studioSrcDir, "components/editor/propertyPanelAudioFxGroup.tsx"));
  });

  it("keeps lightweight routingMeta in parity with canonical showcase catalogs", async () => {
    const routingMeta = await import("./motion/routingMeta");
    const [
      { cinemaTemplates },
      { modelHubs },
      { modelHubCards },
      { scenarioCategories, scenarioDefinitions },
      { scenarioStudio },
      { blackFridaySkillIds },
      { sceneExamples },
      { MEGA_MENU_DEMO_POSTERS },
    ] = await Promise.all([
      import("./motion/cinemaTemplates"),
      import("./motion/modelHubs"),
      import("./motion/modelHubCards"),
      import("../../shared/scenarios"),
      import("./scenario/scenarioStudios"),
      import("../../shared/black-friday-collection"),
      import("./motion/sceneShowcase"),
      import("./motion/skillCoverMedia"),
    ]);

    expect(modelHubCards).toEqual(
      modelHubs.map((hub) => ({
        id: hub.id,
        ...(hub.kind ? { kind: hub.kind } : {}),
        title: hub.title,
        latestModel: hub.latestModel,
        vendor: hub.vendor,
        poster: hub.poster,
      })),
    );

    expect(routingMeta.CINEMA_TEMPLATE_SCENES).toEqual(
      Object.fromEntries(cinemaTemplates.map((tpl) => [tpl.id, tpl.scene])),
    );
    expect(routingMeta.MODEL_HUB_LATEST_MODELS).toEqual(
      Object.fromEntries(modelHubs.map((hub) => [hub.id, hub.latestModel])),
    );
    expect(routingMeta.SCENARIO_CATEGORY_IDS).toEqual(scenarioCategories.map((c) => c.id));
    expect(routingMeta.SCENARIO_ROUTING_META).toEqual(
      scenarioDefinitions.map((s) => ({
        id: s.id,
        title: s.title,
        studioTitle: scenarioStudio(s.id).title,
        studioZhTitle: scenarioStudio(s.id).zhTitle,
        steps: s.steps.map((st) => st.id),
      })),
    );
    expect(routingMeta.BLACK_FRIDAY_SKILL_IDS).toEqual(blackFridaySkillIds);
    expect(MEGA_MENU_DEMO_POSTERS).toEqual({
      "text-to-image": sceneExamples["text-to-image"][0].poster,
      "text-to-video": sceneExamples["text-to-video"][0].poster,
      "image-to-video": sceneExamples["image-to-video"][0].poster,
      "video-camera-control": sceneExamples["video-camera-control"][0].poster,
    });
  });

  it("keeps findLandingScene without defaultCapabilities in parity with defaultCapabilities", async () => {
    const [{ defaultCapabilities }, { findLandingScene }] = await Promise.all([
      import("../../shared/capability-registry"),
      import("../../shared/studio-catalog"),
    ]);
    for (const capability of defaultCapabilities) {
      expect(
        findLandingScene(capability.id),
        `findLandingScene(${capability.id}) should match defaultCapabilities without importing capability-registry`,
      ).toEqual(findLandingScene(capability.id, defaultCapabilities));
    }
  });

  it("preserves extracted lightweight shell helper behavior", () => {
    expect(escapeRegex("a+b*(c)?[d]")).toBe("a\\+b\\*\\(c\\)\\?\\[d\\]");
    expect(getHistoryShortcutLabel("undo")).toMatch(/^(?:Cmd|Ctrl)\+Z$/);
    expect(getHistoryShortcutLabel("redo")).toMatch(/^(?:Cmd|Ctrl)\+Shift\+Z$/);
    expect(settingsSectionLabel("providers")).toBe("Model providers");
    expect(settingsSectionLabel("brand-kit")).toBe("Settings");
  });
});

describe("workspace route registry", () => {
  it("marks only agent, editor, assets, and tv as keepAlive", () => {
    const keepAliveIds = workspaceRouteRegistry.filter((r) => r.keepAlive).map((r) => r.id);
    expect(keepAliveIds.sort()).toEqual(["agent", "assets", "editor", "tv"]);
  });

  it("resolves active routes, tracking pages, and arrival views consistently", () => {
    const defaultRoot = readWorkspacePage("");
    expect(resolveActiveWorkspaceRoute(defaultRoot, { templatesPage: false, standaloneMcp: false }).id).toBe("agent");
    expect(defaultRoot.superAgent).toBe(true);
    expect(defaultRoot.superAgentMode).toBeUndefined();
    expect(defaultRoot.explore).toBe(false);
    expect(resolveRouteArrival(defaultRoot, false)).toBe("agent");
    expect(isWorkspacePageOpen(defaultRoot, false)).toBe(true);
    const retiredApi = readWorkspacePage("?page=api");
    expect(resolveActiveWorkspaceRoute(retiredApi, { templatesPage: false, standaloneMcp: false }).id).toBe("agent");
    expect(retiredApi.superAgentMode).toBe("game");
    expect(resolveRouteArrival(retiredApi, false)).toBe("agent");

    const explore = readWorkspacePage("?page=explore");
    expect(resolveActiveWorkspaceRoute(explore, { templatesPage: false, standaloneMcp: false }).id).toBe("explore");
    expect(resolveNavTrackingPage(explore, { templatesPage: false, standaloneMcp: false })).toBe("explore");
    expect(resolveRouteArrival(explore, false)).toBe("explore");
    expect(isWorkspacePageOpen(explore, false)).toBe(true);

    const cinemaScene = readWorkspacePage("?page=cinema&scene=text-to-video");
    expect(resolveActiveWorkspaceRoute(cinemaScene, { templatesPage: false, standaloneMcp: false }).id).toBe("studio");
    expect(resolveNavTrackingPage(cinemaScene, { templatesPage: false, standaloneMcp: false })).toBe("creative_studio");
    expect(resolveRouteArrival(cinemaScene, false)).toBeNull();

    const cinemaLanding = readWorkspacePage("?page=cinema");
    expect(resolveActiveWorkspaceRoute(cinemaLanding, { templatesPage: false, standaloneMcp: false }).id).toBe("cinema");
    expect(resolveRouteArrival(cinemaLanding, false)).toBe("cinema");

    // Surfaces that used to report no arrival.
    const agent = readWorkspacePage("?page=agent&mode=game");
    expect(resolveRouteArrival(agent, false)).toBe("agent");
    expect(routeArrivalTarget("agent", agent)).toEqual({ studio: "super-agent", scene: "game" });
    const workflows = readWorkspacePage("?page=scenarios");
    expect(resolveRouteArrival(workflows, false)).toBe("workflows");
    expect(routeArrivalTarget("workflows", workflows)).toEqual({ studio: "workflows", landing: true });
    expect(routeArrivalTarget("workflow:product-launch", explore)).toEqual({ studio: "workflows", scene: "product-launch" });
    expect(resolveRouteArrival(readWorkspacePage("?page=game&game=tennis-go-wild"), false)).toBe("game");
    expect(routeArrivalTarget("game", explore)).toEqual({ studio: "game", landing: true });
    expect(routeArrivalTarget("design:projects", explore)).toEqual({ studio: "design", scene: "projects" });
    expect(routeArrivalTarget("design:project", explore)).toEqual({ studio: "design", scene: "project-editor" });

    const editor = readWorkspacePage("?project=project", "#project/project");
    expect(resolveActiveWorkspaceRoute(editor, { templatesPage: false, standaloneMcp: false }).id).toBe("editor");
    expect(isWorkspacePageOpen(editor, false)).toBe(false);

    const mcp = readWorkspacePage("?page=mcp");
    expect(resolveActiveWorkspaceRoute(mcp, { templatesPage: false, standaloneMcp: true }).id).toBe("mcp");
    expect(resolveNavTrackingPage(mcp, { templatesPage: false, standaloneMcp: true })).toBe("mcp");
  });

  it.each(["/studios/design", "/design/projects", "/design/projects/proj-1"])(
    "preloads the agent and Design labels only for cloud-hosted Design at %s",
    path => {
      const standalone = path.endsWith("proj-1") ? "designEditor" : "design";
      try {
        setCachedCloudDisklessMode(true);
        setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: true });
        expect(resolveInitialRoutePreloadKey(path, "")).toBe("agent");
        expect(resolveInitialI18nNamespaces(path, "")).toEqual(["super-agent", "game", "settings", "design"]);
        expect(resolveInitialRoutePreloadKey(path, "?hostChrome=1")).toBeNull();

        setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: false });
        expect(resolveInitialRoutePreloadKey(path, "")).toBe(standalone);
        setCloudFeatureOverridesForTest({ designStudio: false, opendesignCloud: true });
        expect(resolveInitialRoutePreloadKey(path, "")).toBe(standalone);
        setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: true });
        setCachedCloudDisklessMode(false);
        expect(resolveInitialRoutePreloadKey(path, "")).toBe(standalone);
      } finally {
        setCloudFeatureOverridesForTest(null);
        setCachedCloudDisklessMode(null);
      }
    },
  );

  it("maps initial URLs to the exact lazy page chunk rendered by RouteViewport", () => {
    expect(resolveInitialRoutePreloadKey("/", "")).toBe("agent");
    expect(resolveInitialRoutePreloadKey("/", "?page=explore")).toBe("explore");
    expect(resolveInitialRoutePreloadKey("/agent", "?mode=game")).toBe("agent");
    expect(resolveInitialRoutePreloadKey("/", "?page=agent")).toBe("agent");
    expect(resolveInitialRoutePreloadKey("/", "?page=api")).toBe("agent");
    expect(resolveInitialRoutePreloadKey("/game", "")).toBe("agent");
    expect(resolveInitialRoutePreloadKey("/studios/game", "")).toBe("agent");
    expect(resolveInitialRoutePreloadKey("/", "?page=game")).toBe("agent");
    expect(resolveInitialRoutePreloadKey("/explore", "")).toBe("explore");
    expect(resolveInitialRoutePreloadKey("/design/projects", "")).toBe("design");
    expect(resolveInitialRoutePreloadKey("/design/projects/proj-1", "")).toBe("designEditor");
    expect(resolveInitialRoutePreloadKey("/cinema", "")).toBe("cinema");
    expect(resolveInitialRoutePreloadKey("/cinema/text-to-video", "")).toBe("creative");
    expect(resolveInitialRoutePreloadKey("/", "", "#project/p1")).toBeNull();
    expect(resolveInitialRoutePreloadKey("/", "?templates=1")).toBeNull();
    expect(resolveInitialRoutePreloadKey("/", "?hostChrome=1")).toBeNull();
    expect(resolveInitialRoutePreloadKey("/assets", "")).toBe("assets");
    expect(resolveInitialRoutePreloadKey("/studios/ads", "")).toBe("scenarioHub");
    expect(resolveInitialRoutePreloadKey("/", "?page=ads")).toBe("scenarioHub");
    expect(resolveInitialRoutePreloadKey("/settings/general", "")).toBe("settings");
    expect(resolveInitialRoutePreloadKey("/mcp-setup", "")).toBe("mcp");
    expect(resolveInitialRoutePreloadKey("/plugins", "")).toBe("plugins");
  });

  it("maps initial URLs to minimal route-scoped i18n namespaces", () => {
    expect(resolveInitialI18nNamespaces("/", "")).toEqual(resolveInitialI18nNamespaces("/agent", ""));
    expect(resolveInitialI18nNamespaces("/explore", "")).toEqual(["skills", "design"]);
    expect(resolveInitialI18nNamespaces("/design/projects", "")).toEqual(["design"]);
    expect(resolveInitialI18nNamespaces("/design/projects/proj-1", "")).toEqual(["design", "super-agent"]);
    expect(resolveInitialI18nNamespaces("/assets", "")).toEqual(["assets", "game", "super-agent"]);
    expect(resolveInitialI18nNamespaces("/skills", "")).toEqual(["skills", "assets"]);
    expect(resolveInitialI18nNamespaces("/settings/general", "")).toEqual(["settings", "super-agent"]);
    expect(resolveInitialI18nNamespaces("/mcp-setup", "")).toEqual(["mcp", "settings"]);
    expect(resolveInitialI18nNamespaces("/plugins", "")).toEqual(["mcp", "skills", "settings", "assets"]);
    expect(resolveInitialI18nNamespaces("/agent", "")).toEqual(["super-agent", "game", "settings"]);
    expect(resolveInitialI18nNamespaces("/studios/ads", "")).toEqual(["scenario"]);
    expect(resolveInitialI18nNamespaces("/model-hub/seedance-2-5", "")).toEqual(["model-hub", "game"]);
    expect(resolveInitialI18nNamespaces("/", "", "#project/p1")).toEqual(["editor", "settings", "super-agent", "mcp", "assets"]);
  });

  it("keeps server resolvePreloadLocaleNamespaces in exact parity with client resolveInitialI18nNamespaces", () => {
    const urls: Array<[string, string]> = [
      ["/", ""],
      ["/", "?page=explore"],
      ["/", "?page=agent"],
      ["/", "?page=api"],
      ["/", "?page=game"],
      ["/", "?page=ads"],
      ["/", "?page=editor"],
      ["/", "?page=404"],
      ["/", "?page=unknown-page"],
      ["/", "?page=mcp"],
      ["/", "?page=settings&section=mcp"],
      ["/", "?page=cinema&model=seedance-2-5"],
      ["/", "?page=design&scene=text-to-image"],
      ["/", "?page=design&designProject=dp-1"],
      ["/", "?project=proj-1"],
      ["/", "?session=sess-1"],
      ["/", "?templates=1"],
      ["/", "?hostChrome=1"],
      ["/", "?hostChrome=1&project=proj-1"],
      ["/agent", ""],
      ["/agent/chat-123", ""],
      ["/explore", ""],
      ["/explore", "?templates=1"],
      ["/explore", "?hostChrome=1"],
      ["/game", ""],
      ["/game/explore", ""],
      ["/game/app/explore", ""],
      ["/game/templates", ""],
      ["/game/projects", ""],
      ["/game/projects/game-1", ""],
      ["/game/editor/game-1", ""],
      ["/game/play/game-1", ""],
      ["/studios/game", ""],
      ["/studios/game", "?game=g1&templates=1"],
      ["/studios/game/explore", ""],
      ["/studios/game/editor/game-1", ""],
      ["/design", "?templates=1"],
      ["/studios/shorts", ""],
      ["/studios/marketing", ""],
      ["/studios/explainer", ""],
      ["/studios/3d", ""],
      ["/studios/ads", ""],
      ["/studios/image", ""],
      ["/studios/video", ""],
      ["/design", ""],
      ["/design/prototype", ""],
      ["/design/projects", ""],
      ["/design/projects/proj-1", ""],
      ["/design/text-to-image", ""],
      ["/studios/design", ""],
      ["/studios/design", "?scene=deck"],
      ["/studios/design", "?scene=website"],
      ["/studios/design/prototype", ""],
      ["/studios/design/projects/proj-1", ""],
      ["/studios/motion", ""],
      ["/studios/motion", "?template=promo"],
      ["/templates", ""],
      ["/editor", ""],
      ["/editor/proj-1", ""],
      ["/editor/proj-1", "?hostChrome=1"],
      ["/create/text-to-image", ""],
      ["/create/unknown-scene", ""],
      ["/sound", ""],
      ["/sound/music", ""],
      ["/audio", ""],
      ["/audio/tts", ""],
      ["/cinema", ""],
      ["/cinema/text-to-video", ""],
      ["/motion", ""],
      ["/scenarios", ""],
      ["/scenarios/product-launch", ""],
      ["/scenarios/nonexistent", ""],
      ["/assets", ""],
      ["/apps", ""],
      ["/apps/drama-ad", ""],
      ["/skills", ""],
      ["/plugins", ""],
      ["/brand-kit", ""],
      ["/settings", ""],
      ["/settings/general", ""],
      ["/settings/mcp", ""],
      ["/mcp-setup", ""],
      ["/mcp-setup/claude", ""],
      ["/models/seedance-2-5", ""],
      ["/models/hub/seedance-2-5", ""],
      ["/model-hub", ""],
      ["/model-hub/seedance-2-5", ""],
      ["/model-hub/image", ""],
      ["/model-hub/unknown-hub", ""],
      ["/en/models/nano-banana-3", ""],
      ["/zh-CN/models/nano-banana-3", ""],
      ["/zh/models/nano-banana-3", ""],
      ["/ja/models/nano-banana-3", ""],
      ["/pricing", ""],
      ["/ja/pricing", ""],
      ["/ja/studios/game", ""],
      ["/zh/studios/tv", ""],
      ["/404", ""],
      ["/nonexistent-route-404", ""],
    ];

    for (const [pathname, search] of urls) {
      const query = search ? new URLSearchParams(search) : undefined;
      const expected = ["core", ...resolveInitialI18nNamespaces(pathname, search)];
      expect(
        [...resolvePreloadLocaleNamespaces(pathname, query)],
        `Server/client locale namespace drift for ${pathname}${search}`,
      ).toEqual(expected);
    }
  });
});
