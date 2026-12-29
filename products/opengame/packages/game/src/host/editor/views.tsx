import { useContext, useImperativeHandle, type Ref } from "react";
import type { MotionProjectArtifactHandle } from "../../../../../studio/src/super-agent/MotionProjectArtifactView";
import type { WebBrowserHandle } from "../../../../../studio/src/motion/WebBrowser";
import { EditorFeedback } from "./feedback";
import { Button } from "open-design-ui/button";
import type { SuperAgentArtifact } from "../../../../../shared/super-agent";
import { useGameHost } from "../context";
import { externalPage } from "./preview";

export function CodeViewer({ content }: { content: string }) {
  return <pre className="om-design-code-pre"><code>{content}</code></pre>;
}

type Project = {
  projectId?: string;
  onNotify?: (message: string, tone?: "info" | "error") => void;
};

function ProjectLink({ kind, projectId, onNotify }: Project & { kind: "motion" | "design" }) {
  const { route, signal, i18n } = useGameHost();
  const { t } = i18n.useI18n();
  if (!projectId) return <span role="status">{t("Preview unavailable")}</span>;
  const open = () => {
    void route.openProject(kind, projectId).catch(() => {
      if (!signal.aborted) onNotify?.(t("Could not open project"), "error");
    });
  };
  return (
    <Button size="sm" type="button" onClick={open}>
      {kind === "motion" ? t("Open in Motion Studio") : t("Open in Design Studio")}
    </Button>
  );
}

// The shared showcase only renders this resume link in Motion mode.
export function MotionEditorLink() {
  return null;
}

export function DesignProjectEditor(props: Project) {
  return <ProjectLink {...props} kind="design" />;
}

export default function OpenDesignStudioSurface(props: Project) {
  return <ProjectLink {...props} kind="design" />;
}

export function MotionProjectArtifactView({ artifact, onNotify, ref }: Pick<Project, "onNotify"> & {
  artifact: SuperAgentArtifact;
  ref?: Ref<MotionProjectArtifactHandle>;
}) {
  const { signal, i18n } = useGameHost();
  const { t } = i18n.useI18n();
  useImperativeHandle(ref, () => {
    const unavailable = () => { if (!signal.aborted) onNotify?.(t("Preview unavailable"), "error"); };
    return {
      attachSelection: unavailable,
      openFile: unavailable,
      attachConsoleErrors: unavailable,
      captureFrame: async () => unavailable(),
    };
  }, [signal, t, onNotify]);
  return <ProjectLink kind="motion" projectId={artifact.projectId} onNotify={onNotify} />;
}

export function WebBrowser({ url, ref }: { url: string; ref?: Ref<WebBrowserHandle> }) {
  const { signal, i18n } = useGameHost();
  const { t } = i18n.useI18n();
  const notify = useContext(EditorFeedback);
  const href = externalPage(url);
  useImperativeHandle(ref, (): WebBrowserHandle => {
    const error = t("Preview unavailable");
    const fail = () => { throw new Error(error); };
    const unavailable = () => { if (!signal.aborted) notify?.(); };
    return {
      async command(action) {
        // These three toolbar handlers do not await the result. Other commands
        // catch rejection and own their error message or navigation fallback.
        if (action !== "back" && action !== "forward" && action !== "reload") return fail();
        unavailable();
        return { error, url: href ?? "", title: "", loading: false, canGoBack: false, canGoForward: false };
      },
      clearConsole: async () => unavailable(),
      screenshot: async () => fail(),
      inspectAt: async () => fail(),
      getViewport: fail,
      getRenderedImage: () => null,
    };
  }, [signal, t, notify, href]);
  return href
    ? <a className="ui-text-link" href={href} target="_blank" rel="noopener noreferrer">{t("Open external")}</a>
    : <span role="status">{t("Preview unavailable")}</span>;
}

export function ScaledPreviewThumb({ title }: { title: string }) {
  const { t } = useGameHost().i18n.useI18n();
  return <span aria-label={title}>{t("Preview unavailable")}</span>;
}
