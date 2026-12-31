import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { quoteSpecCode } from '@shared/quote-spec';
import type { AdaptWorkflowResult } from '@shared/remake-types';
import { ApiError, cloudProduction, type FilmQuote, type FilmReview, type ProductionModel, type ProductionSnapshot } from '../../api/client';
import { extractApiErrorCode } from '../../api/apiError';
import { useI18n } from '../../store/useI18n';
import { visibleInterval } from '../../utils/visibleInterval';
import { cloudSignal } from '../../api/cloud';
import { sourceClock } from './ElapsedTime';
import { seekFilm } from './film-review';

// A review belongs to one assembled asset. Do not run it through the production
// submit/poll path: the review is optional and can consume credits.
function CheckFilm({ review, seek, shots, disabled, saved }: {
  saved?: FilmReview;
  review: () => Promise<FilmReview>; seek: (time: number) => void; shots: ProductionSnapshot['shots']; disabled: boolean;
}) {
  const t = useI18n().cloud.film;
  const notice = useId();
  const submitted = useRef(false);
  const unavailable: FilmReview = { status: 'unavailable', issues: [] };
  const validated = (data: FilmReview) => {
    const duration = shots.reduce((sum, s) => sum + s.durationSec, 0);
    const valid = Array.isArray(data?.issues) && (data.status === 'passed' && data.issues.length === 0 ||
        data.status === 'issues' && data.issues.length > 0 && data.issues.every(issue =>
          issue && Number.isInteger(issue.shotNumber) && issue.shotNumber >= 1 && issue.shotNumber <= shots.length &&
          Number.isFinite(issue.atSec) && issue.atSec >= 0 && issue.atSec < duration &&
          Object.hasOwn(t.reviewKind, issue.kind) && typeof issue.reason === 'string' && issue.reason.trim() &&
          typeof issue.suggestion === 'string' && issue.suggestion.trim()));
    if (data?.status === 'unavailable' && data.reason && Object.hasOwn(t.reviewErrors, data.reason)) {
      return { ...unavailable, reason: data.reason };
    }
    return valid ? data : unavailable;
  };
  const [local, setResult] = useState<FilmReview | 'pending' | 'inProgress' | 'changed'>();
  const result = saved ? validated(saved) : local;
  const check = async () => {
    if (submitted.current || disabled) return;
    submitted.current = true;
    setResult('pending');
    try {
      setResult(validated(await review()));
    } catch (error) {
      const code = error instanceof ApiError ? (extractApiErrorCode(error.body) ?? error.message) : '';
      setResult(code === 'REVIEW_PENDING' ? 'inProgress' : code === 'FILM_CHANGED' ? 'changed' : unavailable);
    } finally {
      submitted.current = false;
    }
  };
  const retry = typeof result === 'object' && result.status === 'unavailable';
  if (!result || result === 'pending' || result === 'inProgress' || retry) return <div className="adp-prod-final-bar">
    <span className="adp-note" id={notice} role="status">
      {result === 'inProgress' ? t.reviewPending : retry && (result.reason ? t.reviewErrors[result.reason] : t.reviewUnavailable)} {t.reviewCost}
    </span>
    <Button type="button" size="sm" variant="ghost" data-testid="cloud-film-review" aria-describedby={notice}
      disabled={disabled} loading={result === 'pending'} onClick={() => void check()}>
      {result === 'pending' ? t.reviewing : retry || result === 'inProgress' ? t.reviewAgain : t.review}
    </Button>
  </div>;
  if (typeof result === 'string') return <span className="adp-note" role="status">
    {t.filmChanged}
  </span>;
  return <div className="adp-film-review" data-testid="cloud-film-review-result">
    <span className="adp-note" role="status">{result.status === 'passed' ? t.reviewPassed :
      result.status === 'issues' ? t.reviewIssues(result.issues.length) : t.reviewUnavailable}</span>
    {result.issues.map(({ atSec, shotNumber, kind, reason, suggestion }, index) => {
      const tenth = Math.floor(atSec * 10) % 10;
      const clock = sourceClock(Math.floor(atSec)) + (tenth ? '.' + tenth : '');
      return <div className="adp-film-issue" key={index}>
        <Button type="button" size="sm" variant="ghost" aria-label={t.reviewSeek(clock)}
          onClick={() => seek(atSec)}>{clock}</Button>
        <div className="adp-prod-final-text">
          <span>{t.reviewShot(shotNumber)} · {t.reviewKind[kind]} · {reason}</span>
          <span className="adp-note">{suggestion}</span>
        </div>
      </div>;
    })}
  </div>;
}

export function CloudProduction({ source, run, workflow, openCanvas, openDraft, aspectRatio }: {
  source: string; run: string; aspectRatio: string; workflow: AdaptWorkflowResult; openCanvas: () => void; openDraft: () => void;
}) {
  const { cloud: { film: t, confirmUncertain }, quoteSpec } = useI18n();
  const api = useMemo(() => cloudProduction(source, run), [source, run]);
  const [state, setState] = useState<ProductionSnapshot>();
  const [models, setModels] = useState<ProductionModel[]>([]);
  const [reload, setReload] = useState(0);
  const [unavailable, setUnavailable] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [stale, setStale] = useState(false);
  const [selected, setSelected] = useState('');
  const [retake, setRetake] = useState<{ nodeId: string; asset: string; model: string }>();
  const [quote, setQuote] = useState<FilmQuote>();
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [media, setMedia] = useState<'loading' | 'ready' | 'failed'>('loading');
  const player = useRef<HTMLVideoElement>(null);
  const pending = useRef(false);
  const auto = useRef('');
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++seq.current;
    const next = await api.read();
    if (id === seq.current) {
      if (next.projectId !== workflow.projectId) throw new ApiError('CANVAS_CHANGED', 409);
      setState(next);
      setStale(false);
    }
  }, [api, workflow.projectId]);
  useEffect(() => {
    let live = true;
    setUnavailable(false);
    void api.models().then(r => {
      if (live) {
        setModels(r.models);
        setUnavailable(!r.models.length);
      }
    }).catch(() => { if (live) setUnavailable(true); });
    return () => { live = false; };
  }, [api, reload]);
  useEffect(() => {
    let live = true;
    if (blocked || (state && !state.busy && !stale)) return;
    let reading = false;
    const poll = async () => {
      if (reading) return;
      reading = true;
      try { await refresh(); }
      catch (err) {
        if (!live) return;
        if (err instanceof ApiError && [400, 401, 403, 404, 409].includes(err.status)) {
          setBlocked(true);
          setStale(false);
          setError(err.message === 'CANVAS_CHANGED' ? t.canvasChanged : t.failed);
        } else setStale(true);
      }
      finally { reading = false; }
    };
    const stop = visibleInterval(() => void poll(), 3000, !state ? () => void poll() : null);
    return () => { live = false; stop(); seq.current++; };
  }, [refresh, state?.busy, stale, blocked, t]);
  const shots = state?.shots ?? [];
  const missing = shots.filter(s => !s.asset);
  const complete = shots.length > 0 && !missing.length;
  const ready = state?.film?.asset;
  const cut = complete ? JSON.stringify(shots.map(s => s.asset)) : '';
  const replacing = shots.findIndex(s => s.asset && ['queued','submitting','running','cancelling'].includes(s.status));
  // Native video and link requests cannot send the workspace header. Keep
  // expiring links in the workspace's signing cache, outside production state.
  useEffect(() => {
    if (!state) return;
    const { projectId, shots, film, previousFilm } = state;
    const clips = shots.flatMap(shot => shot.asset ? [shot.asset] : []);
    const films = [film?.asset, previousFilm].filter((id): id is string => !!id);
    const ids = [...clips, ...films];
    if (!ids.length) return;
    const scope = cloudSignal();
    let live = true;
    let signing = false;
    const sign = async () => {
      if (signing || scope?.aborted) return;
      if (ids.every(id => api.video(projectId, id))) return setMedia('ready');
      signing = true;
      setMedia('loading');
      // A deleted clip can invalidate a whole batch. Sign the film independently.
      const batches = [clips, ...films.map(id => [id])];
      await Promise.allSettled(batches.map(batch => api.signVideos(projectId, batch)));
      signing = false;
      if (live && !scope?.aborted) setMedia(ids.every(id => api.video(projectId, id)) ? 'ready' : 'failed');
    };
    const stop = visibleInterval(() => void sign(), 15_000);
    return () => { live = false; stop(); };
  }, [api, state]);
  const busy = sending || stale || blocked || !!state?.busy;
  const targets = retake ? shots.filter(s => s.id === retake.nodeId && s.asset === retake.asset) : missing;
  const durationMismatch = (m: ProductionModel) => targets.find(s => !m.durations.includes(s.durationSec));
  const supports = (m: ProductionModel) => m.ratios.includes(aspectRatio) && !durationMismatch(m);
  const modelHint = (m: ProductionModel) => {
    if (!m.ratios.includes(aspectRatio)) return t.unsupportedRatio(aspectRatio);
    const shot = durationMismatch(m);
    if (!shot) return '';
    const max = Math.max(0, ...m.durations);
    return t.unsupportedDuration(shots.indexOf(shot) + 1, shot.durationSec, max);
  };
  const preferred = (state?.videoModel || workflow.videoModel)?.replace(/^opendesign:/, '').replace(/^alibaba\/(happywan)\/image-to-video$/, '$1');
  const model = (retake ? retake.model : selected) || models.find(m => m.model === preferred && supports(m))?.model || '';
  const option = models.find(m => m.model === model);
  useEffect(() => {
    if (retake && (!targets.length || state?.busy)) {
      setRetake(undefined);
      setQuote(undefined);
      setError(t.changed);
    }
  }, [retake, targets.length, state?.busy, t]);
  const execute = useCallback(async (action: () => Promise<unknown>) => {
    if (pending.current) return;
    const scope = cloudSignal();
    pending.current = true;
    setSending(true);
    setError('');
    try {
      await action();
    } catch (err) {
      if (scope?.aborted) return;
      const code = err instanceof Error ? err.message : '';
      setQuote(undefined);
      setError(code === 'INSUFFICIENT_BALANCE' ? t.balance : ['PRICE_UNAVAILABLE','EXACT_PRICE_REQUIRED','MEDIA_UNAVAILABLE','UNSUPPORTED_PROFILE','MODEL_UNAVAILABLE'].includes(code)
        ? t.unavailable : code === 'QUOTE_CHANGED' ? t.changed : t.failed);
    } finally {
      if (!scope?.aborted) await refresh().catch(() => setStale(true));
      pending.current = false;
      setSending(false);
    }
  }, [refresh, t]);
  useEffect(() => {
    if (!busy && cut && !state?.film && auto.current !== cut) {
      auto.current = cut;
      void execute(api.stitch);
    }
  }, [api, busy, cut, execute, state?.film]);
  const estimate = (preview: boolean) => execute(async () => {
    const card = await api.quote({ model, preview, batchId: crypto.randomUUID(),
      ...((option?.castReferenceLimit ?? 0) > 0 && { useCastReferences: true }),
      ...(retake && { retake: { nodeId: retake.nodeId, asset: retake.asset } }) });
    setQuote(card);
  });
  const cancel = () => { setQuote(undefined); setRetake(undefined); setError(''); };
  const picker = <select className="adp-film-model" aria-label={t.model} data-testid="cloud-film-model"
    value={model} disabled={busy} onChange={e => {
      if (retake) setRetake({ ...retake, model: e.target.value });
      else setSelected(e.target.value);
      setError('');
    }}>
    <option value="">{t.model}</option>
    {models.map(m => <option key={m.model} value={m.model} disabled={!supports(m)}>
      {[m.label, m.resolution, modelHint(m)].filter(Boolean).join(' · ')}
    </option>)}
  </select>;
  const confirmation = quote && <>
    <span role="status">{t.price(quote.count, quote.credits, quote.model, quote.costUsd)}{' '}
      {quote.referenceImages !== undefined && t.references(quote.referencedShots ?? 0, quote.referenceImages)}{' '}
      {quote.estimated && t.estimate}</span>
    <Button disabled={busy} variant="primary" data-testid="cloud-film-confirm" onClick={() => void execute(async () => {
      setQuote(undefined);
      await api.confirm(quote);
      setRetake(undefined);
    })}>{quote.retake ? t.retakeConfirm(shots.indexOf(targets[0]) + 1) : t.confirm}</Button>
    <Button disabled={busy} onClick={cancel}>{t.cancel}</Button>
  </>;
  const url = (asset: string) => api.video(workflow.projectId, asset);
  const filmUrl = ready && url(ready);
  const previousUrl = state?.previousFilm && url(state.previousFilm);
  return <div className="adp-prod" data-testid="adapt-production-stage">
    <section className="adp-block">
      <div className="adp-lead">
        <span className="adp-kicker">{t.progress(shots.length - missing.length, shots.length)}</span>
        <h1 className="adp-lead-title">{workflow.adaptedTitle}</h1>
        <p className="adp-lead-text" role="status">{replacing >= 0 ? t.retaking(replacing + 1) :
          ready ? t.ready : state?.busy ? complete ? t.stitching : t.running : t.notice}</p>
      </div>
      {filmUrl && <video ref={player} className="adp-prod-final-video" src={filmUrl} data-testid="cloud-film" controls playsInline />}
      <div className="adp-prod-toolbar">
        {ready ? (filmUrl ? <a href={filmUrl} target="_blank" rel="noreferrer">{t.open}</a> : t.wait) : complete ?
          <Button disabled={busy || !!retake} onClick={() => void execute(api.stitch)}>{t.stitch}</Button> : retake ? null : confirmation ?? <>
            {picker}
            <Button variant="primary" data-testid="adapt-run-full-btn" disabled={busy || !state || !option || !supports(option)}
              onClick={() => void estimate(false)}>{sending ? t.wait : t.full}</Button>
            {missing.length > 1 && <Button data-testid="cloud-film-preview" disabled={busy || !option || !supports(option)}
              onClick={() => void estimate(true)}>{t.preview}</Button>}
          </>}
        {previousUrl && <a href={previousUrl} target="_blank" rel="noreferrer">{t.previousFilm}</a>}
        <Button variant="ghost" onClick={openDraft}>{t.draft}</Button>
        <Button variant="ghost" onClick={openCanvas}>{t.canvas}</Button>
      </div>
      {ready && state?.reviewEnabled === true && <CheckFilm key={JSON.stringify([source, run, ready])}
        saved={state.review} review={() => api.review(ready)} seek={time => seekFilm(player.current, time)} shots={shots} disabled={busy || !!retake || !filmUrl} />}
      {(stale || media === 'failed') && <p className="adp-note" role="status">{t.stale}</p>}
      {!busy && unavailable && <p className="adp-note">{t.unavailable} <Button onClick={() => setReload(v => v + 1)}>{t.reload}</Button></p>}
      {state?.film?.status === 'failed' && <p className="adp-note" role="alert">{t.mergeFailed}</p>}
      {!retake && !complete && !busy && state && models.length > 0 && (!option || !supports(option)) &&
        <p className="adp-note">{preferred && !models.some(m => m.model === preferred) ? t.modelMissing : t.choose}</p>}
      {!retake && error && <p className="adp-note" role="alert">{error}</p>}
    </section>
    <section className="adp-block">
      <div className="adp-prod-shots-grid">
        {shots.map((shot, i) => <article className="adp-prod-shot" key={shot.id}>
          <div className="adp-prod-shot-media adp-film-media">
            {shot.asset ? <video controls preload="metadata" src={url(shot.asset) || undefined} playsInline /> :
              <span className="adp-prod-shot-placeholder">{shot.status === 'idle' ? t.waiting :
                shot.unconfirmed ? confirmUncertain : ['failed','cancelled','skipped_upstream_failed'].includes(shot.status) ? t.retry :
                  shot.status === 'queued' ? t.queued : t.running}</span>}
          </div>
          <div className="adp-prod-shot-body">
            <div className="adp-prod-shot-title">{i + 1} · {shot.title} · {shot.durationSec}s</div>
            <p className="adp-note">{workflow.shots[i]?.dialogue}</p>
            {shot.asset && (shot.unconfirmed ? <span role="status">{confirmUncertain}</span> :
              replacing === i ? <span role="status">{t.retaking(i + 1)}</span> :
              ['failed','cancelled'].includes(shot.status) && <span role="status">{t.retakeFailed}</span>)}
            {shot.errorCode === quoteSpecCode && <p className="adp-prod-shot-err" role="alert">{quoteSpec(shot.errorMessage ?? '')}</p>}
            {shot.asset && (retake?.nodeId === shot.id && retake.asset === shot.asset ? <>
              <span className="adp-note">{t.retakeNotice}</span>
              {confirmation ?? <>
                {picker}
                <Button size="sm" disabled={busy || !option || !supports(option)}
                  onClick={() => void estimate(false)}>{t.retakeCost}</Button>
                <Button size="sm" disabled={busy} onClick={cancel}>{t.cancel}</Button>
              </>}
              {error && <span role="alert">{error}</span>}
            </> : <Button size="sm" variant="ghost" disabled={busy || !!quote || !!retake || !models.length}
              aria-label={t.reviewShot(i + 1) + ' · ' + t.retake} onClick={() => {
                setError('');
                if (shot.asset) setRetake({ nodeId: shot.id, asset: shot.asset, model: '' });
              }}>{t.retake}</Button>)}
          </div>
        </article>)}
      </div>
    </section>
  </div>;
}
