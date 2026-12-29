import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function formatDuration(seconds) {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return mins > 0 ? `${mins}m ${secs}s (${safe}s)` : `${safe}s`;
}

function parseIsoSeconds(value) {
  if (typeof value !== 'string' || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms / 1000 : null;
}

export function evaluateBudget({
  jobLabel,
  eventName,
  runnerOs = '',
  startEpochSeconds,
  nowEpochSeconds = Math.floor(Date.now() / 1000),
  prBudgetSeconds = 600,
}) {
  const start = Number(startEpochSeconds);
  const budget = Number(prBudgetSeconds);
  if (!Number.isFinite(start) || start <= 0) {
    return { skipped: true, elapsedSeconds: null, exceeded: false, summaryLine: '' };
  }
  const elapsedSeconds = Math.max(0, Math.floor(nowEpochSeconds - start));
  const budgetApplies = eventName === 'pull_request' && Number.isFinite(budget) && budget > 0;
  const exceeded = budgetApplies && elapsedSeconds > budget;
  const status = exceeded ? 'EXCEEDED' : budgetApplies ? 'within budget' : 'informational';
  const budgetLabel = Number.isFinite(budget) && budget > 0 ? formatDuration(budget) : 'n/a';
  const summaryLine = [
    '| Job | Event | Runner | Elapsed | PR Budget | Status |',
    '| --- | --- | --- | ---: | ---: | --- |',
    `| \`${jobLabel}\` | \`${eventName || 'unknown'}\` | \`${runnerOs || 'unknown'}\` | ${formatDuration(elapsedSeconds)} | ${budgetLabel} | ${status} |`,
    '',
  ].join('\n');
  return { skipped: false, elapsedSeconds, exceeded, summaryLine };
}

/**
 * Evaluate PR workflow-level execution duration on the critical path (`policy + max(downstream) + Windows validation`)
 * and total runner execution time, excluding GitHub Actions runner queue wait (`started_at - created_at`).
 */
export function evaluateWorkflowBudget({
  jobs,
  eventName,
  criticalPathBudgetSeconds = 600,
  totalRunnerBudgetSeconds = 2700,
  windowsSeconds = 0,
  policyJobName = 'Source policy checks',
  excludeJobNames = ['standalone'],
}) {
  const list = Array.isArray(jobs) ? jobs : [];
  const excluded = new Set(excludeJobNames.filter(Boolean).map(name => String(name).toLowerCase()));
  const policyKey = String(policyJobName).toLowerCase();

  const measured = [];
  let policySeconds = 0;
  let slowestDownstream = null;
  let totalRunnerSeconds = 0;

  for (const job of list) {
    if (!job || typeof job.name !== 'string') continue;
    const normalizedName = job.name.toLowerCase();
    if (excluded.has(normalizedName)) continue;
    if (job.conclusion === 'skipped') continue;
    if (job.status && job.status !== 'completed') continue;

    const startedAt = parseIsoSeconds(job.started_at);
    const completedAt = parseIsoSeconds(job.completed_at);
    if (startedAt === null || completedAt === null) continue;

    const elapsedSeconds = Math.max(0, Math.round(completedAt - startedAt));
    const createdAt = parseIsoSeconds(job.created_at);
    const queueSeconds = createdAt !== null ? Math.max(0, Math.round(startedAt - createdAt)) : null;

    measured.push({
      name: job.name,
      elapsedSeconds,
      queueSeconds,
      conclusion: job.conclusion || 'unknown',
    });
    totalRunnerSeconds += elapsedSeconds;

    if (normalizedName === policyKey) {
      policySeconds = Math.max(policySeconds, elapsedSeconds);
    } else if (!slowestDownstream || elapsedSeconds > slowestDownstream.elapsedSeconds) {
      slowestDownstream = { name: job.name, elapsedSeconds };
    }
  }

  if (measured.length === 0) {
    return {
      skipped: true,
      policySeconds: 0,
      slowestDownstream: null,
      criticalPathSeconds: 0,
      totalRunnerSeconds: 0,
      criticalPathExceeded: false,
      totalRunnerExceeded: false,
      exceeded: false,
      summaryMarkdown: '',
      jobs: [],
    };
  }

  // The Windows check now runs serially inside the still-active required gate.
  const criticalPathSeconds = policySeconds + (slowestDownstream?.elapsedSeconds ?? 0) + windowsSeconds;
  if (windowsSeconds > 0) {
    totalRunnerSeconds += windowsSeconds;
    measured.push({ name: 'Windows validation in standalone', elapsedSeconds: windowsSeconds, queueSeconds: null, conclusion: 'in progress' });
  }
  const critBudget = Number(criticalPathBudgetSeconds);
  const runnerBudget = Number(totalRunnerBudgetSeconds);
  const budgetApplies = eventName === 'pull_request';
  const criticalPathExceeded = budgetApplies && Number.isFinite(critBudget) && critBudget > 0 && criticalPathSeconds > critBudget;
  const totalRunnerExceeded = budgetApplies && Number.isFinite(runnerBudget) && runnerBudget > 0 && totalRunnerSeconds > runnerBudget;
  const exceeded = criticalPathExceeded || totalRunnerExceeded;

  const critStatus = criticalPathExceeded ? 'EXCEEDED' : budgetApplies ? 'within budget' : 'informational';
  const runnerStatus = totalRunnerExceeded ? 'EXCEEDED' : budgetApplies ? 'within budget' : 'informational';
  const parallelPath = slowestDownstream
    ? `\`${policyJobName}\` (${formatDuration(policySeconds)}) + \`${slowestDownstream.name}\` (${formatDuration(slowestDownstream.elapsedSeconds)})`
    : `\`${policyJobName}\` (${formatDuration(policySeconds)})`;

  const bottleneck = windowsSeconds ? `${parallelPath} + Windows (${formatDuration(windowsSeconds)})` : parallelPath;
  const sortedJobs = [...measured].sort((a, b) => b.elapsedSeconds - a.elapsedSeconds);
  const summaryMarkdown = [
    '### PR CI Critical-Path Execution Budget (Queue Time Excluded)',
    '',
    '| Metric | Measured | PR Budget | Status |',
    '| --- | ---: | ---: | --- |',
    `| Critical path (${bottleneck}) | ${formatDuration(criticalPathSeconds)} | ${critBudget > 0 ? formatDuration(critBudget) : 'n/a'} | ${critStatus} |`,
    `| Total runner execution (${measured.length} lanes) | ${formatDuration(totalRunnerSeconds)} | ${runnerBudget > 0 ? formatDuration(runnerBudget) : 'n/a'} | ${runnerStatus} |`,
    '',
    '| Job | Execution | Queue Wait | Conclusion |',
    '| --- | ---: | ---: | --- |',
    ...sortedJobs.map(
      job => `| \`${job.name}\` | ${formatDuration(job.elapsedSeconds)} | ${job.queueSeconds !== null ? formatDuration(job.queueSeconds) : 'n/a'} | \`${job.conclusion}\` |`,
    ),
    '',
  ].join('\n');

  return {
    skipped: false,
    policySeconds,
    slowestDownstream,
    criticalPathSeconds,
    totalRunnerSeconds,
    criticalPathExceeded,
    totalRunnerExceeded,
    exceeded,
    summaryMarkdown,
    jobs: sortedJobs,
  };
}

export async function fetchWorkflowAttemptJobs({
  apiUrl = 'https://api.github.com',
  repository,
  runId,
  runAttempt,
  token,
  fetchImpl = globalThis.fetch,
}) {
  if (!repository || !runId || !token) {
    throw new Error('Missing GITHUB_REPOSITORY, GITHUB_RUN_ID, or GITHUB_TOKEN for workflow timing check');
  }
  const baseUrl = String(apiUrl).replace(/\/+$/, '');
  const attemptSegment = runAttempt ? `/attempts/${encodeURIComponent(String(runAttempt))}` : '';
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const jobs = [];
  for (let page = 1; page <= 5; page += 1) {
    const url = `${baseUrl}/repos/${repository}/actions/runs/${encodeURIComponent(String(runId))}${attemptSegment}/jobs?per_page=100&page=${page}`;
    let res;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        res = await fetchImpl(url, { headers });
        if (res.status < 500 || attempt === 1) break;
      } catch (error) {
        if (attempt === 1) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    if (!res.ok) {
      const error = new Error(`GitHub Actions jobs API returned HTTP ${res.status}`);
      error.status = res.status;
      throw error;
    }
    const payload = await res.json();
    const batch = Array.isArray(payload?.jobs) ? payload.jobs : [];
    jobs.push(...batch);
    const totalCount = Number(payload?.total_count ?? jobs.length);
    if (batch.length < 100 || jobs.length >= totalCount) break;
  }
  return jobs;
}

async function runWorkflowBudgetCli() {
  const eventName = process.env.GITHUB_EVENT_NAME || '';
  const criticalPathBudgetSeconds = Number(process.env.PR_CRITICAL_PATH_BUDGET_SECONDS || '600');
  const totalRunnerBudgetSeconds = Number(process.env.PR_TOTAL_RUNNER_BUDGET_SECONDS || '2700');
  const excludeJobNames = ['standalone', process.env.GITHUB_JOB || ''].filter(Boolean);

  let jobs;
  try {
    jobs = await fetchWorkflowAttemptJobs({
      apiUrl: process.env.GITHUB_API_URL || 'https://api.github.com',
      repository: process.env.GITHUB_REPOSITORY,
      runId: process.env.GITHUB_RUN_ID,
      runAttempt: process.env.GITHUB_RUN_ATTEMPT,
      token: process.env.GITHUB_TOKEN,
    });
  } catch (error) {
    const status = error?.status;
    console.warn(
      `::warning::Skipped workflow CI duration budget check because jobs API could not be queried`
      + `${status ? ` (HTTP ${status})` : ''}: ${error?.message || error}`,
    );
    return;
  }

  const windowsStart = Number(process.env.WINDOWS_START_EPOCH);
  const windowsSeconds = windowsStart > 0 ? Math.max(0, Math.floor(Date.now() / 1000) - windowsStart) : 0;
  const result = evaluateWorkflowBudget({
    windowsSeconds,
    jobs,
    eventName,
    criticalPathBudgetSeconds,
    totalRunnerBudgetSeconds,
    excludeJobNames,
  });
  if (result.skipped) {
    console.log('[ci-timing] No completed upstream jobs found for workflow budget summary.');
    return;
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${result.summaryMarkdown}\n`);
  }
  const upstreamLabel = result.slowestDownstream
    ? `policy ${result.policySeconds}s + ${result.slowestDownstream.name} ${result.slowestDownstream.elapsedSeconds}s`
    : `policy ${result.policySeconds}s`;
  const bottleneckLabel = windowsSeconds ? `${upstreamLabel} + Windows ${windowsSeconds}s` : upstreamLabel;
  console.log(
    `[ci-timing] workflow critical-path=${result.criticalPathSeconds}s (${bottleneckLabel}), `
    + `total-runner=${result.totalRunnerSeconds}s (${result.jobs.length} lanes)`,
  );
  if (result.criticalPathExceeded) {
    console.warn(
      `::warning::PR CI critical-path execution budget exceeded (queue time excluded): `
      + `${result.criticalPathSeconds}s > ${criticalPathBudgetSeconds}s (${bottleneckLabel}).`,
    );
  }
  if (result.totalRunnerExceeded) {
    console.warn(
      `::warning::PR CI total runner execution budget exceeded: `
      + `${result.totalRunnerSeconds}s > ${totalRunnerBudgetSeconds}s across ${result.jobs.length} lanes.`,
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--workflow-budget')) {
    await runWorkflowBudgetCli();
  } else {
    const result = evaluateBudget({
      jobLabel: process.env.JOB_LABEL || process.env.GITHUB_JOB || 'ci-job',
      eventName: process.env.GITHUB_EVENT_NAME || '',
      runnerOs: process.env.RUNNER_OS || '',
      startEpochSeconds: process.env.JOB_START_EPOCH,
      prBudgetSeconds: process.env.PR_BUDGET_SECONDS || '600',
    });
    if (!result.skipped) {
      if (process.env.GITHUB_STEP_SUMMARY) {
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${result.summaryLine}\n`);
      }
      console.log(`[ci-timing] ${process.env.JOB_LABEL || process.env.GITHUB_JOB}: ${result.elapsedSeconds}s`);
      if (result.exceeded) {
        const budget = Number(process.env.PR_BUDGET_SECONDS || '600');
        console.warn(
          `::warning::PR CI budget exceeded for "${process.env.JOB_LABEL || process.env.GITHUB_JOB}": `
          + `${result.elapsedSeconds}s > ${budget}s.`,
        );
      }
    }
  }
}
