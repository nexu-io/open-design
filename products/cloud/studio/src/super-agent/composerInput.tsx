import { LEGACY_STORAGE_NAMESPACE } from '../../../shared/product-identity';
import type { ComposerPromptEditorProps } from './ComposerPromptEditor';

export const COMPOSER_FRAGMENT_MIME = `application/x-${LEGACY_STORAGE_NAMESPACE}-mention-fragment+json`;

export function extractClipboardFiles(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) return [];
  if (clipboardData.files && clipboardData.files.length > 0) {
    return Array.from(clipboardData.files);
  }
  const files: File[] = [];
  if (clipboardData.items) {
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
  }
  return files;
}

// Both the native input and Lexical use the same placeholder, keyboard hints and accessible name.
export function composerInput({ ariaLabel, placeholder, example, disabled, mentionMenuOpen }: ComposerPromptEditorProps, isEmpty: boolean) {
  const prefix = example?.placeholderPrefix ? example.placeholderPrefix + ' ' : '';
  const exampleBody = example?.placeholderText ?? example?.text;
  const exampleLabel = example ? prefix + exampleBody : undefined;
  const visibleExample = isEmpty && !disabled ? example : undefined;
  const tabExample = mentionMenuOpen ? undefined : visibleExample;

  return {
    attributes: {
      className: 'om-sa-composer-editor',
      'aria-label': ariaLabel,
      'aria-multiline': true,
      'aria-disabled': disabled || undefined,
      'aria-keyshortcuts': tabExample ? 'Tab' : undefined,
      'aria-description': visibleExample ? (tabExample ? `${exampleLabel} ${tabExample.hint}` : exampleLabel) : undefined,
      'data-placeholder': exampleLabel ?? placeholder,
      spellCheck: true,
    } as const,
    placeholder: (
      <div className="om-sa-composer-placeholder" aria-hidden="true">
        {visibleExample ? (
          <>
            <span className="om-sa-example-text">{exampleLabel}</span>
            {tabExample && (
              <span className="om-sa-example-hint">
                {tabExample.hint.split(/(\bTab\b)/).map((part, index) =>
                  part === 'Tab' ? <kbd className="ui-kbd" key={index}>{part}</kbd> : part
                )}
              </span>
            )}
          </>
        ) : placeholder}
      </div>
    ),
  };
}
