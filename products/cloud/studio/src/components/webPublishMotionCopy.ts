type TranslateFn = (key: string) => string;

export function webPublishNotifyMessage(
  kind: 'stop' | 'copied' | 'ready_to_copy' | 'resume' | 'update',
  isMotion: boolean,
  t: TranslateFn,
): string {
  switch (kind) {
    case 'stop':
      return isMotion ? t('Project preview link disabled') : t('Share link disabled');
    case 'copied':
      return isMotion ? t('Project preview published and link copied') : t('Deployed and copied share link');
    case 'ready_to_copy':
      return isMotion ? t('Project preview published. Copy the link below.') : t('Published — click Copy share link');
    case 'resume':
      return isMotion ? t('Previous snapshot restored on the same link') : t('Share link reopened');
    case 'update':
      return isMotion ? t('Project preview updated on the same link') : t('Cloud preview link updated');
  }
}

export function webPublishLinkAccessDescription(
  isMotion: boolean,
  isStopped: boolean,
  isPublished: boolean,
  t: TranslateFn,
): string {
  if (!isMotion) return t('Recipients can view and play this live preview — not your conversation or code.');
  if (isStopped) {
    return t('Link disabled. Reopening restores the previously published snapshot on the same link. Publishing a new link uses your current saved project with a new address.');
  }
  if (isPublished) {
    return t('Read-only preview of the published project snapshot. Viewers cannot edit. Updating keeps this link.');
  }
  return t('Publishes a read-only browser preview of your current saved project. Viewers cannot edit it.');
}

export function webPublishSignedOutDescription(isMotion: boolean, t: TranslateFn): string {
  return isMotion
    ? t('Sign in to OpenDesign to publish a read-only browser preview of your current saved project.')
    : t('Sign in with your OpenDesign account to deploy this interactive preview and generate a shareable cloud link.');
}

export function webPublishActionLabel(
  kind: 'update' | 'resume' | 'publish',
  isMotion: boolean,
  t: TranslateFn,
): string {
  if (kind === 'update') return isMotion ? t('Update preview link') : t('Update live link');
  if (kind === 'resume') return isMotion ? t('Reopen previous snapshot') : t('Reopen share link');
  return isMotion ? t('Publish project preview & copy link') : t('Deploy & copy link');
}
