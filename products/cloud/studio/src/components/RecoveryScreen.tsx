import { useId, type ReactNode } from 'react';
import { ErrorNotice } from './ui/ErrorNotice';
import { DiagnosticExport, useDiagnosticExportAvailable } from '../motion/DiagnosticExport';

/** Shared recovery surface for failed startup and a crashed editor. */
export function RecoveryScreen({ title, message, children, feedback, diagnostics, fullscreen = false }: {
  title: string; message: string; children: ReactNode; feedback?: ReactNode; diagnostics?: ReactNode; fullscreen?: boolean;
}) {
  const id = useId();
  const showDiagnostics = useDiagnosticExportAvailable();
  return <section className="om-recovery-screen" data-fullscreen={fullscreen} aria-labelledby={id}>
    <div className="om-recovery-surface"><div className="om-recovery-content">
      <span className="motion-loading-mark om-recovery-mark" aria-hidden="true" />
      <h1 className="om-title" id={id}>{title}</h1>
      <ErrorNotice message={message} />
      <div className="om-recovery-actions">{children}</div>
      {showDiagnostics && <div className="om-recovery-diagnostics">{diagnostics ?? <DiagnosticExport />}</div>}
      {feedback && <div className="om-recovery-feedback">{feedback}</div>}
    </div></div>
  </section>;
}
