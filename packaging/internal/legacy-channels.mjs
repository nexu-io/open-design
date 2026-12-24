// origin/main 10d14120, packages/release/src/index.ts. Exact channels also
// include arbitrary 1–12 character lowercase alphanumeric names except local.
export const legacyChannels = ['stable', 'beta', 'prerelease', 'preview', 'pr10109', 'nightly', 'next', 'qa2']
  .map(channel => ({
    channel,
    product: channel === 'stable' ? 'Open Design' : 'Open Design ' + channel[0].toUpperCase() + channel.slice(1),
    id: 'io.open-design.desktop' + (channel === 'stable' ? '' : '.' + channel),
    uninstall: 'Open Design-release-' + channel + '-win',
  }));
