import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import type { AccountSummary } from '../../../../shared/provider-directory';
import { Select } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { gamePublishDevTool } from './devTools';
import { downloadPackage, formatBytes, type GamePackageCheck } from './gamePackage';
import { reportGamePublishClick } from './gamePublishTracking';
import { copyGamePublishLink, gamePublishActions, stepBlocked, useGamePublishSession, type GamePublishSession } from './gamePublishStore';
import { PLAYABLE_NETWORKS, playableNetwork } from './playableNetworks';
import { sessionPublishPlatform, type GamePublishPlatform, type GamePublishStep } from './platforms';
import { useOpenDesignPublishSignIn } from './useOpenDesignPublishSignIn';
import { CompactLink } from './WechatProgress';
import './gamePublish.css';
import { RiAlertFill, RiBox3Line, RiCheckLine, RiCheckboxCircleFill, RiDownload2Line, RiErrorWarningLine, RiExternalLinkLine, RiFileCopyLine, RiInformationLine, RiLoader4Line, RiLoginBoxLine, RiRefreshLine, RiSparklingLine } from 'open-design-ui/icons';

type Notify = (message: string, tone?: 'info' | 'error') => void;

/**
 * Self-contained publish workflow for all 7 non-WeChat platforms, rendered inside the right-hand
 * publish panel. Shows a single top numbered stepper (with clickable completed nodes to revisit
 * earlier steps) above one active step card; packaging checks stay hidden on clean builds and
 * blocking issues trigger silent background adaptation automatically.
 */
export function PlatformStepFlow({ session, accountState, onNotify }: {
  session: GamePublishSession;
  accountState?: AccountSummary['state'];
  onNotify?: Notify;
}) {
  const { t } = useI18n();
  const platform = sessionPublishPlatform(session);
  if (!platform || platform.id === 'wechat') return null;

  const total = platform.steps.length;
  const isResult = session.view === 'result' || session.stepIndex >= total;
  const waitingForTool = session.toolCheck?.state === 'missing';
  const tool = waitingForTool ? gamePublishDevTool(session.toolCheck?.toolId) : undefined;
  const currentStep = !isResult ? platform.steps[session.stepIndex] : undefined;
  // TapTap is published by the Agent, but only after the user confirms it here; reading the steps sends nothing.
  const agentOffer = platform.id === 'taptap' && !isResult ? session.agentOffer : undefined;

  const progressCaption = isResult
    ? t('All {total} steps done', { total })
    : tool
      ? t('Needed · {tool}', { tool: t(tool.name) })
      : currentStep
        ? t('Step {current} of {total} · {name}', { current: session.stepIndex + 1, total, name: t(currentStep.title) })
        : '';

  return (
    <div className="om-gp-flow">
      <ol className="om-gp-stepper" role="status" aria-label={progressCaption}>
        {platform.steps.map((step, index) => {
          const isCurrent = !isResult && !waitingForTool && index === session.stepIndex;
          const isDone = isResult || index < session.maxStepIndex;
          const isUnlocked = isResult || index <= session.maxStepIndex;
          const state = isCurrent ? 'current' : isDone ? 'done' : isUnlocked ? 'unlocked' : 'todo';
          const leftDone = index > 0 && (isResult || index <= session.maxStepIndex);
          const rightDone = index < total - 1 && (isResult || index < session.maxStepIndex);
          const canNavigate = !waitingForTool && !isCurrent && isUnlocked;
          return (
            <li
              key={step.short}
              className="om-gp-stepper-item"
              data-state={state}
              aria-current={isCurrent ? 'step' : undefined}
            >
              {index > 0 && (
                <span
                  className="om-gp-stepper-line"
                  data-side="left"
                  data-done={leftDone || undefined}
                  aria-hidden="true"
                />
              )}
              {index < total - 1 && (
                <span
                  className="om-gp-stepper-line"
                  data-side="right"
                  data-done={rightDone || undefined}
                  aria-hidden="true"
                />
              )}
              {canNavigate ? (
                <Button
                  variant="plain"
                  type="button"
                  className="om-gp-stepper-btn"
                  title={t(step.title)}
                  onClick={() => gamePublishActions.editStep(session.artifactId, index)}
                >
                  <span className="om-gp-stepper-node" aria-hidden="true">
                    {isDone ? <RiCheckLine size={13} /> : index + 1}
                  </span>
                  <span className="om-gp-stepper-label">{t(step.short)}</span>
                </Button>
              ) : (
                <div className="om-gp-stepper-static">
                  <span className="om-gp-stepper-node" aria-hidden="true">
                    {isDone && !isCurrent ? <RiCheckLine size={13} /> : index + 1}
                  </span>
                  <span className="om-gp-stepper-label">{t(step.short)}</span>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {platform.id !== 'telegram' && (
        <OpenDesignLinkStrip session={session} accountState={accountState} onNotify={onNotify} />
      )}

      {tool ? (
        <DevToolCard session={session} tool={tool} />
      ) : agentOffer === 'pending' ? (
        <AgentOfferCard session={session} />
      ) : isResult ? (
        <div className="om-gp-result-card">
          <RiCheckboxCircleFill size={22} className="om-gp-result-icon" />
          <strong>{t(platform.resultTitle)}</strong>
          <span className="om-gp-muted">{t(platform.resultDetail)}</span>
          <GamePublishResultAction action={platform.resultAction} href={platform.resultHref} />
          <PostPublishSignInHook artifactId={session.artifactId} onNotify={onNotify} />
        </div>
      ) : currentStep ? (
        <div className="om-gp-step-card">
          <ActiveStepCard
            session={session}
            platform={platform}
            step={currentStep}
            stepIndex={session.stepIndex}
            accountState={accountState}
            onNotify={onNotify}
          />
        </div>
      ) : null}

      {agentOffer === 'declined' && (
        <Button variant="plain" type="button" className="om-gp-help-btn" onClick={() => gamePublishActions.offerAgentHandoff(session.artifactId)}>
          <RiSparklingLine size={13} />
          <span>{t('Let the Agent publish it for me')}</span>
        </Button>
      )}
    </div>
  );
}

/** Companion OpenDesign play link status bar rendered at the top of the panel body. */
export function OpenDesignLinkStrip({ session, accountState, onNotify }: {
  session: GamePublishSession;
  accountState?: AccountSummary['state'];
  onNotify?: Notify;
}) {
  const { t } = useI18n();
  const shouldShow = Boolean(session.linkToo || session.linkUrl || session.linkPublishing || session.linkError);
  const { account, authorizing, signingIn, startSignIn } = useOpenDesignPublishSignIn(
    session.artifactId,
    onNotify,
    'game_publish_failed_signin',
    Boolean(session.linkError?.authRequired && !session.linkUrl),
  );
  const resolvedAccountState = account?.state ?? accountState;
  if (!shouldShow) return null;

  if (session.linkUrl) {
    return (
      <div className="om-gp-strip" data-state="done">
        <RiCheckboxCircleFill size={14} className="om-gp-strip-icon" />
        <span className="om-gp-strip-label">OpenDesign · {t('Play link')}</span>
        <CompactLink url={session.linkUrl} accountState={resolvedAccountState} onNotify={onNotify} />
      </div>
    );
  }

  if (session.linkPublishing) {
    return (
      <div className="om-gp-strip" data-state="running">
        <RiLoader4Line size={14} className="om-gp-strip-icon om-gp-spin" />
        <span className="om-gp-strip-label">{t('Publishing on OpenDesign…')}</span>
      </div>
    );
  }

  if (session.linkError) {
    const authRequired = session.linkError.authRequired;
    return (
      <div className="om-gp-strip om-gp-strip-stack" data-state="error">
        <div className="om-gp-strip-head">
          <RiAlertFill size={14} className="om-gp-strip-icon" />
          <span className="om-gp-strip-label">
            {authRequired
              ? t('Sign in to OpenDesign to publish your play link.')
              : t('Publishing failed: {message}', { message: session.linkError.message })}
          </span>
        </div>
        <div className="om-gp-strip-actions">
          {authRequired ? (
            <Button
              variant="plain"
              type="button"
              className="om-gp-secondary om-gp-btn-sm"
              disabled={signingIn || authorizing}
              onClick={() => void startSignIn()}
            >
              {authorizing ? <RiLoader4Line size={13} className={authorizing ? 'om-gp-spin' : undefined} /> : <RiLoginBoxLine size={13} className={authorizing ? 'om-gp-spin' : undefined} />}
              <span>{authorizing ? t('Waiting for sign-in…') : t('Sign in with OpenDesign')}</span>
            </Button>
          ) : (
            <Button
              variant="plain"
              type="button"
              className="om-gp-secondary om-gp-btn-sm"
              onClick={() => void gamePublishActions.publishLink(session.artifactId, 'publish', { accountState: resolvedAccountState })}
            >
              {t('Try again')}
            </Button>
          )}
          <Button
            variant="plain"
            type="button"
            className="om-gp-text-btn"
            onClick={() => gamePublishActions.dismissLinkError(session.artifactId)}
          >
            {t('Skip')}
          </Button>
        </div>
      </div>
    );
  }

  return null;
}

/** Prerequisite developer tool card (e.g. QQ Mini Program DevTools) rendered directly inside the panel. */
function DevToolCard({ session, tool }: {
  session: GamePublishSession;
  tool: NonNullable<ReturnType<typeof gamePublishDevTool>>;
}) {
  const { t } = useI18n();
  return (
    <div className="om-gp-step-card">
      <div className="om-gp-step-head">
        <RiErrorWarningLine size={16} className="om-gp-warn-icon" />
        <strong>{t('Needed · {tool}', { tool: t(tool.name) })}</strong>
      </div>
      <p className="om-gp-step-desc">{t(tool.why)}</p>
      <div className="om-gp-card-stack-actions">
        <div className="om-gp-step-actions-row">
          <a className="om-gp-primary om-gp-btn-full" href={tool.downloadHref} target="_blank" rel="noopener noreferrer">
            <RiDownload2Line size={14} />
            <span>{t('Download {tool}', { tool: t(tool.name) })}</span>
            <RiExternalLinkLine size={12} />
          </a>
          <Button variant="plain" type="button" className="om-gp-secondary om-gp-btn-full" onClick={() => gamePublishActions.confirmDevTool(session.artifactId)}>
            {t('I installed it, continue')}
          </Button>
        </div>
        <Button variant="plain" type="button" className="om-gp-text-button om-gp-btn-full" onClick={() => gamePublishActions.skipDevTool(session.artifactId)}>
          {t('Later')}
        </Button>
      </div>
    </div>
  );
}

/**
 * TapTap confirmation card: choosing the TapTap tile only opens this card. It says what the Agent will send and do;
 * the conversation is touched only when the user confirms, and "Just show me the steps" sends nothing.
 */
function AgentOfferCard({ session }: { session: GamePublishSession }) {
  const { t } = useI18n();
  return (
    <div className="om-gp-step-card" data-testid="game-publish-agent-offer">
      <div className="om-gp-step-head">
        <RiSparklingLine size={16} />
        <strong>{t('Let the Agent publish this to TapTap?')}</strong>
      </div>
      <p className="om-gp-step-desc">
        {t('It sends “{prompt}” in this game’s conversation and starts working right away. The Agent will:', {
          prompt: t('Publish “{title}” to TapTap', { title: session.gameTitle }),
        })}
      </p>
      <ol className="om-gp-step-todo">
        <li>{t('Install TapTap’s official CLI if it is missing and send you the sign-in link')}</li>
        <li>{t('Build the H5 package and upload it')}</li>
        <li>{t('Take 3 gameplay screenshots and fill in the store page')}</li>
      </ol>
      <p className="om-gp-step-desc">{t('Developer verification, signing in and submitting for review stay with you.')}</p>
      <div className="om-gp-card-stack-actions">
        <Button variant="plain" type="button" className="om-gp-primary om-gp-btn-full" onClick={() => gamePublishActions.confirmAgentHandoff(session.artifactId)}>
          <RiSparklingLine size={14} />
          <span>{t('Start with the Agent')}</span>
        </Button>
        <Button variant="plain" type="button" className="om-gp-text-button om-gp-btn-full" onClick={() => gamePublishActions.declineAgentHandoff(session.artifactId)}>
          {t('Just show me the steps')}
        </Button>
      </div>
    </div>
  );
}

/** Active step card containing the form, package download, link sign-in, or console checklist. */
function ActiveStepCard({ session, platform, step, stepIndex, accountState, onNotify }: {
  session: GamePublishSession;
  platform: GamePublishPlatform;
  step: GamePublishStep;
  stepIndex: number;
  accountState?: AccountSummary['state'];
  onNotify?: Notify;
}) {
  const { t } = useI18n();
  const isPackageStep = step.kind === 'package';
  const isLinkStep = step.kind === 'link';
  const isFormStep = Boolean(step.pick || step.fields);
  const showHelpTrigger = !isPackageStep && !isLinkStep && !isFormStep
    && (platform.id === 'douyin-minigame' || platform.id === 'qq' || platform.id === 'crazygames');

  const reusableLink = !isLinkStep && platform.id === 'telegram' && session.linkUrl
    ? session.linkUrl
    : undefined;
  const primaryLink = !isPackageStep && !isLinkStep && !isFormStep ? step.links?.[0] : undefined;
  const secondaryLinks = !isPackageStep
    ? (primaryLink ? (step.links?.slice(1) ?? []) : (step.links ?? []))
    : [];

  const networkOptions = step.pick
    ? [
      ...(!session.picked ? [{ value: '', label: t('Choose one ad network'), disabled: true }] : []),
      ...PLAYABLE_NETWORKS.map(network => ({
        value: network.name,
        label: network.name,
        description: `${t(network.format)} · ≤ ${network.limitMb} MB`,
      })),
    ]
    : [];

  return (
    <>
      <div className="om-gp-step-head">
        <strong>{t(step.title)}</strong>
      </div>

      {isFormStep && step.why && <p className="om-gp-step-desc">{t(step.why)}</p>}

      {step.pick && (
        <div className="om-gp-field">
          <span className="om-gp-field-label">{t('Ad network')}</span>
          <Select
            label={t('Ad network')}
            value={session.picked ?? ''}
            options={networkOptions}
            className="om-gp-select-trigger"
            onCommit={value => {
              if (value) gamePublishActions.pick(session.artifactId, value);
            }}
          />
        </div>
      )}

      {step.fields?.map(field => (
        <label key={field.label} className="om-gp-field">
          <span className="om-gp-field-label">{t(field.label)}</span>
          <Input
            size="default"
            className="h-auto w-full overflow-visible rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
            inputClassName="om-gp-input px-0"
            inputMode={field.inputMode ?? 'url'}
            value={session.inputs[field.label] ?? ''}
            placeholder={field.placeholder ? t(field.placeholder) : undefined}
            onChange={event => gamePublishActions.setInput(session.artifactId, field.label, event.target.value)}
          />
        </label>
      ))}

      {isPackageStep && (
        <PackageStepBody session={session} platform={platform} stepRef={{ platformId: platform.id, stepIndex }} />
      )}

      {isLinkStep && <LinkStepBody session={session} accountState={accountState} onNotify={onNotify} />}

      {!isPackageStep && !isLinkStep && !isFormStep && step.todo.length > 0 && (
        <ol className="om-gp-step-todo">
          {step.todo.map(item => <li key={item}>{t(item)}</li>)}
        </ol>
      )}

      {secondaryLinks.length > 0 && (
        <div className="om-gp-links">
          {secondaryLinks.map(link => (
            <a key={link.label} className="om-gp-doc-link" href={link.href} target="_blank" rel="noopener noreferrer" onClick={() => reportGamePublishClick('open_platform_link', platform.id)}>
              <span>{t(link.label)}</span>
              <RiExternalLinkLine size={12} />
            </a>
          ))}
        </div>
      )}

      {session.stepProblem && (
        <p className="om-gp-need" role="alert">{t(session.stepProblem)}</p>
      )}

      {!isPackageStep && (
        <div className="om-gp-step-actions">
          {primaryLink ? (
            <div className="om-gp-step-actions-row">
              <a
                className="om-gp-primary om-gp-btn-full"
                href={primaryLink.href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => reportGamePublishClick('open_platform_link', platform.id)}
              >
                <span>{t(primaryLink.label)}</span>
                <RiExternalLinkLine size={14} />
              </a>
              <Button
                variant="plain"
                type="button"
                className="om-gp-secondary om-gp-btn-full"
                disabled={stepBlocked(session, step)}
                onClick={() => gamePublishActions.completeStep(session.artifactId, { platformId: platform.id, stepIndex })}
              >
                {t(step.cta)}
              </Button>
            </div>
          ) : (
            <Button
              variant="plain"
              type="button"
              className="om-gp-primary om-gp-btn-full"
              disabled={stepBlocked(session, step)}
              onClick={() => gamePublishActions.completeStep(session.artifactId, { platformId: platform.id, stepIndex })}
            >
              {t(step.cta)}
            </Button>
          )}
          {reusableLink && (
            <Button
              variant="plain"
              type="button"
              className="om-gp-help-btn"
              onClick={() => void copyGamePublishLink(reusableLink, onNotify, t, accountState)}
            >
              <RiFileCopyLine size={13} />
              <span>{t('Copy link')}</span>
            </Button>
          )}
          {showHelpTrigger && (
            <Button
              variant="plain"
              type="button"
              className="om-gp-help-btn"
              onClick={() => gamePublishActions.askAgentForHelp(session.artifactId)}
            >
              <RiSparklingLine size={13} />
              <span>{t('Need help? Ask Agent')}</span>
            </Button>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Package step UI: hides all technical checks when the build is clean; runs silent background
 * adaptation automatically on blocking issues; only surfaces plain error guidance + Try again
 * when an issue cannot be automatically resolved.
 */
function PackageStepBody({ session, platform, stepRef }: {
  session: GamePublishSession;
  platform: GamePublishPlatform;
  stepRef: { platformId: NonNullable<GamePublishSession['platformId']>; stepIndex: number };
}) {
  const { t } = useI18n();
  const pkg = session.package;
  const network = pkg?.target === 'playable' ? playableNetwork(session.picked) : undefined;

  if (!pkg || pkg.state === 'building') {
    return (
      <div className="om-gp-pkg-building" role="status">
        <RiLoader4Line size={16} className="om-gp-spin" />
        <span>{t('Building the package')}</span>
      </div>
    );
  }

  if (pkg.state === 'adapting') {
    const targetName = pkg.target === 'playable' && session.picked
      ? `${t(platform.name)} · ${session.picked}`
      : t(platform.name);
    return (
      <div className="om-gp-pkg-adapting" role="status">
        <div className="om-gp-pkg-adapting-head">
          <RiLoader4Line size={16} className="om-gp-spin" />
          <strong>{t('Adapting for {name}…', { name: targetName })}</strong>
        </div>
        <p className="om-gp-step-desc">
          {t('Optimizing game files automatically for this platform. This may take a moment.')}
        </p>
      </div>
    );
  }

  if (pkg.state === 'failed' || !pkg.result) {
    return (
      <div className="om-gp-pkg-body">
        <div className="om-gp-error-card" role="alert">
          <div className="om-gp-error-card-head">
            <RiAlertFill size={15} />
            <strong>{t('Could not build the package')}</strong>
          </div>
          {pkg.error && <p className="om-gp-error-card-detail">{pkg.error}</p>}
          <p className="om-gp-error-card-fix">
            {t('Check that index.html and local assets exist, then try again.')}
          </p>
        </div>
        <Button
          variant="plain"
          type="button"
          className="om-gp-secondary om-gp-btn-full"
          onClick={() => void gamePublishActions.buildPackage(session.artifactId)}
        >
          <RiRefreshLine size={14} />
          <span>{t('Try again')}</span>
        </Button>
      </div>
    );
  }

  const { result } = pkg;
  const download = async () => {
    const current = await gamePublishActions.packageForDownload(session.artifactId);
    if (!current || current.checks.some(check => check.tone === 'fail')) return;
    downloadPackage(current);
    reportGamePublishClick('download_package', session.platformId);
    gamePublishActions.completeStep(session.artifactId, stepRef);
  };
  const failedChecks = result.checks.filter((check): check is GamePackageCheck => check.tone === 'fail');
  const notices = result.checks.filter(check => check.notice && check.tone !== 'fail');
  const sdkNotice = platform.id === 'crazygames'
    ? result.checks.find(check => check.label === 'CrazyGames SDK v3')
    : undefined;
  const sdkIntegrated = sdkNotice?.tone === 'ok' && sdkNotice.value.startsWith('Full Launch SDK v3 integrated');

  if (failedChecks.length > 0) {
    return (
      <div className="om-gp-pkg-body">
        <div className="om-gp-file-card" data-failed>
          <RiBox3Line size={16} className="om-gp-file-icon" />
          <span className="om-gp-file-name" title={result.fileName}>{result.fileName}</span>
          <span className="om-gp-file-size">{formatBytes(result.bytes)}</span>
        </div>

        <div className="om-gp-error-card" role="alert">
          <div className="om-gp-error-card-head">
            <RiAlertFill size={15} />
            <strong>{t('{count} issue(s) need fixing before upload', { count: failedChecks.length })}</strong>
          </div>
          <ul className="om-gp-error-list">
            {failedChecks.map(check => (
              <li key={`${check.label}:${check.value}`} className="om-gp-error-item">
                <span className="om-gp-error-item-msg">
                  <strong>{t(check.label)}</strong>: {t(check.value, check.vars)}
                </span>
                {check.fix && (
                  <span className="om-gp-error-card-fix">{t(check.fix, check.fixVars)}</span>
                )}
              </li>
            ))}
          </ul>
        </div>

        <Button
          variant="plain"
          type="button"
          className="om-gp-secondary om-gp-btn-full"
          onClick={() => void gamePublishActions.buildPackage(session.artifactId)}
        >
          <RiRefreshLine size={14} />
          <span>{t('Try again')}</span>
        </Button>
      </div>
    );
  }

  return (
    <div className="om-gp-pkg-body">
      <div className="om-gp-file-card">
        <RiBox3Line size={16} className="om-gp-file-icon" />
        <span className="om-gp-file-name" title={result.fileName}>{result.fileName}</span>
        <span className="om-gp-file-size">{formatBytes(result.bytes)}</span>
        <RiCheckboxCircleFill size={14} className="om-gp-file-ok" />
      </div>

      {notices.length > 0 && (
        <ul className="om-gp-pkg-notes">
          {notices.map(check => (
            <li key={`${check.label}:${check.value}`} data-tone={check.tone}>
              {check.tone === 'warn' ? <RiErrorWarningLine size={14} /> : <RiInformationLine size={14} />}
              <span><strong>{t(check.label)}</strong>: {t(check.value, check.vars)}</span>
            </li>
          ))}
        </ul>
      )}

      {session.maxStepIndex > stepRef.stepIndex && stepRef.stepIndex + 1 < platform.steps.length ? (
        <div className="om-gp-step-actions-row">
          <Button
            variant="plain"
            type="button"
            className="om-gp-primary om-gp-btn-full"
            onClick={() => void download()}
          >
            <RiDownload2Line size={14} />
            <span className="om-gp-btn-truncate">{t('Download {file}', { file: result.fileName })}</span>
          </Button>
          <Button
            variant="plain"
            type="button"
            className="om-gp-secondary om-gp-btn-full"
            onClick={() => gamePublishActions.editStep(session.artifactId, stepRef.stepIndex + 1)}
          >
            <span>{t('Continue to next step')}</span>
          </Button>
        </div>
      ) : (
        <Button
          variant="plain"
          type="button"
          className="om-gp-primary om-gp-btn-full"
          onClick={() => void download()}
        >
          <RiDownload2Line size={14} />
          <span className="om-gp-btn-truncate">{t('Download {file}', { file: result.fileName })}</span>
        </Button>
      )}

      {network?.extra && (
        <p className="om-gp-step-note">
          {t('Also upload in the ad console: {asset}', { asset: t(network.extra) })}
        </p>
      )}

      {network?.console.href && (
        <a className="om-gp-doc-link" href={network.console.href} target="_blank" rel="noopener noreferrer">
          <span>{t('Open {console}', { console: t(network.console.label) })}</span>
          <RiExternalLinkLine size={12} />
        </a>
      )}

      {platform.id === 'crazygames' && (
        <Button
          variant="plain"
          type="button"
          className="om-gp-help-btn"
          onClick={() => gamePublishActions.startCrazyGamesAgent(session.artifactId, { focus: 'sdk' })}
        >
          <RiSparklingLine size={13} />
          <span>{t(sdkIntegrated ? 'Ask Agent to review CrazyGames SDK v3' : 'Let Agent integrate CrazyGames SDK v3')}</span>
        </Button>
      )}
    </div>
  );
}

/** Step that needs the real OpenDesign link (Telegram Step 1). */
function LinkStepBody({ session, accountState, onNotify }: {
  session: GamePublishSession;
  accountState?: AccountSummary['state'];
  onNotify?: Notify;
}) {
  const { t } = useI18n();
  const { account, signedIn, authorizing, signingIn, startSignIn } = useOpenDesignPublishSignIn(
    session.artifactId,
    onNotify,
    'game_publish_telegram_signin',
    !session.linkUrl,
  );
  const resolvedAccountState = account?.state ?? accountState;

  if (session.linkUrl) {
    return (
      <div className="om-gp-surface-row" data-state="done">
        <RiCheckboxCircleFill size={14} className="om-gp-file-ok" />
        <span className="om-gp-surface-row-label">{t('Live on OpenDesign')}</span>
        <CompactLink url={session.linkUrl} accountState={resolvedAccountState} onNotify={onNotify} />
      </div>
    );
  }

  const needsSignIn = Boolean(session.linkError?.authRequired || (account && !signedIn));
  if (needsSignIn) {
    return (
      <div className="om-gp-surface-box">
        <p className="om-gp-step-desc">
          {t('Telegram Mini Apps need a public web URL. Sign in to OpenDesign to publish one automatically.')}
        </p>
        <Button
          variant="plain"
          type="button"
          className="om-gp-primary om-gp-btn-full"
          disabled={signingIn || authorizing}
          onClick={() => void startSignIn()}
        >
          {authorizing ? <RiLoader4Line size={14} className={authorizing ? 'om-gp-spin' : undefined} /> : <RiLoginBoxLine size={14} className={authorizing ? 'om-gp-spin' : undefined} />}
          <span>{authorizing ? t('Waiting for sign-in…') : t('Sign in with OpenDesign')}</span>
        </Button>
      </div>
    );
  }

  return (
    <div className="om-gp-surface-box">
      {session.linkError && (
        <p className="om-gp-error-card-detail">{t('Publishing failed: {message}', { message: session.linkError.message })}</p>
      )}
      <Button
        variant="plain"
        type="button"
        className="om-gp-secondary om-gp-btn-full"
        disabled={session.linkPublishing}
        onClick={() => void gamePublishActions.publishLink(session.artifactId, 'publish', { accountState: resolvedAccountState })}
      >
        {session.linkPublishing ? t('Publishing on OpenDesign…') : session.linkError ? t('Try again') : t('Publish on OpenDesign')}
      </Button>
    </div>
  );
}

/** Gentle post-publish hook for guests: turn the completed game into an instant shareable play link while waiting for platform review. */
export function PostPublishSignInHook({ artifactId, onNotify }: { artifactId: string; onNotify?: Notify }) {
  const { t } = useI18n();
  const session = useGamePublishSession(artifactId);
  const { account, signedIn, authorizing, signingIn, startSignIn } = useOpenDesignPublishSignIn(artifactId, onNotify, 'game_publish_post_signin', Boolean(session && !session.linkUrl));
  if (!session || session.linkUrl || !account || signedIn) return null;
  return (
    <div className="om-gp-post-signin" data-testid="game-publish-post-signin-hook">
      <div className="om-gp-post-signin-copy">
        <strong>{t('Share a live play link while you wait?')}</strong>
        <span className="om-gp-muted">{t('Sign in to OpenDesign to get an instant web play link—no waiting for platform review.')}</span>
      </div>
      <Button
        variant="plain"
        type="button"
        className="om-gp-secondary om-gp-post-signin-btn"
        disabled={signingIn || authorizing}
        onClick={() => void startSignIn()}
      >
        {authorizing ? <RiLoader4Line size={14} className={authorizing ? 'om-gp-spin' : undefined} /> : <RiLoginBoxLine size={14} className={authorizing ? 'om-gp-spin' : undefined} />}
        <span>{authorizing ? t('Waiting for sign-in…') : t('Sign in & get play link')}</span>
      </Button>
    </div>
  );
}

/** Result-card button: opens the platform's official page. */
export function GamePublishResultAction({ action, href }: { action?: string; href?: string }) {
  const { t } = useI18n();
  if (!action || !href) return null;
  return (
    <a className="om-gp-primary" href={href} target="_blank" rel="noopener noreferrer">
      {t(action)} <RiExternalLinkLine size={12} />
    </a>
  );
}
