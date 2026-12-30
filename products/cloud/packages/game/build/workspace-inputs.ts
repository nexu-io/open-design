import manifest from "../open-design.json" with { type: "json" };
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { normalizePath } from "vite";
import { communityGames } from "../../../shared/community-games.ts";
import { isDisplayableCommunityItem, type CommunityFeedItem } from "../../../shared/game-community-feed.ts";
import { isListedGameTemplate } from "../../../shared/game-contract.ts";

const root = resolve(import.meta.dirname, "../../..");
const motion = resolve(root, "studio/src/motion");

const communityFeed: CommunityFeedItem[] = JSON.parse(readFileSync(resolve(root, "shared/game-community-feed.json"), "utf8"));
const repositoryMedia = JSON.parse(readFileSync(resolve(root, "repository-media.json"), "utf8")) as {
  files: Array<{ path: string; url: string }>;
};
const hostedGamePreviewUrls = Object.fromEntries(
  repositoryMedia.files
    .filter(file => file.path.startsWith("library/game-previews/"))
    .map(file => [file.path.slice("library/game-previews/".length).replace(/\.mp4$/i, ""), file.url]),
);

const bundledGameIds = readdirSync(resolve(root, "templates/games"), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && isListedGameTemplate(entry.name) && existsSync(resolve(root, "templates/games", entry.name, "game.json")))
  .map(entry => entry.name)
  .sort();

export const gameDefines = {
  // The mounted Game package does not serve the standalone Create preview videos.
  __STUDIO_PREVIEW_URLS__: "{}",
  __HOSTED_GAME_PREVIEW_URLS__: JSON.stringify(hostedGamePreviewUrls),
  __BUNDLED_GAME_IDS__: JSON.stringify(bundledGameIds),
  __COMMUNITY_GAME_IDS__: JSON.stringify(communityGames.map(game => game.id)),
  __GAME_COMMUNITY_ITEM_IDS__: JSON.stringify(communityFeed.filter(isDisplayableCommunityItem).map(item => item.id)),
  __OD_MOUNTED_PRODUCT__: JSON.stringify(manifest.od.tracking.product),
};

// Exact source files used by Game. Non-Game views can still be reached through
// lazy imports, so all imports of each reviewed file are checked separately.
export const workspaceInputs = new Set([
  "AssetHoverVideo.tsx", "HorizontalRail.tsx", "MediaModelPopover.tsx", "mediaModelPopover.css",
  "ModelPickerMenu.tsx", "modelPickerMenu.css",
  "RouteSurfaceFallback.tsx", "settingsPrimitives.tsx",
  "creationModels.ts", "creativeStudios.ts", "generationLabels.ts", "imageMenuModels.ts",
  "modelHubMeta.ts", "studioDestinations.ts", "hostedGamePreviews.ts", "model-hubs/fableCollection.ts",
  "modelAssetPreview.css", "model-hubs/fableAgentSelection.ts", "studioProviders.ts",
  "gameAssetPreview/index.ts", "gameAssetPreview/GameAssetPreview.tsx", "gameAssetPreview/InspectorControls.tsx",
  "gameAssetPreview/SpritePreview.tsx", "gameAssetPreview/TiledMap.ts",
  "gameAssetPreview/TiledMapPreview.tsx", "gameAssetPreview/atlas.ts", "gameAssetPreview/formats.ts",
  "gameAssetPreview/gltfResources.js",
  "p2Deferred.ts", "useCoveredTemplates.ts", "templateCollectionRoutes.ts", "templateCollections.ts",
  "templateDiscovery.ts", "templateDiscoveryTaxonomy.ts", "templatePurposeAliases.json",
  "waveform.ts",
].map((name) => normalizePath(resolve(motion, name))));
