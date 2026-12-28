import { Button } from 'open-design-ui/button';
import RiArrowRightUpLine from 'open-design-ui/icons/arrow-right-up-line';
import { safeAuthorizationUrl, type LoginError } from '../../../../../../packages/opentv-shared/account-login.ts';
import { useAppStore } from '../../store/useAppStore';

const messages: Record<LoginError | 'starting' | 'pending', [string, string]> = {
  starting: ['正在连接 OpenDesign…', 'Connecting to OpenDesign…'],
  pending: ['登录中，请在浏览器中确认授权。', 'Signing in. Confirm access in your browser.'],
  cancelled: ['已取消登录。', 'Sign-in cancelled.'],
  timeout: ['登录超时，请重新登录。', 'Sign-in timed out. Please try again.'],
  network_error: ['无法连接登录服务，请检查网络或代理设置。', 'Cannot reach the sign-in service. Check your network or proxy.'],
  browser_open_error: ['无法打开浏览器，请重试并手动打开授权链接。', 'Browser unavailable. Retry and open the link manually.'],
  credential_persist_error: ['无法保存登录信息，请检查系统钥匙串或文件写入权限。', 'Could not save credentials. Check keychain or file permissions.'],
  vela_binary_missing: ['登录组件缺失或无法运行，请重新安装 @powerformer/vela-cli。', 'Sign-in connector missing or unavailable. Reinstall @powerformer/vela-cli.'],
  invalid_authorization_url: ['授权链接无效，请更新登录组件后重试。', 'Invalid sign-in link. Update the connector and try again.'],
  invalid_state: ['授权已失效，请重新登录。', 'Authorization is no longer valid. Please sign in again.'],
  runtime: ['登录未完成，请检查登录组件后重试。', 'Sign-in incomplete. Check the connector and try again.'],
};

export function LoginNotice() {
  const notice = useAppStore(s => s.loginNotice);
  const account = useAppStore(s => s.accountStatus);
  const zh = useAppStore(s => s.locale === 'zh-CN');
  const cancel = useAppStore(s => s.cancelLogin);
  const retry = useAppStore(s => s.retryLogin);
  const dismiss = useAppStore(s => s.dismissLoginNotice);
  if (!notice) return null;
  const pending = notice === 'pending';
  const url = pending ? safeAuthorizationUrl(account?.authUrl) : undefined;
  const invalid = pending && account?.authUrl && !url;
  return (
    <section className="otv-login-notice" data-testid="login-notice" data-state={notice} aria-live="polite">
      <strong>OpenDesign</strong>
      <div role="status">
        {invalid
          ? (zh ? '授权链接无效，请重新开始登录。' : 'Invalid authorization link. Restart sign-in.')
          : (messages[notice] ?? messages.runtime)[zh ? 0 : 1]}
      </div>
      {url && (
        <div>
          {account?.browserOpenFailed
            ? (zh ? '浏览器未自动打开。' : 'Browser did not open. ')
            : (zh ? '没有弹出授权页？' : 'No sign-in page? ')}
          <a href={url} target="_blank" rel="noopener noreferrer" data-testid="login-manual">
            {zh ? '手动打开' : 'Open manually'} <RiArrowRightUpLine size={13} aria-hidden="true" />
          </a>
        </div>
      )}
      {notice !== 'starting' && (
        <div className="otv-login-actions">
          <Button size="sm" variant="ghost" disabled={pending && !account?.loginId}
            data-testid="login-cancel" onClick={() => pending ? void cancel() : dismiss()}>
            {pending ? (zh ? '取消登录' : 'Cancel sign-in') : (zh ? '关闭' : 'Dismiss')}
          </Button>
          <Button size="sm" variant="secondary" data-testid="login-retry"
            onClick={() => pending && account?.loginId ? void cancel(true) : void retry()}>
            {pending ? (zh ? '重新开始登录' : 'Restart sign-in') : (zh ? '重试' : 'Retry')}
          </Button>
        </div>
      )}
    </section>
  );
}
