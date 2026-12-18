// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../src/i18n';
import { CloudSpeakerNotes } from '../../../src/components/cloud/CloudSpeakerNotes';
import type { DesignCloudClient } from '../../../src/providers/design-cloud-client';
import type { DesignCloudProjectController } from '../../../src/providers/design-cloud-controller';

describe('CloudSpeakerNotes (PRD 3.3 deck speaker notes)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('loads embedded speaker notes, switches slides, and saves updated HTML snapshot', async () => {
    const html = `<!doctype html><html><body>
      <section class="slide">Slide 1</section>
      <section class="slide">Slide 2</section>
      <script type="application/json" id="speaker-notes">["Intro talking point","Demo cue"]</script>
    </body></html>`;

    const client = {
      readProjectFileText: vi.fn(async () => html),
    } as unknown as DesignCloudClient;
    const saveSnapshot = vi.fn(async () => ({ applied: true }));
    const controller = { saveSnapshot } as unknown as DesignCloudProjectController;

    render(
      <I18nProvider initial="zh-CN">
        <CloudSpeakerNotes
          client={client}
          controller={controller}
          projectId="p-deck"
          filePath="index.html"
          headRevision="1"
          readOnly={false}
        />
      </I18nProvider>,
    );

    const textarea = await screen.findByDisplayValue('Intro talking point') as HTMLTextAreaElement;
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(textarea.value).toBe('Demo cue');

    fireEvent.change(textarea, { target: { value: 'Updated slide 2 cue' } });
    fireEvent.click(screen.getByRole('button', { name: '保存备注' }));

    await waitFor(() => expect(saveSnapshot).toHaveBeenCalledTimes(1));
    const payload = (saveSnapshot.mock.calls[0] as unknown as [{ puts: Array<{ path: string; content: string }> }])[0];
    expect(payload.puts[0]?.path).toBe('index.html');
    expect(payload.puts[0]?.content).toContain('Updated slide 2 cue');
    expect(payload.puts[0]?.content).toContain('Intro talking point');
  });
});
