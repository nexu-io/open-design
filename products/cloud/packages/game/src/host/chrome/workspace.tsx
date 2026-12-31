import { createContext, useContext, type ReactNode } from "react";
import { Button } from "open-design-ui/button";
import { useI18n } from "../../../../../studio/src/i18n/I18n";
import type { WorkspaceChrome } from "../../../../../studio/src/motion/WorkspaceChromeContext";
import { RiArrowLeftLine } from "open-design-ui/icons";

type GameChrome = Pick<WorkspaceChrome, "openAccountSettings" | "openSubscriptionSettings">;
const Context = createContext<GameChrome | null>(null);
export const GameChromeProvider = Context.Provider;

export function useOptionalWorkspaceChrome() {
  return useContext(Context);
}

export function WorkspaceBack({ fallback, inline = false, onBack }: {
  fallback: () => void;
  inline?: boolean;
  onBack?: () => void;
}) {
  const { t } = useI18n();
  const back = () => {
    onBack?.();
    fallback();
  };
  const button = (
    <Button variant="ghost" type="button" className="om-studio-back" size="sm" onClick={back}
      aria-label={t("Back")} title={t("Back")} icon={<RiArrowLeftLine size={16} />} />
  );
  return inline ? button : <div className="om-page-back-row">{button}</div>;
}

// Mounted routes request Game mode. Keep the composer if the workspace briefly
// falls back to Create, without loading the standalone grid or its global CSS.
export function CreationHome({ composer }: { composer: ReactNode }) {
  return composer;
}

// The Game host shares the Agent composer but has no Studio media history.
export function useMediaThreads() {
  return { active: undefined };
}

export function mediaAgentInstructions(_thread: unknown, _jobs: unknown, base?: string) {
  return base;
}
