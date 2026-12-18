import { Button } from 'open-design-ui/button';
import type { DesignMcpToken } from '@open-design/contracts';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import actions from '../../collab/CloudActions.module.css';
import { useI18n } from '../../i18n';
import { DesignCloudApiError, type DesignCloudClient } from '../../providers/design-cloud-client';
import { mcpCopy } from './mcp-copy';
import styles from './CloudMcp.module.css';

interface Props {
  client: DesignCloudClient;
  projectId: string;
  writable: boolean;
}

export function CloudMcp(props: Props) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return <>
    <Button type="button" size="xs" variant="ghost" title={mcpCopy[locale][0]}
      aria-label={mcpCopy[locale][0]} aria-haspopup="dialog" onClick={() => setOpen(true)}>MCP</Button>
    {open && createPortal(<Manager {...props} close={close} />, document.body)}
  </>;
}

// Unmount the entire dialog on close or account change, including the one-time reveal.
function Manager({ client, projectId, writable, close }: Props & { close(): void }) {
  const { locale, t } = useI18n();
  const [title, info, read, write, restricted, once, revoke, revoked, expired, failed] = mcpCopy[locale];
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController>();
  const [tokens, setTokens] = useState<DesignMcpToken[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [secret, setSecret] = useState('');
  const [copied, setCopied] = useState(false);
  const [refresh, reload] = useState(0);

  useEffect(() => {
    const node = dialog.current!;
    if (!node.open) node.showModal();
    const controller = new AbortController();
    request.current = controller;
    const hide = () => { controller.abort(); close(); };
    window.addEventListener('pagehide', hide);
    setBusy(true);
    setError('');
    void client.listMcpTokens(projectId, controller.signal).then(result => {
      if (!controller.signal.aborted) setTokens(result.tokens);
    }, () => {
      if (!controller.signal.aborted) setError(failed);
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => {
      window.removeEventListener('pagehide', hide);
      controller.abort();
    };
  }, [client, projectId, refresh, failed, close]);

  async function update(credentialId?: string) {
    const signal = request.current?.signal;
    if (busy || !signal || signal.aborted) return;
    setBusy(true);
    setSecret('');
    setCopied(false);
    setError('');
    try {
      if (credentialId) {
        const { token } = await client.revokeMcpToken(projectId, credentialId, signal);
        if (!signal.aborted) setTokens(items => items.map(row => row.credentialId === credentialId ? token : row));
      } else {
        const { token, bearer } = await client.createMcpToken(projectId,
          editing && writable ? ['project.read', 'project.write'] : ['project.read'], signal);
        if (signal.aborted) return;
        setTokens(items => [token, ...items]);
        setSecret(bearer);
        setEditing(false);
      }
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof DesignCloudApiError && (cause.code === 'INSUFFICIENT_SCOPE' ||
        (cause.code === 'FORBIDDEN' && editing && !credentialId))
        ? restricted : failed);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  const format = (date: string) => new Date(date).toLocaleString(locale);
  return <dialog ref={dialog} className={`${actions.dialog} ${styles.manager} ph-no-capture`}
    aria-labelledby={heading} onCancel={close} onClose={close}>
    <div className={styles.row}>
      <h2 id={heading}>{title}</h2>
      <button className={actions.action} onClick={close}>{t('common.close')}</button>
    </div>
    <p>{info}</p>
    <div className={styles.config}>
      <strong>Streamable HTTP</strong>
      <code dir="ltr">{location.origin}/mcp</code>
      <code dir="ltr">Authorization: Bearer &lt;PAT&gt;</code>
    </div>
    {!writable && <p role="status">{restricted}</p>}
    {secret ? <section className={styles.config}>
      <strong>{once}</strong>
      <code dir="ltr" translate="no">{secret}</code>
      <button className={actions.action} onClick={async () => {
        try { await navigator.clipboard.writeText(secret); setCopied(true); }
        catch { setError(failed); }
      }}>{t(copied ? 'fileViewer.copied' : 'fileViewer.copy')}</button>
    </section> : <div className={styles.row}>
      <select aria-label={title} value={editing && writable ? 'write' : 'read'}
        disabled={busy} onChange={e => setEditing(e.target.value === 'write')}>
        <option value="read">{read}</option>
        <option value="write" disabled={!writable}>{write}</option>
      </select>
      <button className={actions.action} data-prominent="true" disabled={busy || !!error}
        onClick={() => void update()}>{t('common.create')}</button>
    </div>}
    {error && <p role="alert">{error} <button className={actions.action} disabled={busy}
      onClick={() => reload(n => n + 1)}>{t('ds.refresh')}</button></p>}
    {busy && <p role="status">{t('common.loading')}</p>}
    {tokens.map(token => <article key={token.credentialId}>
      <div className={styles.row}>
        <strong>{token.scopes.length === 2 ? write : read}</strong>
        {token.revokedAt ? <span>{revoked} · {format(token.revokedAt)}</span>
          : Date.parse(token.expiresAt) <= Date.now() ? <span>{expired}</span>
          : <button className={actions.action} disabled={busy}
              onClick={() => void update(token.credentialId)}>{revoke}</button>}
      </div>
      <code dir="ltr">{token.credentialId}</code>
      <div>{format(token.createdAt)} → {format(token.expiresAt)}</div>
    </article>)}
  </dialog>;
}
