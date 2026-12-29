export const credentialsEn = {
  credentialStore: {
    win32: 'Cannot read saved credentials. Sign back in to Windows with the same user account and retry.',
    darwin: 'Cannot read saved credentials. Unlock your login keychain in Keychain Access and retry.',
    linux: 'Cannot read saved credentials. Unlock your keyring or enable GNOME Keyring or KWallet and retry.',
  },
  keyUnreadable: 'Cannot read the saved API key for this provider. Re-enter the key and save.',
  reenterKey: 'Re-enter key',
};

export const credentialsZh = {
  credentialStore: {
    win32: '无法读取已保存的凭据。请使用原来的 Windows 用户账号重新登录系统，然后重试。',
    darwin: '无法读取已保存的凭据。请在“钥匙串访问”中解锁登录钥匙串，然后重试。',
    linux: '无法读取已保存的凭据。请解锁系统密钥环，或启用 GNOME Keyring 或 KWallet 后重试。',
  },
  keyUnreadable: '无法读取此供应商已保存的 API Key。请重新填写并保存。',
  reenterKey: '需重填 Key',
};
