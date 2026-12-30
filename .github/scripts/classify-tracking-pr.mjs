import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const COMMENT_MARKER = '<!-- od-auto-qa-analytics:v1 -->';
export const LABEL_PURE = 'auto-qa:analytics';
export const LABEL_MIXED = 'qa:mixed-analytics';
export const OUTPUT_LABELS = new Set([LABEL_PURE, LABEL_MIXED]);

const TRACKING_SIGNAL_RE = /(\btracking\b|\banalytics\b|\bposthog\b|\btracert\b|\battribution\b|埋点|归因)/i;

const TRACKING_FILE_PATTERNS = [
  /^apps\/web\/src\/analytics\/.+\.(ts|tsx|js|jsx|mjs|cjs)$/i,
  /^apps\/daemon\/src\/(?:analytics|tracert|run-analytics-observability)\.ts$/i,
  /^apps\/daemon\/tests\/.*(?:analytics|tracking|tracert|posthog).*\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i,
  /^apps\/web\/.*(?:analytics|tracking|tracert|posthog).*\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i,
  /^docs\/analytics\/.+\.(md|sql)$/i,
  /^docs\/.*(?:tracking|analytics).*\.(md|sql)$/i,
];

const HIGH_RISK_FILE_RE =
  /(^|\/)(auth|login|logout|oauth|payment|billing|checkout|stripe|alipay|subscription|wallet|quota|credit|permission|role|middleware|redirect|router|routes)\b/i;

const CALIBER_REVIEW_FILE_RE =
  /(attribution|amr-auth|identity|pricing|billing|revenue|funnel)/i;

const TRACKING_DOC_RE = /^docs\/(?:analytics\/.+\.(md|sql)|.*(?:tracking|analytics).*\.(md|sql))$/i;

export function normalizePath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

export function isTrackingFile(filePath) {
  const norm = normalizePath(filePath);
  return TRACKING_FILE_PATTERNS.some(re => re.test(norm));
}

export function isHighRiskFile(filePath) {
  const norm = normalizePath(filePath);
  if (TRACKING_DOC_RE.test(norm)) return false;
  if (/^apps\/web\/src\/analytics\//i.test(norm)) return false;
  return HIGH_RISK_FILE_RE.test(norm);
}

export function isCaliberReviewFile(filePath) {
  const norm = normalizePath(filePath);
  return CALIBER_REVIEW_FILE_RE.test(norm);
}

export function hasTrackingSignal({ title = '', labels = [] }) {
  if (TRACKING_SIGNAL_RE.test(String(title || ''))) return true;
  return labels.some(l => {
    const name = typeof l === 'string' ? l : l?.name || '';
    if (OUTPUT_LABELS.has(name)) return false;
    return TRACKING_SIGNAL_RE.test(name);
  });
}

function extractFilePaths(files = []) {
  const paths = [];
  let missingRenameSource = false;
  for (const f of files) {
    if (typeof f === 'string') {
      const p = normalizePath(f);
      if (p) paths.push(p);
      continue;
    }
    const status = String(f?.status || '').toLowerCase();
    const cur = normalizePath(f?.filename || f?.path || '');
    const prev = normalizePath(f?.previous_filename || f?.previousFilename || f?.old_path || '');
    if (cur) paths.push(cur);
    if (prev) paths.push(prev);
    if ((status === 'renamed' || status === 'rename') && !prev) {
      missingRenameSource = true;
    }
  }
  return { paths: [...new Set(paths)], missingRenameSource };
}

export function classifyTrackingPr({ title = '', labels = [], files = [], filesComplete = true }) {
  if (!filesComplete) {
    return {
      classification: 'mixed_tracking',
      signal: hasTrackingSignal({ title, labels }),
      needsCaliberReview: false,
      trackingFiles: [],
      nonTrackingFiles: [],
      highRiskFiles: [],
      caliberFiles: [],
      reasons: ['file list is incomplete or truncated; preserving normal QA coverage'],
    };
  }

  const { paths: normalizedFiles, missingRenameSource } = extractFilePaths(files);
  const signal = hasTrackingSignal({ title, labels });
  if (normalizedFiles.length === 0) {
    return {
      classification: 'non_tracking',
      signal,
      needsCaliberReview: false,
      trackingFiles: [],
      nonTrackingFiles: [],
      highRiskFiles: [],
      caliberFiles: [],
      reasons: ['no changed files'],
    };
  }

  const trackingFiles = [];
  const nonTrackingFiles = [];
  const highRiskFiles = [];
  const caliberFiles = [];

  for (const file of normalizedFiles) {
    if (isHighRiskFile(file)) highRiskFiles.push(file);
    if (isTrackingFile(file)) {
      trackingFiles.push(file);
      if (isCaliberReviewFile(file)) caliberFiles.push(file);
    } else {
      nonTrackingFiles.push(file);
    }
  }

  const reasons = [];
  if (
    trackingFiles.length > 0 &&
    nonTrackingFiles.length === 0 &&
    highRiskFiles.length === 0 &&
    !missingRenameSource
  ) {
    reasons.push(`all ${trackingFiles.length} changed path(s) are inside tracking allowlist`);
    if (caliberFiles.length > 0) {
      reasons.push(`touches attribution/auth/identity caliber file(s): ${caliberFiles.join(', ')}`);
    }
    return {
      classification: 'pure_tracking',
      signal,
      needsCaliberReview: caliberFiles.length > 0,
      trackingFiles,
      nonTrackingFiles,
      highRiskFiles,
      caliberFiles,
      reasons,
    };
  }

  if (trackingFiles.length > 0 || signal || missingRenameSource) {
    if (missingRenameSource) reasons.push('renamed file missing previous_filename');
    if (signal && trackingFiles.length === 0) reasons.push('PR title/label signals tracking, no allowlist file matched');
    if (nonTrackingFiles.length > 0) reasons.push(`${nonTrackingFiles.length} non-tracking path(s) changed`);
    if (highRiskFiles.length > 0) reasons.push(`${highRiskFiles.length} high-risk path(s) changed`);
    return {
      classification: 'mixed_tracking',
      signal,
      needsCaliberReview: caliberFiles.length > 0,
      trackingFiles,
      nonTrackingFiles,
      highRiskFiles,
      caliberFiles,
      reasons,
    };
  }

  return {
    classification: 'non_tracking',
    signal: false,
    needsCaliberReview: false,
    trackingFiles: [],
    nonTrackingFiles,
    highRiskFiles,
    caliberFiles: [],
    reasons: ['no tracking signal or tracking files'],
  };
}

function formatCodeSpan(raw) {
  const safe = String(raw || '').replace(/[\r\n]+/g, ' ').replace(/`/g, "'");
  return `\`${safe}\``;
}

export function buildCommentBody(result, prNumber) {
  if (result.classification === 'pure_tracking') {
    const caliberNote = result.needsCaliberReview
      ? `\n- **口径例外提醒**：涉及归因 / 身份 / 鉴权相关埋点文件（${result.caliberFiles.map(formatCodeSpan).join('、')}），Jarvis 验真后需由 **商业化与风控域** 确认口径。`
      : '\n- **放行规则**：4 项全绿（契约字段、触发次数/去重、环境隔离、PostHog/Superset·Tracert L3 真实入库 + 脱敏证据归档 Kase）即可自动放行，**无需 `@` 正岗 QA**。';
    return `${COMMENT_MARKER}
### 🤖 自动识别：纯埋点 PR（已路由至 Jarvis）

- **PR**：#${prNumber}
- **分类标签**：\`${LABEL_PURE}\`
- **判定依据**：全部 ${result.trackingFiles.length} 个变更路径均位于埋点白名单内，未触及鉴权/支付/核心路由。
- **验收路径**：由 **Jarvis（\`analytics-self-test\`）** 执行自动验真。${caliberNote}

<details>
<summary>变更路径明细（${result.trackingFiles.length}）</summary>

${result.trackingFiles.map(f => `- ${formatCodeSpan(f)}`).join('\n')}
</details>`;
  }

  if (result.classification === 'mixed_tracking') {
    const extras = [
      ...result.nonTrackingFiles.slice(0, 10).map(f => `- 非埋点：${formatCodeSpan(f)}`),
      ...result.highRiskFiles.slice(0, 10).map(f => `- 高风险：${formatCodeSpan(f)}`),
    ].join('\n');
    return `${COMMENT_MARKER}
### ⚠️ 自动识别：混合 PR（不可仅靠埋点自测自动放行）

- **PR**：#${prNumber}
- **分类标签**：\`${LABEL_MIXED}\`
- **判定依据**：${result.reasons.join('；')}
- **验收路径**：埋点部分可交 **Jarvis（\`analytics-self-test\`）** 单独验真，非埋点/高风险变更仍须保留常规 QA 覆盖。

<details>
<summary>需人工/常规 QA 关注的路径</summary>

${extras || '- （无匹配白名单文件或路径信息不完整）'}
</details>`;
  }

  return null;
}

async function ghRequest(baseUrl, token, method, path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GitHub API ${method} ${path} failed (${res.status}): ${text.slice(0, 300)}`);
  }
  const data = res.status === 204 ? null : await res.json();
  return { data, headers: res.headers };
}

async function fetchAllPages(baseUrl, token, path, { limit = 100, maxPages = 30 } = {}) {
  const all = [];
  const sep = path.includes('?') ? '&' : '?';
  for (let page = 1; page <= maxPages; page++) {
    const { data, headers } = await ghRequest(baseUrl, token, 'GET', `${path}${sep}per_page=${limit}&page=${page}`);
    if (!Array.isArray(data)) return { items: all, complete: false };
    all.push(...data);
    const link = headers?.get?.('link') || '';
    if (!link.includes('rel="next"') && data.length < limit) {
      return { items: all, complete: true };
    }
    if (!link.includes('rel="next"') && data.length === limit) {
      // GitHub returns Link: rel="next" whenever more pages exist
      return { items: all, complete: true };
    }
  }
  return { items: all, complete: false };
}

async function ensureLabel(baseUrl, token, repo, labelsCache, name, color, description) {
  if (labelsCache.some(l => l.name === name)) return;
  await ghRequest(baseUrl, token, 'POST', `/repos/${repo}/labels`, { name, color, description });
  labelsCache.push({ name });
}

async function removeLabelIfPresent(baseUrl, token, repo, prNumber, prLabels, name) {
  if (prLabels.some(l => l.name === name)) {
    await ghRequest(baseUrl, token, 'DELETE', `/repos/${repo}/issues/${prNumber}/labels/${encodeURIComponent(name)}`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] !== 'pr' || !args[1]) {
    console.error('Usage: node scripts/qa/classify-tracking-pr.mjs pr <PR_NUMBER>');
    process.exit(1);
  }
  const prNumber = Number(args[1]);
  const baseUrl = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo || !Number.isInteger(prNumber) || prNumber <= 0) {
    console.error('Missing GITHUB_TOKEN, GITHUB_REPOSITORY, or valid PR_NUMBER');
    process.exit(1);
  }

  const { data: pr } = await ghRequest(baseUrl, token, 'GET', `/repos/${repo}/pulls/${prNumber}`);
  if (pr.draft) {
    console.log(`PR #${prNumber} is draft; skipping.`);
    return;
  }

  const { items: files, complete: pagesComplete } = await fetchAllPages(baseUrl, token, `/repos/${repo}/pulls/${prNumber}/files`);
  const expectedCount = Number.isFinite(Number(pr.changed_files)) ? Number(pr.changed_files) : null;
  const filesComplete = pagesComplete && (expectedCount === null || files.length >= expectedCount);
  const prLabels = pr.labels || [];
  const result = classifyTrackingPr({ title: pr.title, labels: prLabels, files, filesComplete });
  console.log(JSON.stringify({ pr: prNumber, filesComplete, ...result }, null, 2));

  const { items: comments, complete: commentsComplete } = await fetchAllPages(baseUrl, token, `/repos/${repo}/issues/${prNumber}/comments`);
  if (!commentsComplete) throw new Error(`PR #${prNumber} comment list incomplete.`);
  const { data: me } = await ghRequest(baseUrl, token, 'GET', '/user').catch(() => ({ data: null }));
  const existingComment = comments.find(c => typeof c.body === 'string' && c.body.startsWith(`${COMMENT_MARKER}\n`) && (!me?.id || c?.user?.id === me.id));

  if (result.classification === 'non_tracking') {
    await removeLabelIfPresent(baseUrl, token, repo, prNumber, prLabels, LABEL_PURE);
    await removeLabelIfPresent(baseUrl, token, repo, prNumber, prLabels, LABEL_MIXED);
    if (existingComment?.id) {
      await ghRequest(baseUrl, token, 'DELETE', `/repos/${repo}/issues/comments/${existingComment.id}`);
    }
    return;
  }

  const targetLabel = result.classification === 'pure_tracking' ? LABEL_PURE : LABEL_MIXED;
  const oppositeLabel = result.classification === 'pure_tracking' ? LABEL_MIXED : LABEL_PURE;
  const targetColor = result.classification === 'pure_tracking' ? '0e8a16' : 'd93f0b';
  const targetDesc = result.classification === 'pure_tracking'
    ? 'Pure tracking PR routed to Jarvis analytics-self-test'
    : 'Mixed PR touching tracking and non-tracking/high-risk files';

  await removeLabelIfPresent(baseUrl, token, repo, prNumber, prLabels, oppositeLabel);
  const { items: repoLabels, complete: labelsComplete } = await fetchAllPages(baseUrl, token, `/repos/${repo}/labels`);
  if (!labelsComplete) throw new Error('Repository label list incomplete.');
  await ensureLabel(baseUrl, token, repo, repoLabels, targetLabel, targetColor, targetDesc);
  if (!prLabels.some(l => l.name === targetLabel)) {
    await ghRequest(baseUrl, token, 'POST', `/repos/${repo}/issues/${prNumber}/labels`, { labels: [targetLabel] });
  }

  const body = buildCommentBody(result, prNumber);
  if (body) {
    if (existingComment?.id) {
      await ghRequest(baseUrl, token, 'PATCH', `/repos/${repo}/issues/comments/${existingComment.id}`, { body });
    } else {
      await ghRequest(baseUrl, token, 'POST', `/repos/${repo}/issues/${prNumber}/comments`, { body });
    }
  }
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
