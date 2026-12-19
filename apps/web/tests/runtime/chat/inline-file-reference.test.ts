import { describe, expect, it } from 'vitest';
import { matchInlineFileReference } from '../../../src/runtime/chat/inline-file-reference';

describe('matchInlineFileReference', () => {
  const files = new Set(['z/index.html', 'assets/old-index.html', 'a/index.html', 'src/README']);

  it('accepts a project-relative prefix and extensionless file names', () => {
    expect(matchInlineFileReference('./src/README', files)).toEqual(['src/README']);
    expect(matchInlineFileReference('README', files)).toEqual(['src/README']);
  });

  it('returns basename candidates in path order, ignoring partial names', () => {
    expect(matchInlineFileReference('index.html', files)).toEqual(['a/index.html', 'z/index.html']);
  });

  it.each(['./index.html', '../index.html', '/a/index.html', 'b/index.html', 'Index.html'])(
    'leaves %s unresolved when it does not identify a matching file',
    (reference) => {
      expect(matchInlineFileReference(reference, files)).toEqual([]);
    },
  );

  it('matches literal file names containing URL punctuation', () => {
    expect(matchInlineFileReference('mock%20#page.html', new Set(['draft/mock%20#page.html'])))
      .toEqual(['draft/mock%20#page.html']);
  });
});
