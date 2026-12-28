import { isFullHtmlDocument, parseHTMLContent } from '@hyperframes/core/compiler/html-document';
import { EXCLUDED_TAGS, walkCompositionDescendants } from '@hyperframes/parsers/hf-ids';
import { createHfIdOperations } from './hf-id-operations.ts';

export { createHfIdAllocator } from './hf-id-operations.ts';
export const { ensureHfIds, stampHfIdsInPlace } = createHfIdOperations(
  { isFullHtmlDocument, parseHTMLContent },
  { EXCLUDED_TAGS, walkCompositionDescendants },
);
