// Declare intent before observing any result, including on an unavailable host.
export function expected({ fixture, mutations, smoke, releases }) {
  const rows = [];
  const add = (name, flow, ...features) => rows.push({
    id: 'windows.' + name, suite: 'journey', platform: 'win32-x64', flow, axes: { scenario: name }, features,
  });
  if (releases) {
    add('beta2-signature', 'install', 'install');
    add('beta2-install', 'install', 'install');
    add('beta2-upgrade', 'update', 'update');
    add('beta3-signature', 'install', 'install');
    add('beta3-install', 'install', 'install');
    add('beta3-launch', 'native', 'launch');
    add('beta3-uninstall', 'uninstall', 'uninstall');
    add('beta3-cleanup', 'uninstall', 'protocol');
    add('beta3-reinstall', 'install', 'uninstall');
    add('beta3-wake', 'native', 'links');
    add('beta3-remove', 'uninstall', 'uninstall');
    return rows;
  }
  add('install-cjk', 'install', 'install', 'launch');
  add('first-launch', 'native', 'launch', 'offline');
  add('browser-login', 'login', 'browser');
  add('project', 'project', 'windows');
  add('draft', 'project', 'draft');
  add('generate', 'generate', 'generate');
  add('download', 'download', 'download');
  add('save-as', 'download', 'save');
  add('second-window', 'native', 'new', 'windows');
  add('reconnect', 'recover', 'offline');
  add('reauth', 'account', 'expiry', 'switch');
  add('running-install', 'update', 'update');
  add('quit', 'quit', 'quit');
  add('restart', 'quit', 'uninstall');
  add('resume', 'project', 'resume', 'draft');
  add('close', 'quit', 'close');
  add('file-lock', 'uninstall', 'transactions');
  add('uninstall', 'uninstall', 'uninstall');
  add('cleanup', 'uninstall', 'uninstall');
  add('reinstall', 'install', 'uninstall');
  add('wake', 'native', 'protocol', 'links');
  add('final-remove', 'uninstall', 'uninstall');
  if (fixture) {
    add('previous', 'install', 'protocol');
    add('running-upgrade', 'update', 'update');
    add('rollback', 'update', 'transactions', 'offline');
    add('upgrade', 'update', 'update');
    add('remove-handler', 'uninstall', 'protocol');
    add('register-again', 'install', 'protocol');
    add('shell-wake', 'native', 'links');
    add('shell-quit', 'quit', 'quit');
    if (mutations) add('mutations', 'native', 'protocol');
    add('fixture-cleanup', 'uninstall', 'uninstall');
  }
  if (smoke) add('nsis-retry', 'install', 'transactions', 'offline');
  add('cjk-temp', 'install', 'launch');
  return rows;
}
