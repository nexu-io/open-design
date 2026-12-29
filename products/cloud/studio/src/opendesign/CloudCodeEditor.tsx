import { Suspense, lazy } from 'react';
import type { CloudCodeEditorProps } from '../../../packages/opendesign-studio/src/components/cloud/CloudToolbarButton';

const LazySourceEditor = lazy(() =>
  import('../components/editor/SourceEditor').then(module => ({ default: module.SourceEditor })),
);

const NO_PENDING_CHANGE = () => false;

export function CloudCodeEditor({
  value,
  filePath,
  readOnly,
  ariaLabel,
  className,
  onChange,
  onSave,
}: CloudCodeEditorProps) {
  return (
    <div
      className={className ? `flex-1 min-h-0 size-full overflow-hidden ${className}` : 'flex-1 min-h-0 size-full overflow-hidden'}
      dir="ltr"
      data-testid="cloud-code-editor"
    >
      <Suspense
        fallback={(
          <textarea
            className="size-full resize-none border-0 bg-transparent p-3 font-mono text-xs leading-6 outline-none"
            dir="ltr"
            spellCheck={false}
            aria-label={ariaLabel}
            value={value}
            readOnly={readOnly}
            onChange={event => onChange(event.target.value)}
            onKeyDown={event => {
              if ((event.ctrlKey || event.metaKey) && event.key === 's') {
                event.preventDefault();
                onSave();
              }
            }}
          />
        )}
      >
        <LazySourceEditor
          content={value}
          filePath={filePath}
          ariaLabel={ariaLabel}
          readOnly={readOnly}
          lineWrapping
          hasPendingChange={NO_PENDING_CHANGE}
          onChange={onChange}
          onSave={onSave}
        />
      </Suspense>
    </div>
  );
}
