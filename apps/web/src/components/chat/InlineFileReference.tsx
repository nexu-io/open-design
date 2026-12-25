import { Button, Dialog, DialogBody, DialogFooter, DialogTitle } from '@open-design/components';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { useT } from '../../i18n';
import { matchInlineFileReference } from '../../runtime/chat/inline-file-reference';
import type { RenderMarkdownOptions } from '../../runtime/markdown';
import styles from './InlineFileReference.module.css';

export function useInlineFileReferenceRenderer(
  projectFileNames: ReadonlySet<string> | undefined,
  onOpenFile: ((path: string) => void) | undefined,
): RenderMarkdownOptions['renderInlineCode'] {
  return useMemo(() => {
    if (!projectFileNames?.size || !onOpenFile) return undefined;
    return (value, code) => {
      const paths = matchInlineFileReference(value, projectFileNames);
      return paths.length > 0 ? (
        <InlineFileReference
          key={`${paths.length > 1 ? 'multiple' : 'single'}:${value}`}
          value={value}
          paths={paths}
          onOpenFile={onOpenFile}
        >
          {code}
        </InlineFileReference>
      ) : null;
    };
  }, [projectFileNames, onOpenFile]);
}

function InlineFileReference({
  value,
  paths,
  onOpenFile,
  children,
}: {
  value: string;
  paths: string[];
  onOpenFile: (path: string) => void;
  children: ReactNode;
}) {
  const t = useT();
  const titleId = useId();
  const label = t('chat.openFile', { name: value });
  const [showChoices, setShowChoices] = useState(false);
  const [firstPath] = paths;
  const ambiguous = paths.length > 1;
  const close = () => setShowChoices(false);

  return (
    <>
      <Button
        variant="ghost"
        className={styles.reference}
        aria-label={label}
        aria-haspopup={ambiguous ? 'dialog' : undefined}
        onClick={() => {
          if (ambiguous) setShowChoices(true);
          else if (firstPath) onOpenFile(firstPath);
        }}
      >
        {children}
      </Button>
      {showChoices && ambiguous && (
        <Dialog ariaLabelledBy={titleId} onClose={close} closeOnEscape inertBackground>
          <DialogTitle id={titleId}>{label}</DialogTitle>
          <DialogBody className={styles.choices}>
            {paths.map((path) => (
              <Button
                key={path}
                variant="ghost"
                className={styles.choice}
                onClick={() => {
                  close();
                  onOpenFile(path);
                }}
              >
                <bdi dir="ltr">{path}</bdi>
              </Button>
            ))}
          </DialogBody>
          <DialogFooter>
            <Button onClick={close}>{t('common.cancel')}</Button>
          </DialogFooter>
        </Dialog>
      )}
    </>
  );
}
