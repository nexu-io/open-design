// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { TRACKING_RUNTIME_CONFIG_ELEMENT_ID } from '../../../shared/tracking-runtime-config';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import {
  classifyEditorSaveErrorCode,
  extractEditorSaveStatusCode,
  markEditorSaveFailureReported,
  reportEditorSaveFailed,
  wasEditorSaveFailureReported,
} from './editorStability';
import * as tracertClient from './tracertClient';

describe('editorStability telemetry (OPEND-8241)', () => {
  afterEach(() => {
    document.getElementById(TRACKING_RUNTIME_CONFIG_ELEMENT_ID)?.remove();
    vi.restoreAllMocks();
    setCachedCloudDisklessMode(null);
  });

  it('splits ordinary editor_save_failed Lens events from confirmed editor_draft_lost P0 signals', () => {
    setCachedCloudDisklessMode(true);
    const captureSpy = vi.spyOn(tracertClient, 'captureTracertEvent').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));

    const config = document.createElement('script');
    config.id = TRACKING_RUNTIME_CONFIG_ELEMENT_ID;
    config.type = 'application/json';
    config.textContent = JSON.stringify({ enabled: true, appCommit: '0C80728' });
    document.head.append(config);

    // Ordinary save failure -> Lens event only, never increments single-event P0 counter.
    reportEditorSaveFailed({
      studio: 'motion',
      saveMode: 'autosave',
      statusCode: 503,
      unsavedChangesLost: false,
    });
    expect(captureSpy).toHaveBeenLastCalledWith(
      'editor_save_failed',
      {
        studio: 'motion',
        save_mode: 'autosave',
        error_code: 'SERVER_ERROR',
        status_code: 503,
        unsaved_changes_lost: false,
        client_build_sha: '0c80728',
        stability_module: 'work_load',
      },
      expect.any(Object),
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    // Confirmed lost draft -> Lens event with unsaved_changes_lost=true AND P0 stability beacon.
    reportEditorSaveFailed({
      studio: 'design',
      saveMode: 'manual',
      statusCode: 409,
      errorCode: 'CONFLICT',
      unsavedChangesLost: true,
    });
    expect(captureSpy).toHaveBeenLastCalledWith(
      'editor_save_failed',
      {
        studio: 'design',
        save_mode: 'manual',
        error_code: 'CONFLICT',
        status_code: 409,
        unsaved_changes_lost: true,
        client_build_sha: '0c80728',
        stability_module: 'work_load',
      },
      expect.any(Object),
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenLastCalledWith(
      '/cloud-api/tracking/stability-signal',
      expect.objectContaining({
        method: 'POST',
        credentials: 'omit', referrerPolicy: 'no-referrer',
        keepalive: true,
        body: JSON.stringify({ signal: 'editor_draft_lost', context: {
          studio: 'design', save_mode: 'manual', error_code: 'CONFLICT',
          status_code: 409, unsaved_changes_lost: true, client_build_sha: '0c80728',
        } }),
      }),
    );
  });

  it('never forwards free text, malformed status, nested causes or invalid build metadata', () => {
    setCachedCloudDisklessMode(true);
    const config = document.createElement('script');
    config.id = TRACKING_RUNTIME_CONFIG_ELEMENT_ID;
    config.type = 'application/json';
    config.textContent = JSON.stringify({ enabled: true, appCommit: 'user-abcd123@example.org' });
    document.head.append(config);
    const capture = vi.spyOn(tracertClient, 'captureTracertEvent').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const error = new Error('private draft');
    error.cause = { cause: error, status: 600, token: 'private' };
    const input = { studio: 'motion', saveMode: 'autosave', error, errorCode: 'user@example.org',
      unsavedChangesLost: true } as const;
    reportEditorSaveFailed(input);
    const context = { studio: 'motion', save_mode: 'autosave', error_code: 'UNKNOWN',
      status_code: null, unsaved_changes_lost: true, client_build_sha: null };
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({ signal: 'editor_draft_lost', context });
    expect(capture.mock.calls[0]?.[1]).toEqual({ ...context, stability_module: 'work_load' });
    for (const invalid of [{ studio: 'private' }, { saveMode: 'private' }, { unsavedChangesLost: 'true' },
      { error: new Error('network', { cause: new DOMException('cancelled', 'AbortError') }) }]) {
      reportEditorSaveFailed({ ...input, ...invalid } as typeof input);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(capture.mock.calls)).not.toContain('private');
  });

  it('deduplicates reported errors and extracts nested status codes safely', () => {
    const rootCause = Object.assign(new Error('upstream down'), { status: 503 });
    const wrapped = new Error('save failed', { cause: rootCause });
    expect(extractEditorSaveStatusCode(wrapped)).toBe(503);
    expect(classifyEditorSaveErrorCode(503, 'NOT_ALLOWLISTED', wrapped)).toBe('SERVER_ERROR');
    expect(wasEditorSaveFailureReported(wrapped)).toBe(false);
    markEditorSaveFailureReported(wrapped);
    expect(wasEditorSaveFailureReported(wrapped)).toBe(true);
  });
});
