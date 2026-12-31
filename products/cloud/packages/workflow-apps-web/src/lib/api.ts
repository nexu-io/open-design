import {
  workflowAppsStandaloneApiPath,
  type CloneVariantsInput,
  type CreateWorkflowAppBatchInput,
  type DramaAdCostEstimate,
  type WorkflowAppBootstrapInfo,
  type WorkflowAppDefinition,
  type WorkflowAppModelOption,
  type WorkflowAppQueueScope,
  type WorkflowAppRunMode,
  type WorkflowAppRunRecord,
} from '@open-design/workflow-apps-contracts';

export class ApiAuthError extends Error {
  constructor(message = 'Authentication required') {
    super(message);
    this.name = 'ApiAuthError';
  }
}

export function createWorkflowAppsClient(getWorkspaceId: () => string | undefined) {
  async function request<T>(suffix: string, init?: RequestInit): Promise<T> {
    const wsId = getWorkspaceId();
    const response = await fetch(workflowAppsStandaloneApiPath(suffix), {
      credentials: 'include',
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(wsId ? { 'x-workspace-id': wsId } : {}),
        ...(init?.headers as Record<string, string> | undefined),
      },
    });
    if (response.status === 401) {
      throw new ApiAuthError();
    }
    const data = (await response.json().catch(() => {
      // fail-open: error responses may carry empty or non-JSON bodies.
      return {};
    })) as Record<string, unknown>;
    if (!response.ok) {
      throw new Error(typeof data.error === 'string' ? data.error : `Request failed (HTTP ${response.status})`);
    }
    return data as T;
  }

  return {
    async listApps(): Promise<WorkflowAppDefinition[]> {
      const res = await request<{ apps: WorkflowAppDefinition[] }>('');
      return res.apps ?? [];
    },
    async getBootstrap(slug: string): Promise<WorkflowAppBootstrapInfo> {
      const res = await request<{ bootstrap: WorkflowAppBootstrapInfo }>(`/${encodeURIComponent(slug)}/bootstrap`);
      return res.bootstrap;
    },
    async listModels(slug: string): Promise<WorkflowAppModelOption[]> {
      const res = await request<{ models: WorkflowAppModelOption[] }>(`/${encodeURIComponent(slug)}/models`);
      return res.models ?? [];
    },
    async estimate(slug: string, input: { modelPresetId?: string; mode: WorkflowAppRunMode; count: number }): Promise<DramaAdCostEstimate> {
      const res = await request<{ estimate: DramaAdCostEstimate }>(`/${encodeURIComponent(slug)}/estimate`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return res.estimate;
    },
    async listRuns(slug: string, opts?: { limit?: number; scope?: WorkflowAppQueueScope }): Promise<WorkflowAppRunRecord[]> {
      const params = new URLSearchParams();
      if (opts?.limit) params.set('limit', String(opts.limit));
      if (opts?.scope) params.set('scope', opts.scope);
      const qs = params.toString();
      const res = await request<{ runs: WorkflowAppRunRecord[] }>(`/${encodeURIComponent(slug)}/runs${qs ? `?${qs}` : ''}`);
      return res.runs ?? [];
    },
    async submitBatch(slug: string, body: CreateWorkflowAppBatchInput): Promise<WorkflowAppRunRecord[]> {
      const res = await request<{ runs: WorkflowAppRunRecord[] }>(`/${encodeURIComponent(slug)}/runs`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return res.runs ?? [];
    },
    async approveBatch(slug: string, runIds: readonly string[]): Promise<WorkflowAppRunRecord[]> {
      const res = await request<{ runs: WorkflowAppRunRecord[] }>(`/${encodeURIComponent(slug)}/runs/approve-batch`, {
        method: 'POST',
        body: JSON.stringify({ runIds }),
      });
      return res.runs ?? [];
    },
    async confirmRun(slug: string, runId: string, feedback?: string): Promise<WorkflowAppRunRecord> {
      const res = await request<{ run: WorkflowAppRunRecord }>(
        `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/confirm`,
        { method: 'POST', body: JSON.stringify({ feedback }) },
      );
      return res.run;
    },
    async rerollCast(slug: string, runId: string, feedback?: string): Promise<WorkflowAppRunRecord> {
      const res = await request<{ run: WorkflowAppRunRecord }>(
        `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/reroll-cast`,
        { method: 'POST', body: JSON.stringify({ feedback }) },
      );
      return res.run;
    },
    async rerollShot(
      slug: string,
      runId: string,
      shotIndex: number,
      retryAllFailed = false,
      videoModel?: string,
    ): Promise<WorkflowAppRunRecord> {
      const res = await request<{ run: WorkflowAppRunRecord }>(
        `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/shots/${shotIndex}/reroll`,
        { method: 'POST', body: JSON.stringify({ retryAllFailed, ...(videoModel ? { videoModel } : {}) }) },
      );
      return res.run;
    },
    async retryStitch(slug: string, runId: string): Promise<WorkflowAppRunRecord> {
      const res = await request<{ run: WorkflowAppRunRecord }>(
        `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/retry-stitch`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      return res.run;
    },
    async cloneVariants(slug: string, runId: string, input: CloneVariantsInput): Promise<WorkflowAppRunRecord[]> {
      const res = await request<{ runs: WorkflowAppRunRecord[] }>(
        `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/clone`,
        { method: 'POST', body: JSON.stringify(input) },
      );
      return res.runs ?? [];
    },
    async cancelRun(slug: string, runId: string): Promise<WorkflowAppRunRecord> {
      const res = await request<{ run: WorkflowAppRunRecord }>(
        `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/cancel`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      return res.run;
    },
    artifactUrl(slug: string, runId: string, slot: string, download = false, cacheBust?: string | number): string {
      const base = workflowAppsStandaloneApiPath(
        `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(slot)}`,
      );
      const params = new URLSearchParams();
      if (download) params.set('download', '1');
      if (cacheBust !== undefined) params.set('v', String(cacheBust));
      const qs = params.toString();
      return qs ? `${base}?${qs}` : base;
    },
    exportZipUrl(slug: string, runId: string, includes: readonly string[]): string {
      const base = workflowAppsStandaloneApiPath(
        `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/export.zip`,
      );
      return includes.length > 0 ? `${base}?include=${encodeURIComponent(includes.join(','))}` : base;
    },
  };
}
