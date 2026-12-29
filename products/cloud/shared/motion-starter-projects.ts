import catalog from './motion-starter-projects.json' with { type: 'json' };

export const motionStarterProjects = catalog.projects.map((project, index) => ({
  ...project,
  sortOrder: 100 + index,
  author: catalog.author,
  sourceUrl: project.sourceUrl ?? catalog.source + project.id,
}));

// Reuse the licensed renderer shipped with the welcome project.
export const audioStarterAssets = catalog.audioStarterAssets.map(([source, target]) => [source, target] as const);
