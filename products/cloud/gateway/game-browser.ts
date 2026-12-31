import { runtimeEnv } from '../shared/runtime-env.ts';
import type { Browser } from 'puppeteer-core';
import { browserAutomation, browserExecutable, requireLinuxChromiumSandbox } from '../browser.ts';
import type { GameCard } from '../shared/game-contract.ts';
import { GameError } from '../shared/game-error.ts';

export const GAME_BROWSER_BASE_ARGS = [
  '--mute-audio',
  '--use-gl=swiftshader',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--no-first-run',
  '--no-default-browser-check',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  '--disable-quic',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
] as const;

export type GameViewport = { width: number; height: number; deviceScaleFactor: number };

export const LANDSCAPE_GAME_VIEWPORT: Readonly<GameViewport> = Object.freeze({ width: 1280, height: 720, deviceScaleFactor: 1 });
export const PORTRAIT_GAME_VIEWPORT: Readonly<GameViewport> = Object.freeze({ width: 720, height: 1280, deviceScaleFactor: 1 });

/** Resolve headless browser/capture viewport for a game's orientation, honoring optional caller overrides. */
export function gameViewportFor(
  game?: Pick<GameCard, 'orientation'> | null,
  override?: Partial<GameViewport>,
): GameViewport {
  const base = game?.orientation === 'portrait' ? PORTRAIT_GAME_VIEWPORT : LANDSCAPE_GAME_VIEWPORT;
  if (!override) return { ...base };
  const width = override.width ?? base.width;
  const height = override.height ?? base.height;
  const deviceScaleFactor = override.deviceScaleFactor ?? base.deviceScaleFactor;
  if (!Number.isInteger(width) || width < 240 || width > 2560 || !Number.isInteger(height) || height < 240 || height > 2560) {
    throw new GameError('Viewport width and height must be integers between 240 and 2560', 400, 'GAME_SCRIPT_INVALID', false);
  }
  if (!Number.isFinite(deviceScaleFactor) || deviceScaleFactor < 1 || deviceScaleFactor > 3) {
    throw new GameError('Viewport deviceScaleFactor must be between 1 and 3', 400, 'GAME_SCRIPT_INVALID', false);
  }
  return { width, height, deviceScaleFactor };
}

export async function launchGameBrowser(
  puppeteer: { launch: (options: Record<string, unknown>) => Promise<Browser> },
  options: { executablePath: string; userDataDir: string; tmpDir?: string; timeout?: number; defaultViewport?: GameViewport; allowedOrigin?: string },
  platform: NodeJS.Platform = process.platform,
): Promise<Browser> {
  const baseArgs: string[] = platform === 'linux'
    ? [...GAME_BROWSER_BASE_ARGS, '--disable-dev-shm-usage']
    : [...GAME_BROWSER_BASE_ARGS];
  if (options.allowedOrigin) {
    const allowed = new URL(options.allowedOrigin);
    // Route every non-game host/port (including other loopback ports and preconnect) into the rejecting local server.
    baseArgs.push(
      `--proxy-server=http://${allowed.host}`,
      `--proxy-bypass-list=<-loopback>;${allowed.host}`,
    );
  }
  const launchOpts = {
    executablePath: options.executablePath,
    headless: true,
    pipe: true,
    userDataDir: options.userDataDir,
    ...(options.tmpDir ? { env: { ...runtimeEnv.source, TMPDIR: options.tmpDir } } : {}),
    timeout: options.timeout ?? 20000,
    defaultViewport: options.defaultViewport ? { ...options.defaultViewport } : { ...LANDSCAPE_GAME_VIEWPORT },
    args: baseArgs,
  };
  try {
    const browser = await puppeteer.launch(launchOpts);
    if (platform === 'linux') await requireLinuxChromiumSandbox(browser);
    return browser;
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const hint = platform === 'linux'
      ? ' Chromium requires a working Linux sandbox. Run as a non-root user on a runtime that allows unprivileged user namespaces. For Docker Compose, check that deploy/chromium-seccomp.json is applied.'
      : '';
    throw new GameError(`Headless game browser failed to launch: ${rawMessage}${hint}`, 500, 'GAME_BROWSER_LAUNCH_FAILED', false);
  }
}

export async function launchTrailerCover(runtimeRoot: string, options: Omit<Parameters<typeof launchGameBrowser>[1], 'executablePath'>) {
  return launchGameBrowser(await browserAutomation(runtimeRoot), { ...options, executablePath: await browserExecutable() });
}
