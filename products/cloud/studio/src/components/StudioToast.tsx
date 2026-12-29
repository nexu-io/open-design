import { Button } from "open-design-ui/button";
import { toastErrorMessage } from "./ui/toastErrorMessage";
import { useI18n } from "../i18n/I18n";
import { systemMessage } from "../i18n/systemMessages";
import type { AppToast } from '../utils/studioHelpers';
import { RiArrowGoBackLine, RiCheckLine, RiCloseLine, RiErrorWarningLine } from "open-design-ui/icons";
interface StudioToastProps {
  action?: AppToast['action'];
  pending?: boolean;
  message: string;
  tone?: "error" | "info";
  presentation?: "feedback";
  /** Plays the exit animation when true (owner removes the node after ~160ms). */
  leaving?: boolean;
  onDismiss?: () => void;
  singleLine?: boolean;
  status?: string;
}

export function StudioToast({ message, tone, presentation, leaving, onDismiss, singleLine, status, action, pending }: StudioToastProps) {
  const { t } = useI18n();
  const isError = tone === "error";
  const actions = action && <>
    <Button variant="plain" type="button" className="hf-toast-action" disabled={pending || leaving} aria-busy={pending} onClick={() => void action.onClick()}><RiArrowGoBackLine size={14} />{action.label}</Button>
    {onDismiss && <Button variant="plain" type="button" className="hf-toast-action" disabled={pending || leaving} aria-label={t('Dismiss notification')} onClick={onDismiss}><RiCloseLine size={14} /></Button>}
  </>;
  const icon = (
    <span className="hf-toast-badge" aria-hidden="true">
      {isError ? (
        <RiErrorWarningLine size={12} className="hf-toast-icon" aria-hidden="true" />
      ) : (
        <RiCheckLine size={12} className="hf-toast-icon" aria-hidden="true" />
      )}
    </span>
  );
  return (
    <div
      role={isError ? "alert" : "status"}
      data-toast-tone={isError ? "error" : "info"}
      className={`pointer-events-none max-w-full motion-reduce:animate-none ${leaving ? "hf-toast-exit" : "hf-toast-enter"}`}
    >
      {isError && presentation !== "feedback" ? <div className="hf-toast-surface flex max-w-[min(420px,calc(100vw-48px))] items-center gap-2.5">
        {icon}
        <span className="min-w-0 leading-5 [overflow-wrap:anywhere]">{systemMessage(toastErrorMessage(message), t)}</span>
        {actions || (onDismiss && <Button variant="plain" type="button" className="hf-toast-action" aria-label={t('Dismiss error')} onClick={onDismiss}><RiCloseLine size={14} /></Button>)}
      </div> : <div className={`hf-toast-surface overflow-hidden ${isError ? "max-w-[min(560px,calc(100vw-48px))]" : "max-w-[min(420px,calc(100vw-48px))]"}`}>
        <div className="hf-toast-row">
          {icon}
          <span className={singleLine ? "block min-w-0 truncate leading-5" : isError ? "min-w-0 leading-5 [overflow-wrap:anywhere]" : "line-clamp-3 leading-5 [overflow-wrap:anywhere]"} title={systemMessage(message, t)}>{systemMessage(message, t)}</span>
          {status && <span className="shrink-0 leading-5 opacity-70">
            {status === 'Reconnecting…' ? <>
              <span className="sr-only">{t(status)}</span>
              <span aria-hidden="true">{t(status).replace(/(?:…|\.{3})$/, '')}<span className="hf-toast-progress-dots"><span>.</span><span>.</span><span>.</span></span></span>
            </> : t(status)}
          </span>}
          {actions}
        </div>
      </div>}
    </div>
  );
}

export function toastSurface(isError: boolean): string {
  return `border shadow-popover bg-raised ${isError ? "border-danger/40" : "border-border"}`;
}
