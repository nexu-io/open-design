import { useState, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../../store/useI18n';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { focusComposerExample } from '../common/composerMotion';
import type { useExampleReplacement } from '../common/useExampleReplacement';
import { PillRail } from '../home/PillRail';

interface StoryExamplesProps {
  draft: { storyTitle: string; storyText: string };
  storyRef: RefObject<HTMLTextAreaElement | null>;
  example: ReturnType<typeof useExampleReplacement>;
  busy: boolean;
}

export function StoryExamples({ draft, storyRef, example, busy }: StoryExamplesProps) {
  const { app, remake: { studio: t } } = useI18n();
  type Demo = (typeof t.demos)[number];
  const [preview, setPreview] = useState<{ draft: StoryExamplesProps['draft']; demo: Demo } | null>(null);

  function apply(demo: Demo) {
    example.apply({ title: demo.title, text: demo.text });
    setPreview(null);
    focusComposerExample(storyRef.current, true);
  }

  return (
    <>
      <ConfirmDialog
        open={preview?.draft === draft && !busy}
        title={t.previewExample}
        description={t.replaceStoryHint}
        details={<div style={{ maxHeight: '45vh', overflowY: 'auto', whiteSpace: 'pre-wrap' }}>
          <strong>{preview?.demo.title}</strong><p>{preview?.demo.text}</p>
        </div>}
        confirmLabel={t.useExample}
        confirmVariant="primary"
        cancelLabel={app.cancel}
        closeLabel={app.close}
        testId="adapt-example-preview"
        finalFocusRef={storyRef}
        onCancel={() => setPreview(null)}
        onConfirm={() => { if (preview?.draft === draft) apply(preview.demo); }}
      />
      <PillRail>
        <span className="adp-note">{t.example}</span>
        {t.demos.map(demo => {
          const selected = draft.storyTitle === demo.title && draft.storyText === demo.text;
          return (
            <Button
              key={demo.title}
              type="button"
              variant="plain"
              className={`otv-composer-query-pill${selected ? ' active' : ''}`}
              aria-pressed={selected}
              disabled={busy}
              onClick={() => {
                if (example.canInsert) apply(demo);
                else setPreview({ draft, demo });
              }}
            >
              <span>{demo.label}</span>
            </Button>
          );
        })}
      </PillRail>
    </>
  );
}
