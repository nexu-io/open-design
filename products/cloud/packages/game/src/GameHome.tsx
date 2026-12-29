import { useLeaveGuard, useRouteDocumentTitle } from "@opendesignai/shell-sdk/react";
import { Button } from "open-design-ui/button";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router";
import { createVisitorFeedSeed } from "../../../studio/src/motion/game/visitorFeedSeed";
import { ComposerHandoff, createComposerHandoff } from "../../../studio/src/super-agent/ComposerHandoff";
import { ComposerPromptEditor } from "../../../studio/src/super-agent/ComposerPromptEditor";
import { useGameHost } from "./host/context";
import { gameAccount } from "./host/account";
import { useWorkspaceIntent, useGameSessionRetry, useIsKnownCloudGuest } from "./host/account/runtime";
import { shellCatalog } from "./host/api/models";
import { useI18n } from "./host/i18n";
import type { GameFeedback } from "./GameWorkspace";
import "./home.css";

const Feedback = lazy(() => import("./GameHomeFeedback").catch(() => ({
  // A failed download must leave the editor usable even when offline.
  default: ({ message }: { message: string }) => <span role="alert">{message}</span>,
})));

type Workspace = typeof import("./GameWorkspace");
type Props = { feedback: GameFeedback; load: () => Promise<Workspace> };

type Opened = { workspace: Workspace; handoff: ReturnType<typeof createComposerHandoff>; version: number };

export function GameHome({ feedback, load }: Props) {
  const account = gameAccount();
  const version = useSyncExternalStore(account.subscribe, account.workspaceVersion);
  const [opened, setOpened] = useState<Opened>();
  if (!opened) return <HomeComposer key={version} version={version} load={load} show={setOpened} />;
  const { GameWorkspace } = opened.workspace;
  return (
    <ComposerHandoff.Provider value={opened.version === version ? opened.handoff : null}>
      <GameWorkspace feedback={feedback} />
    </ComposerHandoff.Provider>
  );
}

function HomeComposer({ load, show, version }: Pick<Props, "load"> & {
  version: number;
  show: (opened: Opened) => void;
}) {
  const [handoff] = useState(createComposerHandoff);
  const guest = useIsKnownCloudGuest();
  const sessionRetry = useGameSessionRetry();
  const resume = useWorkspaceIntent();
  const { signal, storage, models } = useGameHost();
  const { t } = useI18n();
  const { pathname, search } = useLocation();
  const [notice, setNotice] = useState<{ message: string }>();
  const draft = useRef("");
  const [composing, setComposing] = useState(false);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [model, setModel] = useState("");
  const dirty = useSyncExternalStore(storage.subscribeChanges, storage.hasChanges);
  useRouteDocumentTitle(t("Game Studio"));
  useLeaveGuard(dirty ? t("Saving…") : null, {
    async onLeave() {
      try { await storage.flush({ retryFailed: true }); }
      catch (error) {
        if (!signal.aborted) setNotice({ message: t("Could not save. Try again.") });
        throw error;
      }
    },
  });
  useEffect(() => {
    createVisitorFeedSeed();
    let current = 0;
    const refresh = async () => {
      const revision = ++current;
      const catalog = await shellCatalog(models, revision > 1);
      if (revision !== current || signal.aborted) return;
      setModel(catalog?.status === "ready" ? catalog.models.find(m => m.enabled && m.kind === "text")?.label ?? "" : "");
    };
    void refresh();
    const off = models?.on("catalogChanged", refresh);
    return () => { current++; off?.(); };
  }, [models, signal]);

  useEffect(() => {
    if (resume || pathname !== "/" || search) setLoading(true);
  }, [resume, pathname, search]);
  useEffect(() => {
    if (!loading || composing) return;
    let active = true;
    setNotice(undefined);
    void load().then(module => {
      if (active && !signal.aborted) show({ workspace: module, handoff, version });
    }, () => {
      if (!active || signal.aborted) return;
      handoff.submit = null;
      handoff.attach = false;
      setLoading(false);
      setNotice({ message: t("Could not load games") });
    });
    return () => { active = false; };
  }, [load, show, loading, composing, signal, handoff, version, t]);

  const submit = () => {
    const text = draft.current;
    if (sessionRetry || composing || loading || !text.trim()) return;
    handoff.submission = gameAccount().captureChatSubmission();
    handoff.submit = text;
    setLoading(true);
  };
  return (
    <main className="om-super-agent" data-game-home="">
      <section>
        <h1>{t("Build games. Turn play into pay.")}</h1>
        <div className="om-sa-composer" onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}>
          <ComposerHandoff.Provider value={handoff}>
            <ComposerPromptEditor ariaLabel={t("Message Super Agent")}
              placeholder={t("Describe the game you want to make")}
              onChange={({ text }) => {
                draft.current = text;
                setReady(!!text.trim());
                if (text !== handoff.submit) handoff.submit = null;
              }}
              onTriggerChange={trigger => { if (trigger?.active) setLoading(true); }}
              onRestoreMentions={() => setLoading(true)}
              onPasteFiles={files => { handoff.submission ??= gameAccount().captureChatSubmission(); handoff.files.push(...files); setLoading(true); }}
              onSubmit={submit} />
          </ComposerHandoff.Provider>
          <div className="game-home-actions">
            <Button className="om-button" variant="plain" onClick={() => {
              handoff.attach = true;
              setLoading(true);
            }}>{t("Attach workspace resources")}</Button>
            <Button className="om-button" variant="plain" title={model || undefined} onClick={() => setLoading(true)}>
              {t("More options")}
            </Button>
            <Button className="om-button" variant="plain" data-primary=""
              disabled={sessionRetry ? sessionRetry.pending : !ready || loading}
              onClick={sessionRetry ? sessionRetry.retry : submit}>
              {sessionRetry ? t("Retry") : guest ? t("Sign in to send") : t("Send")}
            </Button>
          </div>
        </div>
        <Button className="om-button" variant="plain" onClick={() => setLoading(true)}>{loading ? t("Loading…") : t("Explore")}</Button>
        {notice && <Suspense fallback={null}><Feedback message={notice.message} /></Suspense>}
      </section>
    </main>
  );
}
