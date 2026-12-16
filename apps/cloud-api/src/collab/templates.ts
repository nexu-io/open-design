export interface DesignTemplate {
  templateId: string;
  title: string;
  entryPath: string;
  files: readonly { path: string; content: string; contentType: string }[];
}

// The host can provide a reader for design-templates/ without exposing filesystem paths to callers.
export interface CatalogDeps {
  loadTemplates?: () => readonly DesignTemplate[] | Promise<readonly DesignTemplate[]>;
}

export async function listTemplates({ loadTemplates }: CatalogDeps = {}): Promise<readonly DesignTemplate[]> {
  if (loadTemplates) return loadTemplates();
  return [
    {
      templateId: 'blank', title: 'Blank page', entryPath: 'index.html',
      files: [{
        path: 'index.html', contentType: 'text/html',
        content: '<!doctype html><meta charset="utf-8"><title>Untitled</title><main></main>',
      }],
    },
    {
      templateId: 'portfolio', title: 'Portfolio', entryPath: 'index.html',
      files: [
        {
          path: 'index.html', contentType: 'text/html',
          content: '<!doctype html><meta charset="utf-8"><title>Portfolio</title>' +
            '<link rel="stylesheet" href="style.css"><main><h1>Selected work</h1><p>My first project</p></main>',
        },
        {
          path: 'style.css', contentType: 'text/css',
          content: 'main { max-width: 60rem; margin: 12vh auto; padding: 2rem; font: 1.25rem system-ui; }',
        },
      ],
    },
  ];
}
