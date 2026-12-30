import type { SuperAgentChat, SuperAgentResourceCatalog } from '../../../shared/super-agent';
import { apiUrl } from '../../../shared/api-paths';
export const CHAT_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

export const createSampleChat = (sampleResources: SuperAgentResourceCatalog): SuperAgentChat => ({
  id: CHAT_ID,
  title: 'Neon Arcade Build',
  engine: 'codex',
  model: 'gpt-5',
  permissionMode: 'on-request',
  createdAt: 1000,
  updatedAt: 2000,
  state: 'waiting',
  messages: [
    {
      id: 'm1',
      role: 'user',
      text: 'Build me a playable neon game',
      createdAt: 1001,
      attachments: [sampleResources.items[2]],
    },
    {
      id: 'm2',
      role: 'tool',
      text: 'openmotion_design_project: Neon Arcade',
      createdAt: 1002,
      toolEvent: {
        callId: 'c1',
        tool: 'openmotion_design_project',
        label: 'Created HTML design project',
        status: 'completed',
        summary: 'Neon Arcade',
        artifactId: 'design:dproj-1',
        startedAt: 1002,
        finishedAt: 1003,
      },
    },
    {
      id: 'm3',
      role: 'assistant',
      text: 'Created **Neon Arcade** for you.',
      createdAt: 1004,
    },
  ],
  artifacts: [
    {
      id: 'design:dproj-1',
      kind: 'design-project',
      title: 'Neon Arcade',
      subtitle: 'prototype',
      projectId: 'dproj-1',
      scenario: 'prototype',
      entry: 'index.html',
      revision: 'rev-1',
      url: apiUrl('design/raw/dproj-1/index.html?rev=rev-1'),
      createdAt: 1003,
      updatedAt: 1003,
    },
    {
      id: 'asset:asset-img-1:v1',
      kind: 'asset-image',
      title: 'Hero Backdrop',
      subtitle: 'image',
      assetId: 'asset-img-1',
      versionId: 'v1',
      url: apiUrl('assets/asset-img-1/versions/v1/media'),
      downloadUrl: apiUrl('assets/asset-img-1/versions/v1/media?download=1'),
      createdAt: 1005,
      updatedAt: 1005,
    },
  ],
  activeArtifactId: 'design:dproj-1',
  approvals: [
    {
      id: 'appr-1',
      kind: 'generation',
      title: 'Generate media asset',
      detail: '{"prompt":"neon spaceship"}',
    },
  ],
});

export function designFixtures(extraVideoAssets: number, sampleResources: SuperAgentResourceCatalog) {
  const designItems = [
    {
      id: 'tpl-proto-1',
      kind: 'design-template',
      title: 'Fintech Interactive Landing',
      subtitle: 'prototype',
      scenario: 'prototype',
      previewUrl: apiUrl('design/catalog/templates/tpl-proto-1/preview/index.html'),
      tags: ['saas', 'landing'],
    },
    {
      id: 'tpl-mobile-1',
      kind: 'design-template',
      title: 'Fitness Tracker App',
      subtitle: 'mobile-app',
      scenario: 'mobile-app',
      previewUrl: apiUrl('design/catalog/templates/tpl-mobile-1/preview/index.html'),
      tags: ['mobile', 'health'],
    },
    {
      id: 'tpl-deck-1',
      kind: 'design-template',
      title: 'Series A Pitch Deck',
      subtitle: 'deck',
      scenario: 'deck',
      previewUrl: apiUrl('design/catalog/templates/tpl-deck-1/preview/index.html'),
      tags: ['pitch', 'slides'],
    },
    {
      id: 'tpl-doc-1',
      kind: 'design-template',
      title: 'Executive Finance Report',
      subtitle: 'document',
      scenario: 'document',
      previewUrl: apiUrl('design/catalog/templates/tpl-doc-1/preview/index.html'),
      tags: ['report', 'a4'],
    },
    {
      id: 'tpl-clone-1',
      kind: 'design-template',
      title: 'Developer Docs Clone',
      subtitle: 'web-clone',
      scenario: 'web-clone',
      previewUrl: apiUrl('design/catalog/templates/tpl-clone-1/preview/index.html'),
      tags: ['docs', 'clone'],
    },
    {
      id: 'tpl-live-1',
      kind: 'design-template',
      title: 'Live Sales Telemetry',
      subtitle: 'live-artifact',
      scenario: 'live-artifact',
      previewUrl: apiUrl('design/catalog/templates/tpl-live-1/preview/index.html'),
      tags: ['kpi', 'data'],
    },
    {
      id: 'tpl-webgl-1',
      kind: 'design-template',
      title: '3D Shader Stage',
      subtitle: 'webgl',
      scenario: 'webgl',
      previewUrl: apiUrl('design/catalog/templates/tpl-webgl-1/preview/index.html'),
      tags: ['shader', '3d'],
    },
  ];
  const designProjects = [
    {
      id: 'dproj-custom-1',
      kind: 'design-project',
      title: 'My Custom Landing',
      subtitle: 'prototype',
      scenario: 'prototype',
      previewUrl: apiUrl('design/raw/dproj-custom-1/index.html'),
    },
  ];
  const brandKits = sampleResources.items.filter(item => item.kind === 'brand-kit');
  const designSkills = [
    {
      id: 'design-editorial',
      kind: 'design-skill',
      title: 'Editorial Layout Skill',
      subtitle: 'document',
      scenario: 'document',
    },
  ];
  const assets = [
    {
      id: 'asset-poster-1',
      kind: 'asset',
      title: 'Product Hero Poster',
      subtitle: 'image',
      modality: 'image',
      versionId: 'v1',
      previewUrl: apiUrl('assets/asset-poster-1/versions/v1/media'),
    },
    {
      id: 'asset-clip-1',
      kind: 'asset',
      title: 'Product Video',
      modality: 'video',
      versionId: 'v1',
      previewUrl: apiUrl('assets/asset-clip-1/versions/v1/file'),
    },
    ...Array.from({ length: extraVideoAssets }, (_, index) => ({
      id: `extra-video-${index + 1}`,
      kind: 'asset',
      title: `Extra Video ${index + 1}`,
      modality: 'video',
    })),
  ];

  return { designItems, designProjects, brandKits, designSkills, assets };
}
