import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ThemeAiPart } from './gameSkins';

const calls = vi.hoisted(() => ({ list: [] as Array<{ prompt: string; references?: unknown[]; parameters?: Record<string, unknown> }>, fail: new Set<string>(), flaky: new Set<string>(), unsaved: new Set<string>(), recovered: [] as string[], resumed: [] as string[], slow: new Set<string>(), flakyThenUnsaved: new Map<string, number>() }));
vi.mock('./heroDrawing', async importOriginal => ({
  ...(await importOriginal<typeof import('./heroDrawing')>()),
  drawPicture: vi.fn(async (_model: unknown, prompt: string, options: { references?: unknown[]; parameters?: Record<string, unknown>; title?: string }) => {
    calls.list.push({ prompt, references: options.references, parameters: options.parameters });
    const asset = options.title?.split(' · ').at(-1) ?? '';
    if (calls.fail.has(asset)) throw new Error('model refused ' + asset);
    if (calls.flaky.delete(asset)) throw new (await import('./heroDrawing')).HeroDrawError('failed', 'provider_error', true);
    if (calls.unsaved.delete(asset)) throw new (await import('./heroDrawing')).HeroDrawError('failed', 'save failed', false, undefined, `job-${asset}`);
    if (calls.slow.delete(asset)) throw new (await import('./heroDrawing')).HeroDrawError('timeout', undefined, false, undefined, undefined, `job-${asset}`);
    if (calls.flakyThenUnsaved.has(asset)) {
      const first = calls.flakyThenUnsaved.get(asset)!;
      calls.flakyThenUnsaved.set(asset, first + 1);
      if (first === 0) throw new (await import('./heroDrawing')).HeroDrawError('failed', 'provider_error', true);
      calls.flakyThenUnsaved.delete(asset);
      throw new (await import('./heroDrawing')).HeroDrawError('failed', 'save failed', false, undefined, `job2-${asset}`);
    }
    return { blob: new Blob([asset]), saved: { assetId: `asset-${asset}`, versionId: 'v1' }, jobId: `job-${asset}`, durationMs: 10 };
  }),
  resumePicture: vi.fn(async (jobId: string) => {
    calls.resumed.push(jobId);
    const asset = jobId.replace('job-', '');
    return { blob: new Blob([asset]), saved: { assetId: `asset-${asset}`, versionId: 'v1' }, jobId, durationMs: 5 };
  }),
  recoverPicture: vi.fn(async (jobId: string) => {
    calls.recovered.push(jobId);
    const asset = jobId.replace('job-', '');
    return { blob: new Blob([asset]), saved: { assetId: `asset-${asset}`, versionId: 'v1' }, jobId, durationMs: 5 };
  }),
}));
const { drawTheme, themeName, themePartPrompt, ThemeDrawError } = await import('./themeDrawing');

const parts: ThemeAiPart[] = [
  { asset: 'bg', role: 'scene', width: 1136, height: 640, clearTop: 0.11, describe: 'A side-view underground cross-section where treasures hide' },
  { asset: 'sky', role: 'sky', width: 1136, height: 460 },
  { asset: 'car', role: 'hero' },
];
const model = {
  id: 'account:gpt-image-2.6-flare', provider: 'account', modelId: 'gpt-image-2.6-flare', mode: 'text-to-image', modality: 'image' as const, supportsImageReference: true,
  generationOptions: { fields: [
    { key: 'background', choices: [{ value: 'auto' }, { value: 'transparent' }] },
    { key: 'quality', choices: [{ value: 'low' }, { value: 'high' }] },
    { key: 'aspect_ratio', choices: [{ value: '1:1' }, { value: '3:2' }, { value: '16:9' }] },
  ] },
};
const finish = async (part: ThemeAiPart) => `data:image/webp;base64,${part.asset}`;

describe('drawTheme', () => {
  beforeEach(() => { calls.list = []; calls.fail.clear(); calls.flaky.clear(); calls.unsaved.clear(); calls.slow.clear(); calls.flakyThenUnsaved.clear(); calls.recovered = []; calls.resumed = []; });

  it('waits on a timed-out job again instead of submitting another one', async () => {
    calls.slow.add('car');
    let error: InstanceType<typeof ThemeDrawError> | undefined;
    try { await drawTheme(model as never, parts, 'Night market', { finish }); } catch (caught) { error = caught as never; }
    expect(error!.running).toEqual({ car: 'job-car' });
    calls.list = [];
    await drawTheme(model as never, parts, 'Night market', { finish, have: error!.assets, running: error!.running, reference: error!.reference });
    expect(calls.list).toHaveLength(0);
    expect(calls.resumed).toEqual(['job-car']);
  });

  it('forgets a recovered job that ended cancelled and reports it as a failure, so the next retry draws again', async () => {
    const hero = await import('./heroDrawing');
    vi.mocked(hero.resumePicture).mockRejectedValueOnce(new hero.HeroDrawError('cancelled', undefined, false, undefined, undefined, undefined, undefined, Date.now() - 120_000));
    let error: InstanceType<typeof ThemeDrawError> | undefined;
    try { await drawTheme(model as never, parts, 'Night market', { finish, have: { bg: 'a', sky: 'b' }, running: { car: 'job-car' } }); } catch (caught) { error = caught as never; }
    expect(error!.running).toEqual({});
    expect((error!.cause as InstanceType<typeof hero.HeroDrawError>).reason).toBe('failed');
    calls.list = [];
    await drawTheme(model as never, parts, 'Night market', { finish, have: error!.assets, running: error!.running });
    expect(calls.list).toHaveLength(1);
    expect(calls.list[0].prompt).toContain('Side view facing right');
  });

  it('keeps a job the service only just cancelled, since its worker may still save a picture', async () => {
    const hero = await import('./heroDrawing');
    vi.mocked(hero.resumePicture).mockRejectedValueOnce(new hero.HeroDrawError('cancelled', undefined, false, undefined, undefined, undefined, undefined, Date.now() - 5_000));
    let error: InstanceType<typeof ThemeDrawError> | undefined;
    try { await drawTheme(model as never, parts, 'Night market', { finish, have: { bg: 'a', sky: 'b' }, running: { car: 'job-car' } }); } catch (caught) { error = caught as never; }
    expect(error!.running).toEqual({ car: 'job-car' });
    expect((error!.cause as InstanceType<typeof hero.HeroDrawError>).reason).toBe('failed');
  });

  it('keeps a recovered job when the player stops, since the cancel may not have reached the service', async () => {
    const hero = await import('./heroDrawing');
    const controller = new AbortController();
    vi.mocked(hero.resumePicture).mockImplementationOnce(async () => { controller.abort(); throw new hero.HeroDrawError('cancelled'); });
    let error: InstanceType<typeof ThemeDrawError> | undefined;
    try { await drawTheme(model as never, parts, 'Night market', { finish, signal: controller.signal, have: { bg: 'a', sky: 'b' }, running: { car: 'job-car' } }); } catch (caught) { error = caught as never; }
    expect(error!.running).toEqual({ car: 'job-car' });
    expect((error!.cause as InstanceType<typeof hero.HeroDrawError>).reason).toBe('cancelled');
    expect(calls.list).toHaveLength(0);
  });

  it('keeps a running job when checking on it fails during a retry', async () => {
    const hero = await import('./heroDrawing');
    vi.mocked(hero.resumePicture).mockRejectedValueOnce(new TypeError('network down'));
    let error: InstanceType<typeof ThemeDrawError> | undefined;
    try { await drawTheme(model as never, parts, 'Night market', { finish, have: { bg: 'a', sky: 'b' }, running: { car: 'job-car' } }); } catch (caught) { error = caught as never; }
    expect(error!.running).toEqual({ car: 'job-car' });
    expect(calls.list).toHaveLength(0);
  });

  it('keeps what the automatic redraw left behind, so the next retry saves it instead of paying again', async () => {
    calls.flakyThenUnsaved.set('sky', 0);
    let error: InstanceType<typeof ThemeDrawError> | undefined;
    try { await drawTheme(model as never, parts, 'Night market', { finish }); } catch (caught) { error = caught as never; }
    expect(error!.unsaved).toEqual({ sky: 'job2-sky' });
    calls.list = [];
    await drawTheme(model as never, parts, 'Night market', { finish, have: error!.assets, unsaved: error!.unsaved, reference: error!.reference });
    expect(calls.list).toHaveLength(0);
    expect(calls.recovered).toEqual(['job2-sky']);
  });

  it('never draws a picture again when the provider may have produced it, and a retry saves it instead (no double charge)', async () => {
    calls.unsaved.add('sky');
    let error: InstanceType<typeof ThemeDrawError> | undefined;
    try { await drawTheme(model as never, parts, 'Night market', { finish }); } catch (caught) { error = caught as never; }
    expect(error).toBeInstanceOf(ThemeDrawError);
    expect(calls.list.filter(call => call.prompt.includes('panoramic sky'))).toHaveLength(1);
    expect(error!.unsaved).toEqual({ sky: 'job-sky' });
    calls.list = [];
    calls.recovered = [];
    const result = await drawTheme(model as never, parts, 'Night market', { finish, have: error!.assets, saved: error!.saved, unsaved: error!.unsaved, reference: error!.reference });
    expect(calls.list).toHaveLength(0);
    expect(calls.recovered).toEqual(['job-sky']);
    expect(Object.keys(result.assets).sort()).toEqual(['bg', 'car', 'sky']);
  });

  it('retries a picture once without the reference when the provider fails it', async () => {
    calls.flaky.add('sky');
    const result = await drawTheme(model as never, parts, 'Night market', { finish });
    expect(Object.keys(result.assets).sort()).toEqual(['bg', 'car', 'sky']);
    const skies = calls.list.filter(call => call.prompt.includes('panoramic sky'));
    expect(skies).toHaveLength(2);
    expect(skies[0].references).toHaveLength(1);
    expect(skies[1].references).toBeUndefined();
  });

  it('draws the scene first, then the rest with the scene as their style reference, and reports each picture', async () => {
    const progress: Array<{ done: number; drawing: string[] }> = [];
    const result = await drawTheme(model as never, parts, 'Cyberpunk night market', { finish, onProgress: next => progress.push({ done: next.done, drawing: next.drawing }) });
    expect(Object.keys(result.assets).sort()).toEqual(['bg', 'car', 'sky']);
    expect(calls.list[0].prompt).toContain('cross-section');
    expect(calls.list[0].references).toBeUndefined();
    expect(calls.list.slice(1).every(call => JSON.stringify(call.references) === JSON.stringify([{ assetId: 'asset-bg', versionId: 'v1' }]))).toBe(true);
    // One shared style sentence keeps the set consistent.
    expect(calls.list.every(call => call.prompt.includes('Theme: "Cyberpunk night market"'))).toBe(true);
    // Wide pictures ask for the widest ratio offered; only the hero asks for a transparent background.
    expect(calls.list[0].parameters).toEqual({ quality: 'low', aspect_ratio: '16:9' });
    expect(calls.list.find(call => call.prompt.includes('Side view facing right'))!.parameters).toEqual({ background: 'transparent', quality: 'low', aspect_ratio: '1:1' });
    expect(progress[0]).toEqual({ done: 0, drawing: ['bg'] });
    expect(progress.at(-1)!.done).toBe(3);
  });

  it('keeps the pictures already drawn when one fails, and a retry only draws the missing one', async () => {
    calls.fail.add('car');
    let kept: Record<string, string> = {};
    let reference: unknown;
    try {
      await drawTheme(model as never, parts, 'Candy volcano island', { finish });
      throw new Error('expected a failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ThemeDrawError);
      kept = (error as InstanceType<typeof ThemeDrawError>).assets;
      reference = (error as InstanceType<typeof ThemeDrawError>).reference;
    }
    expect(Object.keys(kept).sort()).toEqual(['bg', 'sky']);
    calls.fail.clear();
    calls.list = [];
    const result = await drawTheme(model as never, parts, 'Candy volcano island', { finish, have: kept, reference: reference as never });
    expect(calls.list).toHaveLength(1);
    expect(calls.list[0].prompt).toContain('Side view facing right');
    expect(calls.list[0].references).toEqual([{ assetId: 'asset-bg', versionId: 'v1' }]);
    expect(Object.keys(result.assets).sort()).toEqual(['bg', 'car', 'sky']);
  });

  it('reads back a picture the model produced when only finishing it failed, instead of drawing it again', async () => {
    const fetchMock = vi.fn(async () => new Response(new Blob(['car'])));
    vi.stubGlobal('fetch', fetchMock);
    let failOnce = true;
    const flakyFinish = async (part: ThemeAiPart) => {
      if (part.asset === 'car' && failOnce) { failOnce = false; throw new Error('decode failed'); }
      return finish(part);
    };
    let error: InstanceType<typeof ThemeDrawError> | undefined;
    try { await drawTheme(model as never, parts, 'Night market', { finish: flakyFinish }); } catch (caught) { error = caught as never; }
    expect(error!.saved.car).toEqual({ assetId: 'asset-car', versionId: 'v1' });
    calls.list = [];
    const result = await drawTheme(model as never, parts, 'Night market', { finish: flakyFinish, have: error!.assets, saved: error!.saved, reference: error!.reference });
    expect(calls.list).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledWith('/motion-api/assets/asset-car/versions/v1/file');
    expect(Object.keys(result.assets).sort()).toEqual(['bg', 'car', 'sky']);
    vi.unstubAllGlobals();
  });

  it('sends no reference to a model that cannot take one', async () => {
    await drawTheme({ ...model, supportsImageReference: false } as never, parts, 'Ancient Egyptian tomb', { finish });
    expect(calls.list.every(call => call.references === undefined)).toBe(true);
  });
});

describe('theme naming and prompts', () => {
  it('draws a prop or a hero as the card says: view, subject and cut-out', () => {
    const roof = themePartPrompt({ asset: 'roof', role: 'prop', describe: 'One tile of the rooftop the hero runs on', view: 'side' }, 'Snowy village');
    expect(roof).toContain('A single game object for a 2D side-view arcade game.');
    expect(roof).toContain('One tile of the rooftop');
    expect(roof).toContain('on a transparent background');
    const car = themePartPrompt({ asset: 'car', role: 'hero', view: 'top-down', subject: 'vehicle' }, 'Neon');
    expect(car).toContain('A single game vehicle for a 2D top-down arcade game, the hero the player controls.');
    expect(car).toContain('Top-down view from directly above');
    const opaque = themePartPrompt({ asset: 'tile', role: 'prop', transparent: false }, 'x');
    expect(opaque).not.toContain('transparent background');
  });

  it('names a theme after the first words of its description', () => {
    expect(themeName('赛博朋克夜市')).toBe('赛博朋克夜市');
    expect(themeName('赛博朋克风格的热闹夜市小吃街')).toBe('赛博朋克风格的热…');
    expect(themeName('Snowy North Pole workshop')).toBe('Snowy North Pole…');
  });
  it('asks for a scene without the items the game draws itself', () => {
    expect(themePartPrompt(parts[0], 'x')).toContain('No characters, no vehicles, no game items');
    expect(themePartPrompt(parts[0], 'x')).toContain('underground cross-section');
  });
});
