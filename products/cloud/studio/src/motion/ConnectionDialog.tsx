import { Button } from "open-design-ui/button";
import { Input } from "open-design-ui/input";
import { Modal } from "open-design-ui/modal";
import { useMvpEditor } from "./StudioHost";
import { useI18n } from '../i18n/I18n';
import { useExternalAgentSetupAvailable } from '../utils/cloudFeatures';
import { useEffect, useRef, type ComponentProps } from 'react';
import { mountConnection } from '../../../web/connect';
import connectionPage from '../../../web/connect.html?raw';
import { TemplateLibraryDialog } from './TemplateLibraryOverlay';
import { AgentConnectionDialog } from './AgentConnectionDialog';
import { reportTemplateEvent } from './editorTracking';
import { RiCloseLine } from "open-design-ui/icons";

type Props = ComponentProps<typeof TemplateLibraryDialog> & { section?: 'setup' | 'templates' };

/** The original integration page lives inside one modal; Studio stays mounted beneath it. */
export function ConnectionDialog(props: Props) {
  const mvp = useMvpEditor();
  const externalAgentSetup = useExternalAgentSetupAvailable();
  if (props.section === 'setup') return props.open ? <AgentConnectionDialog onClose={props.onClose} returnFocus={props.returnFocus} /> : null;
  return mvp || !externalAgentSetup || props.section === 'templates' ? <TemplateLibraryDialog {...props} /> : <LegacyConnectionDialog {...props} />;
}

function LegacyConnectionDialog(props: Props) {
  if (!props.open) return null;
  return <LegacyConnectionDialogContent {...props} />;
}

function LegacyConnectionDialogContent(props: Props) {
  const { t, locale } = useI18n();
  const mvp = useMvpEditor();
  const root = useRef<HTMLDivElement>(null);
  const controller = useRef<ReturnType<typeof mountConnection> | null>(null);
  const callbacks = useRef(props); callbacks.current = props;
  useEffect(() => {
    const container = root.current;
    if (!container) return;
    // Own this static fragment once. Workspace polling must not replace its live gallery DOM.
    container.innerHTML = connectionPage;
    const mounted = mountConnection(container, {
      t, locale,
      initialHost: new URLSearchParams(location.search).get('host'),
      close: () => { if (!callbacks.current.busy) callbacks.current.onClose(); },
      useTemplate: id => { if (!callbacks.current.busy && !callbacks.current.openingDisabled) callbacks.current.onOpen(id); },
      onTemplateEvent: event => reportTemplateEvent(event, callbacks.current.projectId),
    });
    if (mvp) {
      // Keep the shared gallery controller, previews and attribution links.
      // Only the integration/marketing sections are absent from the editor MVP.
      container.querySelectorAll<HTMLElement>('.connect-header, .connect-main > :not(#templates)').forEach(section => {
        section.hidden = true;
        section.inert = true;
      });
    }
    controller.current = mounted;
    mounted.resume();
    if (callbacks.current.section === 'templates') mounted.showTemplates();
    return () => { mounted.suspend(); mounted.destroy(); controller.current = null; };
  }, [mvp]);
  useEffect(() => { controller.current?.setLanguage(locale, t); }, [locale, t, mvp]);
  useEffect(() => {
    const returnFocus = props.returnFocus ?? document.activeElement;
    if (props.section === 'templates') controller.current?.showTemplates();
    return () => {
      if (returnFocus instanceof HTMLElement && returnFocus.isConnected && !returnFocus.matches(':disabled')) {
        returnFocus.focus({ preventScroll: true });
      }
    };
  }, [props.section, props.returnFocus]);
  const title = t(mvp ? "Template library" : "MCP connection · Templates");
  return (
    <Modal
      open
      title={title}
      footer={null}
      className="om-od-modal-shell"
      onOpenChange={open => { if (!open && !props.busy) props.onClose(); }}
    >
      <div
        className="connection-dialog static! m-0! flex! flex-col!"
        onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }}
      >
        <div className="connection-dialog-bar">
          <h2 id="connection-dialog-title">{title}</h2>
          <div className="connection-dialog-tools">
            <Input id="template-search" className="connection-search" type="search" maxLength={200} placeholder={t("Search templates, creators, styles…")} aria-label={t("Search templates")} />
            <Button variant="plain" id="connection-templates" className="ui-button ui-button--ghost ui-button--sm" onClick={() => controller.current?.showTemplates()}>{t("View all templates")}</Button>
          </div>
          <Button variant="plain" id="close-connections" className="ui-button ui-button--ghost ui-button--icon" aria-label={t(mvp ? "Close template library" : "Close MCP connection")} disabled={props.busy} onClick={props.onClose}><RiCloseLine className="motion-icon" /></Button>
        </div>
        {props.error ? <p className="connect-error" role="alert">{t(props.error)}</p> : props.busy && <p className="connect-progress" role="status"><span className="connect-progress-spinner" aria-hidden="true" />{t('Preparing editable project…')}</p>}
        <div id="connection-root" ref={root} />
      </div>
    </Modal>
  );
}
