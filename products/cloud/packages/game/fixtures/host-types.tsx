import { bindGameHost, getGameHost, isCurrentGameHost } from "../src/host/binding";
import { GameHostProvider, useGameHost } from "../src/host/context";
import type { GameHost } from "../src/host/types";

type GameEvents = { preview: { id: string } };
const languages = [{ locale: "en", label: "English" }, { locale: "de", label: "Deutsch" }] as const;

// Compile with the same strict function checks as the actual workspace.
export function bindConcreteHost(host: GameHost<GameEvents, typeof languages>) {
  const release = bindGameHost(host);
  if (isCurrentGameHost(host)) void getGameHost().tracking.flush();
  host.tracking.send("preview", { id: "test" });
  // @ts-expect-error The shared binding has no knowledge of the event schema.
  getGameHost().tracking.send("unknown", {});
  release();
  return <GameHostProvider value={host}><Label /></GameHostProvider>;
}

function Label() {
  return useGameHost().i18n.useI18n().t("Game");
}
