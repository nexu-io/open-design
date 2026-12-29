import { buildMiniGameAdsConfig, MINIGAME_ADS_CONFIG_FILE } from '../../shared/game-sdk/minigame-bridge.ts';
import { readGameAdsManifest, type GameAdPlacement } from '../../shared/game-sdk/schema.ts';
import {
  appId,
  hasWechatAdUnitInput,
  newVersionUploaded,
  parseWechatAdUnits,
  previewUrl,
  PublishError,
  updateManualSteps,
  validateWechatAction,
  wechatPublishStatus,
  type WechatAdUnitInput,
  type WechatAdsConfigSummary,
} from '../../shared/wechat-publish.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { normalizeClientApp } from '../../tracking/v2/contract.ts';
import type { V2Caller } from '../../tracking/v2/enums.ts';
import { canManageWorkspaceResourceShare } from '../auth/resource-visibility.ts';
import { hasMinRole, hasScope, resolveAuthClientAppRaw, type AuthContext } from '../contracts/auth.ts';
import type { GameBundleFiles, GameFileLocation } from './game-bundle-files.ts';
import type { GameProjectReadPort, GameProjectRecord } from './game-ports.ts';
import {
  classifyWechatFailure,
  DefaultWechatCiRunner,
  inspectWechatProject,
  type WechatCiRunner,
  type WechatMaterializeBridgeOptions,
} from './wechat-ci-runner.ts';
import { validateWechatKey, type WechatCredentialCipher } from './wechat-credentials.ts';
import type { WechatPublishStore, WechatStateAccess } from './wechat-publish-store.ts';

type Options = {
  store: Pick<WechatPublishStore, 'list' | 'save' | 'remove' | 'access' | 'locked' | 'credential'>;
  files: GameBundleFiles; projects: GameProjectReadPort; cipher: WechatCredentialCipher;
  runner?: WechatCiRunner; egressIp?: string;
  cloudTracking?: CloudTrackingHandle;
};
const now = () => new Date().toISOString();
function authorize(actor: AuthContext, write: boolean) {
  if (!actor) throw new PublishError(401, 'UNAUTHORIZED', 'Sign in to publish this game.');
  if (!hasScope(actor, write ? 'projects:write' : 'projects:read') ||
      write && (!hasMinRole(actor, 'editor') || actor.effectiveWriteAccess && actor.effectiveWriteAccess !== 'writable')) {
    throw new PublishError(403, 'FORBIDDEN', 'Your workspace permissions do not allow this operation.');
  }
}

export class WechatCloudPublishService {
  private readonly active = new Set<string>();
  private readonly options: Options;
  private readonly runner: WechatCiRunner;
  constructor(options: Options) {
    this.options = options;
    this.runner = options.runner ?? new DefaultWechatCiRunner();
  }

  async credentials(actor: AuthContext) {
    authorize(actor, false);
    return { saved: await this.options.store.list(actor) };
  }

  async credentialInfo(actor: AuthContext, id: string) {
    authorize(actor, false);
    const appid = appId(id);
    const row = await this.options.store.credential(actor, appid);
    return { appid, hasKey: Boolean(row), savedAt: row?.updatedAt.toISOString() ?? null };
  }

  async saveKey(actor: AuthContext, input: Record<string, unknown>) {
    authorize(actor, true);
    const appid = appId(input.appid);
    validateWechatKey(input.privateKey);
    return this.options.store.save(actor, appid, this.options.cipher.seal(actor, appid, input.privateKey));
  }

  async removeKey(actor: AuthContext, id: string) {
    authorize(actor, true);
    return this.options.store.remove(actor, appId(id));
  }

  private async project(actor: AuthContext, id: string, write = false) {
    authorize(actor, write);
    const game = await this.options.projects.getProject(actor, id);
    if (!game) throw new PublishError(404, 'NOT_FOUND', 'Game not found.');
    if (!canManageWorkspaceResourceShare(actor, game)) throw new PublishError(403, 'FORBIDDEN', 'You do not own this game.');
    return game;
  }

  async previewImage(actor: AuthContext, id: string) {
    await this.project(actor, id);
    const { preview } = await this.options.store.access(actor, id).read();
    if (!preview) throw new PublishError(404, 'NOT_FOUND', 'WeChat preview image not found.');
    return Buffer.from(preview.png, 'base64');
  }

  /** Older clients probe a saved AppID before selecting a game. This check creates no game state. */
  async probeIp(actor: AuthContext, id: unknown) {
    authorize(actor, true);
    const appid = appId(id);
    const saved = await this.options.store.credential(actor, appid);
    if (!saved) throw new PublishError(400, 'KEY_MISSING', 'Save a private key first.');
    try {
      await this.runner.run({ kind: 'ip_check', appid, openKey: () => this.options.cipher.open(actor, appid, saved),
        materialize: async () => {} });
      return { appid, allowed: true, ip: this.options.egressIp, checkedAt: now() };
    } catch (error) {
      if (error instanceof PublishError) throw error;
      const failure = classifyWechatFailure(error, this.options.egressIp);
      if (failure.code === 'IP_BLOCKED') return { appid, allowed: false, ip: failure.ip, checkedAt: now() };
      throw new PublishError(502, failure.code, failure.message);
    }
  }

  async legacyPublish(actor: AuthContext, kind: 'upload' | 'preview', body: Record<string, unknown>) {
    const appid = appId(body.appid);
    if (kind === 'upload' && (body.version === undefined || body.desc === undefined)) {
      throw new PublishError(400, 'INVALID_REQUEST', 'A version and description are required.');
    }
    const result = await this.execute(actor, {
      action: kind,
      id: body.gameId,
      version: body.version,
      desc: body.desc,
      ...(body.rewardedUnitId !== undefined ? { rewardedUnitId: body.rewardedUnitId } : {}),
      ...(body.interstitialUnitId !== undefined ? { interstitialUnitId: body.interstitialUnitId } : {}),
      ...(body.bannerUnitId !== undefined ? { bannerUnitId: body.bannerUnitId } : {}),
      ...(body.adUnits !== undefined ? { adUnits: body.adUnits } : {}),
    }, appid);
    if ('qrcode' in result || 'uploadedAt' in result) return result;
    throw new PublishError(502, 'WECHAT_CI_ERROR', 'WeChat did not confirm the operation.');
  }

  private async readWechatAdsState(
    game: GameFileLocation & { ads?: GameProjectRecord['ads'] },
    revision: string | undefined,
  ) {
    let placements: GameAdPlacement[] = [];
    if (game.ads !== undefined) {
      placements = [...game.ads.placements];
    } else {
      try {
        const rawCard = await this.options.files.readPrivateMetadataFile(game, 'game.json', revision, 256 * 1024);
        const card = JSON.parse(rawCard.toString('utf8'));
        const manifest = readGameAdsManifest(card);
        if (manifest) placements = manifest.placements;
      } catch { /* game.json or ads manifest is optional */ }
    }

    const units: Record<string, string> = {};
    let defaultRewardedUnitId: string | undefined;
    let defaultInterstitialUnitId: string | undefined;
    let defaultBannerUnitId: string | undefined;

    try {
      const rawCfg = await this.options.files.readPrivateMetadataFile(game, MINIGAME_ADS_CONFIG_FILE, revision, 64 * 1024);
      const cfg = JSON.parse(rawCfg.toString('utf8'));
      if (cfg && typeof cfg === 'object') {
        if (cfg.units && typeof cfg.units === 'object') {
          for (const [k, v] of Object.entries(cfg.units)) {
            if (typeof v === 'string' && v.trim()) units[k] = v.trim();
          }
        }
        if (cfg.placements && typeof cfg.placements === 'object') {
          for (const [k, entry] of Object.entries(cfg.placements)) {
            if (entry && typeof entry === 'object' && typeof (entry as { adUnitId?: unknown }).adUnitId === 'string' && (entry as { adUnitId: string }).adUnitId.trim()) {
              units[k] = (entry as { adUnitId: string }).adUnitId.trim();
            }
          }
        }
        if (cfg.defaults && typeof cfg.defaults === 'object') {
          if (typeof cfg.defaults.rewarded === 'string' && cfg.defaults.rewarded.trim()) defaultRewardedUnitId = cfg.defaults.rewarded.trim();
          if (typeof cfg.defaults.interstitial === 'string' && cfg.defaults.interstitial.trim()) defaultInterstitialUnitId = cfg.defaults.interstitial.trim();
          if (typeof cfg.defaults.banner === 'string' && cfg.defaults.banner.trim()) defaultBannerUnitId = cfg.defaults.banner.trim();
        }
      }
    } catch { /* optional publish/ads-config.json */ }

    return { placements, units, defaultRewardedUnitId, defaultInterstitialUnitId, defaultBannerUnitId };
  }

  private summarizeAdsState(adsState: Awaited<ReturnType<WechatCloudPublishService['readWechatAdsState']>>): WechatAdsConfigSummary {
    return {
      rewardedUnitId: adsState.defaultRewardedUnitId ?? '',
      interstitialUnitId: adsState.defaultInterstitialUnitId ?? '',
      bannerUnitId: adsState.defaultBannerUnitId ?? '',
      declaredPlacements: adsState.placements.map(p => ({
        id: p.id,
        kind: p.kind,
        ...(p.label ? { label: p.label } : {}),
      })),
    };
  }

  private async resolveBridgeOptions(
    game: GameFileLocation & { ads?: GameProjectRecord['ads'] },
    revision: string | undefined,
    adInput: WechatAdUnitInput,
  ): Promise<WechatMaterializeBridgeOptions> {
    const state = await this.readWechatAdsState(game, revision);
    const { placements, units } = state;
    let { defaultRewardedUnitId, defaultInterstitialUnitId, defaultBannerUnitId } = state;

    const clearInheritedForKind = (kind: 'rewarded' | 'interstitial' | 'banner', prevDefault: string | undefined) => {
      if (!prevDefault) return;
      for (const p of placements) {
        if (p.kind === kind && units[p.id] === prevDefault) delete units[p.id];
      }
    };
    if (adInput.rewardedUnitId !== undefined) {
      clearInheritedForKind('rewarded', defaultRewardedUnitId);
      defaultRewardedUnitId = adInput.rewardedUnitId || undefined;
    }
    if (adInput.interstitialUnitId !== undefined) {
      clearInheritedForKind('interstitial', defaultInterstitialUnitId);
      defaultInterstitialUnitId = adInput.interstitialUnitId || undefined;
    }
    if (adInput.bannerUnitId !== undefined) {
      clearInheritedForKind('banner', defaultBannerUnitId);
      defaultBannerUnitId = adInput.bannerUnitId || undefined;
    }
    if (adInput.adUnits) {
      for (const [k, v] of Object.entries(adInput.adUnits)) {
        if (typeof v === 'string' && v.trim()) units[k] = v.trim();
        else delete units[k];
      }
    }

    if (hasWechatAdUnitInput(adInput)) {
      const persisted = buildMiniGameAdsConfig({
        platform: 'wechat',
        gameId: game.id,
        placements,
        units,
        defaultRewardedUnitId,
        defaultInterstitialUnitId,
        defaultBannerUnitId,
      });
      await this.options.files.writePublishFile(
        game,
        MINIGAME_ADS_CONFIG_FILE,
        `${JSON.stringify(persisted, null, 2)}\n`,
        revision,
      );
    }

    return {
      gameId: game.id,
      placements,
      units,
      defaultRewardedUnitId,
      defaultInterstitialUnitId,
      defaultBannerUnitId,
    };
  }

  async action(actor: AuthContext, input: unknown) {
    return this.execute(actor, input);
  }

  private async execute(actor: AuthContext, input: unknown, legacyAppid?: string) {
    validateWechatAction(input);
    const adInput = parseWechatAdUnits(input);
    const { id, action } = input;
    const game = await this.project(actor, id, action !== 'status');
    const run = async (access: WechatStateAccess) => {
      const state = await access.read();
      if (legacyAppid) updateManualSteps(state, { id, action: 'set_appid', appid: legacyAppid }, now());
      const project = await inspectWechatProject(this.options.files, game);
      let credential = state.appid ? await access.credential(state.appid) : undefined;
      let adsConfig = this.summarizeAdsState(await this.readWechatAdsState(game, project.revision));
      const status = () => wechatPublishStatus(id, state, project.status, game, Boolean(credential),
        Boolean(credential && state.keyRejected && credential.updatedAt.getTime() <= Date.parse(state.keyRejected.at)),
        adsConfig);
      if (action === 'status') return status();
      if (action === 'set_appid' || action === 'confirm' || action === 'confirm_upload') {
        const result = updateManualSteps(state, input, now());
        credential = state.appid ? await access.credential(state.appid) : undefined;
        await access.write(state, credential);
        return { ...status(), ...(result && { result }) };
      }
      const appid = state.appid;
      if (!appid) throw new PublishError(400, 'APPID_REQUIRED', 'Set the game AppID first.');
      if (!credential) throw new PublishError(400, 'KEY_MISSING', 'Save a private key first.');
      const saved = credential;
      const version = input.version ?? status().nextVersion;
      const desc = input.desc ?? 'OpenDesign upload';
      if (/-----BEGIN/.test(desc)) throw new PublishError(400, 'INVALID_DESC', 'Use a plain-text upload description.');
      const bridgeOptions = action === 'preview' || action === 'upload'
        ? await this.resolveBridgeOptions(game, project.revision, adInput)
        : undefined;
      if (bridgeOptions) {
        adsConfig = {
          rewardedUnitId: bridgeOptions.defaultRewardedUnitId ?? '',
          interstitialUnitId: bridgeOptions.defaultInterstitialUnitId ?? '',
          bannerUnitId: bridgeOptions.defaultBannerUnitId ?? '',
          declaredPlacements: (bridgeOptions.placements ?? []).map(p => ({
            id: p.id,
            kind: p.kind,
            ...(p.label ? { label: p.label } : {}),
          })),
        };
      }
      if (action === 'upload') {
        if (state.upload?.state === 'unknown' && !(input.confirmMissing && state.upload.version === version)) {
          throw new PublishError(409, 'UPLOAD_UNCONFIRMED', 'Check Development versions and confirm the previous upload before retrying.');
        }
        state.upload = { state: 'unknown', version, desc, at: now() };
        await access.write(state, credential);
      }
      let result: Record<string, unknown>;
      try {
        const { png } = await this.runner.run({
          kind: action,
          appid,
          version,
          desc,
          materialize: dir => project.materialize(dir, bridgeOptions),
          openKey: () => this.options.cipher.open(actor, appid, saved),
        });
        if (action === 'ip_check') {
          state.ipCheck = { allowed: true, ip: this.options.egressIp, checkedAt: now() };
          result = { allowed: true, ip: state.ipCheck.ip };
        } else if (action === 'preview') {
          if (!png?.length) throw new Error('Missing preview image');
          state.preview = { createdAt: now(), png: png.toString('base64') };
          result = { createdAt: state.preview.createdAt, qrcodeUrl: previewUrl(id) };
        } else {
          state.upload = { state: 'done', version, desc, at: now() };
          newVersionUploaded(state, version);
          result = { outcome: 'done', version };
          const caller: V2Caller =
            actor.authMethod === 'pilot_turn'
              ? 'own_agent'
              : actor.entry === 'mcp' || actor.authMethod === 'oauth_bearer'
                ? 'external_client'
                : 'user';
          const clientApp =
            caller === 'external_client'
              ? normalizeClientApp(resolveAuthClientAppRaw(actor)).clientApp
              : undefined;
          this.options.cloudTracking?.trackShareCreated(
            {
              accountId: actor.appUserId ?? actor.userId,
              workspaceId: actor.externalWorkspaceId ?? null,
              workspaceType: actor.workspaceType ?? 'personal',
              email: actor.email ?? null,
              studio: 'game',
              workType: 'game',
              surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
              traceId: `wechat:${id}:${version}`,
            },
            {
              share_id: `wechat:${id}:${version}`,
              work_id: id,
              share_target: 'wechat_minigame',
              is_regenerated: false,
              caller,
              ...(clientApp ? { client_app: clientApp } : {}),
            },
          );
        }
        delete state.keyRejected;
      } catch (error) {
        const failure = classifyWechatFailure(error, this.options.egressIp);
        const expected = error instanceof PublishError ? error : new PublishError(502, failure.code, failure.message);
        if (failure.code === 'IP_BLOCKED') state.ipCheck = { allowed: false, ip: failure.ip, checkedAt: now() };
        if (failure.code === 'KEY_REJECTED') state.keyRejected = { at: now() };
        if (action === 'upload') {
          const outcome = failure.code === 'CI_DISCONNECTED' ? 'unknown' : 'failed';
          state.upload = { state: outcome, version, desc, at: now(), error: expected.message };
          result = outcome === 'unknown' ? { outcome, version, checkWhere: 'Mini Program console → Management → Version management → Development versions' }
            : { outcome, message: expected.message };
          if (expected.status === 503) { await access.write(state, saved); throw expected; }
        } else if (action === 'ip_check' && failure.code === 'IP_BLOCKED') {
          result = { allowed: false, ip: failure.ip };
        } else {
          await access.write(state, saved);
          throw expected;
        }
      }
      await access.write(state, saved);
      if (legacyAppid) {
        if (action === 'preview' && state.preview) {
          return { appid, qrcode: 'data:image/png;base64,' + state.preview.png, createdAt: state.preview.createdAt };
        }
        if (state.upload?.state === 'done') return { appid, version, uploadedAt: state.upload.at };
        throw new PublishError(502, 'WECHAT_CI_ERROR', state.upload?.error ?? 'WeChat did not confirm the upload.');
      }
      return { ...status(), result };
    };
    if (action === 'status') return run(this.options.store.access(actor, id));
    const lock = actor.workspaceId + ':' + id;
    if (this.active.has(lock)) throw new PublishError(409, 'BUSY', 'A WeChat operation is already running for this game.');
    this.active.add(lock);
    try { return await this.options.store.locked(actor, id, run); }
    finally { this.active.delete(lock); }
  }
}
