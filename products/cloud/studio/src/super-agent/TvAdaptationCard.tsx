import { parseTvAdaptationSelection, tvAdaptationSelection } from '../../../shared/tv-adaptation-handoff';
import { Button } from 'open-design-ui/button';
import { useEffect, useRef, useState } from 'react';
import { readValidTvWorkspaceId } from '../../../shared/tv-studio-host';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useI18n } from '../i18n/I18n';
import { useAccountSummary } from '../motion/AccountSettings';
import { uploadAdaptationSource } from './tvAdaptationApi';
import { readTvAdaptation, type TvAdaptation } from './tvAdaptation';

type Props = {
  card: TvAdaptation;
  sourceSelection?: string;
  disabled?: boolean;
  poll?: boolean;
  onContinue?: (message: string, instructions: string) => void;
};

type ReadResult = Exclude<Awaited<ReturnType<typeof readTvAdaptation>>, 'pending'> | 'unavailable';

function UploadReplacement({ workspaceId, onContinue, sourceSelection }: {
  workspaceId: string; onContinue: NonNullable<Props['onContinue']>; sourceSelection?: string;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const toast = useToast();
  const [uploading, setUploading] = useState(false);
  useEffect(() => () => active.current?.abort(), []);
  async function send(file: File) {
    if (active.current) return;
    if (!/\.(mp4|mov|webm|m4v|mkv)$/i.test(file.name) || !file.size || file.size > 500 * 1024 ** 2) {
      toast.showToast(t('Choose a video file up to 500 MiB.'), 'error', 'feedback');
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setUploading(true);
    try {
      const blobSha256 = await uploadAdaptationSource(file, workspaceId, controller.signal);
      if (controller.signal.aborted) return;
      const previous = parseTvAdaptationSelection(sourceSelection);
      const aspectRatio = previous?.subAction === 'analyze' ? previous.aspectRatio : undefined;
      onContinue(t('Continue the adaptation with this video and my earlier requirements.'),
        tvAdaptationSelection({ subAction: 'analyze', blobSha256, aspectRatio }));
    } catch {
      if (!controller.signal.aborted) toast.showToast(t('Could not upload file'), 'error', 'feedback');
    } finally {
      if (!controller.signal.aborted) setUploading(false);
      active.current = null;
    }
  }
  return (
    <div className="om-sa-approval-actions">
      <input type="file" hidden ref={input} accept=".mp4,.mov,.webm,.m4v,.mkv" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void send(file);
      }} />
      <Button type="button" variant="plain" className="om-sa-approval-btn"
        disabled={uploading} onClick={() => input.current?.click()}>
        {uploading ? t('Uploading…') : t('Upload video and continue')}
      </Button>
      <StudioToastViewport {...toast} />
    </div>
  );
}

export function TvAdaptationCard({ card, disabled, poll = true, onContinue, sourceSelection }: Props) {
  const { t, formatNumber } = useI18n();
  const { analysisId, runId, phase, revision, jobId } = card;
  const needsRead = !card.story && !card.failure;
  // Only the current job may fetch a mutable session. Older cards can keep
  // their loaded snapshot but must not replace it with a later draft.
  const shouldRead = needsRead && (!jobId || poll);
  const { account, error } = useAccountSummary({ enabled: needsRead || card.failure === 'restricted' || card.failure === 'upload' });
  const workspaceId = readValidTvWorkspaceId(account?.activeWorkspace?.externalWorkspaceId ?? account?.activeWorkspace?.id);
  const [loaded, setLoaded] = useState<{ key: string; result: ReadResult }>();
  const [attempt, setAttempt] = useState(0);
  const key = [workspaceId, analysisId, runId, phase, revision, jobId, attempt].join('/');
  useEffect(() => {
    if (!shouldRead || !workspaceId) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = Date.now() + 30 * 60_000;
    async function read(workspace: string) {
      try {
        const result = await readTvAdaptation({ analysisId, runId, phase, revision }, jobId, workspace, signal);
        if (signal.aborted) return;
        if (result !== 'pending') setLoaded({ key, result });
        else if (Date.now() < deadline) timer = setTimeout(() => void read(workspace), 5_000);
        else setLoaded({ key, result: 'unavailable' });
      } catch {
        if (!signal.aborted) setLoaded({ key, result: 'unavailable' });
      }
    }
    void read(workspaceId);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, shouldRead, workspaceId, analysisId, runId, phase, revision, jobId]);

  const resolved = needsRead ? loaded?.key === key ? loaded.result : undefined : card;
  if (jobId && !shouldRead && !resolved && !onContinue) return null;
  if (resolved === 'unavailable' || (shouldRead && !workspaceId && (account || error))) {
    return (
      <div className="om-sa-tv-adaptation" role="status">
        {t('Could not load this adaptation.')}
        {workspaceId && (
          <Button type="button" variant="plain" className="om-sa-approval-btn" onClick={() => setAttempt(n => n + 1)}>{t('Retry')}</Button>
        )}
      </div>
    );
  }
  if (!resolved) {
    const progress = phase === 'draft' ? t('Writing the script and planning shots…') : t('Analyzing the story and characters…');
    return <p className="om-sa-approval-summary" role="status">{jobId ? progress : t('Loading…')}</p>;
  }
  if ('failure' in resolved && resolved.failure) {
    const replace = phase === 'analysis' && (resolved.failure === 'restricted' || resolved.failure === 'upload');
    return (
      <div className="om-sa-approval-summary" role="status">
        {{
          restricted: t('The platform blocked access to the video. Attach a video file you have permission to use.'),
          upload: t('I couldn’t open the link. Attach a video file to continue.'),
          cancelled: t('Cancelled'),
          durationUnsupported: t('This model cannot fit the requested duration. Choose a different duration or model.'),
          truncated: t('The model stopped before finishing. Ask me to retry with a more concise result.'),
          dialogueTiming: t('There isn’t enough time for the dialogue in this shot. Ask me to shorten the lines or adjust the timing.'),
          durationMismatch: t('The script did not match the requested duration. Ask me to try again.'),
          failed: t('Adaptation failed. Ask me to try again.'),
        }[resolved.failure]}
        {replace && workspaceId && onContinue && !disabled && (
          <UploadReplacement key={key} workspaceId={workspaceId} onContinue={onContinue} sourceSelection={sourceSelection} />
        )}
      </div>
    );
  }
  const story = 'story' in resolved && resolved.story;
  if (!story) return null;
  const draft = phase === 'draft';
  const duration = (seconds?: number) => seconds ? formatNumber(seconds, { style: 'unit', unit: 'second' }) : '';
  const estimate = t('Build this script on the TV canvas and show me the estimate.');
  return (
    <section className="om-sa-approval om-sa-tv-adaptation">
      <div className="om-sa-approval-copy">
        <div className="om-sa-approval-title-row">
          <h3 className="om-sa-approval-title">{draft ? t('Script draft') : t('Story breakdown')}</h3>
          {story.title && <span>{story.title}</span>}
        </div>
        {story.logline && <p className="om-sa-approval-summary">{story.logline}</p>}
      </div>
      {story.cast.length > 0 && (
        <div className="om-sa-approval-copy">
          <h4 className="om-sa-approval-title">{story.edges.length ? t('Character map') : t('Characters')}</h4>
          {story.edges.map((edge, index) => (
            <div className="om-sa-tv-relationship" key={index}>
              <span>{edge.from}</span>
              <div>{edge.label}</div>
              <span>{edge.to}</span>
              {edge.tension && <small>{edge.tension}</small>}
            </div>
          ))}
          {story.cast.filter(c => !story.edges.some(e => e.from === c.name || e.to === c.name)).map(c => (
            <span key={c.id}>{[c.name, c.role].filter(Boolean).join(' · ')}</span>
          ))}
        </div>
      )}
      {story.scenes.length > 0 && (
        <details className="om-sa-approval-details">
          <summary>
            {draft ? t('Shot list') : t('Story beats')} ({story.scenes.length})
            {story.durationSec && ' · ' + duration(story.durationSec)}
          </summary>
          <ol>
            {story.scenes.map((scene, index) => (
              <li key={index}><strong>{[scene.title, duration(scene.durationSec)].filter(Boolean).join(' · ')}</strong> {scene.description}</li>
            ))}
          </ol>
        </details>
      )}
      {onContinue && draft && (
        <Button
          type="button"
          variant="plain"
          className="om-sa-approval-btn"
          disabled={disabled}
          onClick={() => onContinue(estimate, tvAdaptationSelection({
            subAction: 'build_workflow', analysisId, runId, expectedDraftRevision: story.revision,
          }))}
        >
          {estimate}
        </Button>
      )}
      {onContinue && story.directions.length > 0 && (
        <div className="om-sa-approval-copy">
          <h4 className="om-sa-approval-title">{t('Choose a direction or tell me your own idea.')}</h4>
          {story.directions.map(direction => (
            <Button
              key={direction.number}
              type="button"
              variant="plain"
              className="om-sa-approval-btn"
              disabled={disabled}
              onClick={() => onContinue(t('Draft a script using direction {number}.', { number: direction.number }),
                tvAdaptationSelection({ subAction: 'draft_script', analysisId, runId, suggestionId: direction.suggestionId }))}
            >
              <span>
                <strong>{direction.number}. {direction.title}</strong>
                {direction.pitch && <small>{direction.pitch}</small>}
              </span>
            </Button>
          ))}
        </div>
      )}
      {onContinue && <small>{t('You can change the story or choose a model in chat.')}</small>}
    </section>
  );
}
