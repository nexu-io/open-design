import {
  CANVAS_ARTBOARD_PRESETS,
  type CanvasMutationResponse,
  type CreateCanvasArtboardResponse,
  type ProjectCanvasResponse,
} from '@open-design/contracts';

interface CanvasCliDeps {
  resolveDaemonBaseUrl: (flags: Record<string, string | boolean | undefined>) => Promise<string>;
}

function printCanvasHelp(): void {
  console.log(`Usage:
  od canvas show <projectId> [--json]
  od canvas init <projectId> [--title <title>] [--json]
  od canvas add <projectId> --title <title> [--file <path>] [--width <n>] [--height <n>] [--x <n>] [--y <n>] [--preset <id>] [--page <pageId>] [--json]
  od canvas move <projectId> <artboardId> [--x <n>] [--y <n>] [--width <n>] [--height <n>] [--title <title>] [--json]
  od canvas remove <projectId> <artboardId> [--delete-file] [--json]

Manage multi-artboard canvas layouts through the daemon HTTP API.

Presets: ${CANVAS_ARTBOARD_PRESETS.map((p) => `${p.id}(${p.width}x${p.height})`).join(', ')}

Options:
  --daemon-url <url>          Override daemon URL.
  --json                      Emit the daemon response as JSON.`);
}

function parseCanvasArgs(argv: string[]): {
  sub: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
} {
  const stringFlags = new Set([
    'title', 'file', 'width', 'height', 'x', 'y', 'preset', 'page', 'daemon-url',
  ]);
  const boolFlags = new Set(['json', 'help', 'h', 'delete-file']);
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === '-h' || token === '--help') {
      flags.help = true;
      continue;
    }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      const rawKey = eq >= 0 ? token.slice(2, eq) : token.slice(2);
      if (boolFlags.has(rawKey)) {
        flags[rawKey] = eq >= 0 ? token.slice(eq + 1) !== 'false' : true;
        continue;
      }
      if (stringFlags.has(rawKey)) {
        if (eq >= 0) {
          flags[rawKey] = token.slice(eq + 1);
        } else {
          const next = argv[i + 1];
          if (next === undefined) {
            throw new Error(`--${rawKey} requires a value`);
          }
          flags[rawKey] = next;
          i += 1;
        }
        continue;
      }
      throw new Error(`unknown flag: --${rawKey}`);
    }
    positionals.push(token);
  }

  const [sub = '', ...rest] = positionals;
  return { sub, positionals: rest, flags };
}

function parseOptionalNumber(raw: string | boolean | undefined, flagName: string): number | undefined {
  if (raw === undefined || typeof raw === 'boolean') return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new Error(`--${flagName} must be a finite number`);
  }
  return num;
}

export async function executeCanvasCli(argv: string[], deps: CanvasCliDeps): Promise<void> {
  let parsed;
  try {
    parsed = parseCanvasArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    printCanvasHelp();
    process.exit(2);
  }

  const { sub, positionals, flags } = parsed;
  if (!sub || flags.help) {
    printCanvasHelp();
    return;
  }

  const [projectId, artboardId] = positionals;
  if (!projectId) {
    console.error(`od canvas ${sub} requires <projectId>`);
    printCanvasHelp();
    process.exit(2);
  }

  const base = await deps.resolveDaemonBaseUrl(flags);
  const asJson = flags.json === true;

  if (sub === 'show') {
    const res = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}/canvas`);
    const payload = (await res.json()) as ProjectCanvasResponse;
    if (!res.ok) {
      console.error(JSON.stringify(payload));
      process.exit(1);
    }
    if (asJson) {
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
      return;
    }
    const manifest = payload.manifest;
    console.log(`Canvas (${payload.source}, rev ${manifest.revision}): ${manifest.title ?? projectId}`);
    for (const page of manifest.pages ?? []) {
      console.log(`  ${page.name} (${page.id}):`);
      for (const ab of page.artboards ?? []) {
        console.log(`    - ${ab.id}\t${ab.title}\t${ab.file}\t${ab.width}x${ab.height} @ (${ab.x}, ${ab.y})`);
      }
    }
    return;
  }

  if (sub === 'init') {
    const getRes = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}/canvas`);
    const getPayload = (await getRes.json()) as ProjectCanvasResponse;
    if (!getRes.ok) {
      console.error(JSON.stringify(getPayload));
      process.exit(1);
    }
    const manifest = {
      ...getPayload.manifest,
      ...(typeof flags.title === 'string' && flags.title.trim() ? { title: flags.title.trim() } : {}),
    };
    const putRes = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}/canvas`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ manifest, baseRevision: manifest.revision, mergeStrategy: 'merge-layout' }),
    });
    const putPayload = (await putRes.json()) as CanvasMutationResponse;
    if (!putRes.ok) {
      console.error(JSON.stringify(putPayload));
      process.exit(1);
    }
    if (asJson) {
      process.stdout.write(`${JSON.stringify(putPayload, null, 2)}\n`);
      return;
    }
    console.log(`[canvas] initialized rev ${putPayload.manifest.revision}`);
    return;
  }

  if (sub === 'add') {
    const title = typeof flags.title === 'string' ? flags.title.trim() : '';
    if (!title) {
      console.error('od canvas add requires --title <title>');
      process.exit(2);
    }
    const presetObj = typeof flags.preset === 'string'
      ? CANVAS_ARTBOARD_PRESETS.find((p) => p.id === flags.preset)
      : undefined;
    const width = parseOptionalNumber(flags.width, 'width') ?? presetObj?.width ?? 1440;
    const height = parseOptionalNumber(flags.height, 'height') ?? presetObj?.height ?? 900;
    const x = parseOptionalNumber(flags.x, 'x');
    const y = parseOptionalNumber(flags.y, 'y');

    const res = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}/canvas/artboards`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title,
        width,
        height,
        ...(typeof flags.file === 'string' ? { file: flags.file } : {}),
        ...(typeof flags.page === 'string' ? { pageId: flags.page } : {}),
        ...(typeof flags.preset === 'string' ? { preset: flags.preset } : {}),
        ...(x !== undefined ? { x } : {}),
        ...(y !== undefined ? { y } : {}),
      }),
    });
    const payload = (await res.json()) as CreateCanvasArtboardResponse;
    if (!res.ok) {
      console.error(JSON.stringify(payload));
      process.exit(1);
    }
    if (asJson) {
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
      return;
    }
    console.log(`[canvas] added ${payload.artboard.id} (${payload.artboard.file}, ${payload.artboard.width}x${payload.artboard.height})`);
    return;
  }

  if (sub === 'move') {
    if (!artboardId) {
      console.error('od canvas move requires <projectId> <artboardId>');
      process.exit(2);
    }
    const x = parseOptionalNumber(flags.x, 'x');
    const y = parseOptionalNumber(flags.y, 'y');
    const width = parseOptionalNumber(flags.width, 'width');
    const height = parseOptionalNumber(flags.height, 'height');
    const res = await fetch(
      `${base}/api/projects/${encodeURIComponent(projectId)}/canvas/artboards/${encodeURIComponent(artboardId)}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(x !== undefined ? { x } : {}),
          ...(y !== undefined ? { y } : {}),
          ...(width !== undefined ? { width } : {}),
          ...(height !== undefined ? { height } : {}),
          ...(typeof flags.title === 'string' ? { title: flags.title } : {}),
        }),
      },
    );
    const payload = (await res.json()) as CanvasMutationResponse;
    if (!res.ok) {
      console.error(JSON.stringify(payload));
      process.exit(1);
    }
    if (asJson) {
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
      return;
    }
    console.log(`[canvas] updated ${artboardId} (rev ${payload.manifest.revision})`);
    return;
  }

  if (sub === 'remove') {
    if (!artboardId) {
      console.error('od canvas remove requires <projectId> <artboardId>');
      process.exit(2);
    }
    const qs = flags['delete-file'] === true ? '?deleteFile=1' : '';
    const res = await fetch(
      `${base}/api/projects/${encodeURIComponent(projectId)}/canvas/artboards/${encodeURIComponent(artboardId)}${qs}`,
      { method: 'DELETE' },
    );
    const payload = (await res.json()) as CanvasMutationResponse;
    if (!res.ok) {
      console.error(JSON.stringify(payload));
      process.exit(1);
    }
    if (asJson) {
      process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
      return;
    }
    console.log(`[canvas] removed ${artboardId} (rev ${payload.manifest.revision})`);
    return;
  }

  console.error(`unknown subcommand: od canvas ${sub}`);
  printCanvasHelp();
  process.exit(2);
}
