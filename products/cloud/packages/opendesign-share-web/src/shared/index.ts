export * from './share-viewer-bridge';
export * from './share-viewer-bridge-contract.gen';
export * from './share-viewer-bridge-palette.gen';
export * from './share-comment-content';

export type SharePageFact =
  | {
      kind: 'comment_result';
      requestId: string;
      result: { status: 'success'; commentId: string } | { status: 'failure'; errorCode: string };
    }
  | { kind: string; [key: string]: unknown };
