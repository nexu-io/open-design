import { CloudError } from '../../contracts/errors.ts';

// Only wrap synchronous DOM walks. A failed read from storage or a remote asset is not a source error.
export function readCompositionTree<T>(walk: () => T): T {
  try {
    return walk();
  } catch (cause) {
    if (cause instanceof RangeError) {
      throw new CloudError('INVALID_ARGUMENT', 'The project HTML is nested too deeply. Reduce the nesting and try again.', { cause });
    }
    if (cause instanceof TypeError) {
      throw new CloudError('INVALID_ARGUMENT', 'Cannot read composition HTML. Check the root element in index.html and its linked compositions.', { cause });
    }
    throw cause;
  }
}
