import { buildProjectApiPath } from "../../utils/projectRouting";
import { useCallback, useRef } from "react";
import { useCaptionStore } from "../store";
import { useMountEffect } from "../../hooks/useMountEffect";
import { trackEvent } from "../../telemetry/client";
import type { CaptionStyle } from "../types";
import { studioWriteHeaders } from "../../utils/studioFileVersion";
import { studioApiFetch } from "../../utils/studioApiFetch";
import { registerDraftSource } from "../../utils/desktopDrafts";

interface CaptionOverrideEntry {
  wordId?: string;
  wordIndex: number;
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  activeColor?: string;
  dimColor?: string;
  opacity?: number;
  fontSize?: number;
  fontWeight?: number;
  fontFamily?: string;
}

function buildOverrides(model: {
  groupOrder: string[];
  groups: Map<string, { segmentIds: string[] }>;
  segments: Map<string, { wordId?: string; style: Partial<CaptionStyle> }>;
}): CaptionOverrideEntry[] {
  const entries: CaptionOverrideEntry[] = [];
  let globalWordIndex = 0;

  for (const groupId of model.groupOrder) {
    const group = model.groups.get(groupId);
    if (!group) continue;
    for (const segId of group.segmentIds) {
      const seg = model.segments.get(segId);
      if (seg && Object.keys(seg.style).length > 0) {
        const entry: CaptionOverrideEntry = { wordIndex: globalWordIndex };
        if (seg.wordId) entry.wordId = seg.wordId;
        const s = seg.style;
        if (s.x !== undefined) entry.x = s.x;
        if (s.y !== undefined) entry.y = s.y;
        if (s.scaleX !== undefined) entry.scale = s.scaleX;
        if (s.rotation !== undefined) entry.rotation = s.rotation;
        if (s.activeColor !== undefined) entry.activeColor = s.activeColor;
        if (s.dimColor !== undefined) entry.dimColor = s.dimColor;
        if (s.opacity !== undefined) entry.opacity = s.opacity;
        if (s.fontSize !== undefined) entry.fontSize = s.fontSize;
        if (s.fontWeight !== undefined) entry.fontWeight = s.fontWeight as number;
        if (s.fontFamily !== undefined) entry.fontFamily = s.fontFamily;
        entries.push(entry);
      }
      globalWordIndex++;
    }
  }

  return entries;
}

interface CaptionWrite {
  pid: string;
  seq: number;
  body: string;
}

interface CaptionWriteReply {
  version?: string;
  currentVersion?: string | null;
  currentContent?: string | null;
}

class CaptionConflictError extends Error {}

// A closed editor whose last write failed stays reported until another editor takes over.
let releaseFailedWrite: (() => void) | null = null;

/**
 * Auto-saves caption overrides to caption-overrides.json on every model change.
 * Also provides loadOverrides for reading existing overrides on edit mode entry.
 */
export function useCaptionSync(projectId: string | null) {
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Flag to suppress auto-save during loadOverrides
  const suppressSaveRef = useRef(false);

  // True while an edit is debounced or a PUT is in flight — guards tab close.
  const pendingRef = useRef(false);
  // Bumped on every new edit: a PUT's success may only clear the pending flag
  // when no newer edit re-armed the debounce while it was in flight.
  const editSeqRef = useRef(0);
  const inFlightRef = useRef<Promise<void> | null>(null);

  const lastWriteRef = useRef<CaptionWrite | null>(null);
  const nextWriteRef = useRef<CaptionWrite | null>(null);

  // Version this editor last loaded or saved per project; null means the file does not exist.
  const versionsRef = useRef(new Map<string, string | null>());

  const send = useCallback((write: CaptionWrite) => {
    // Overlapping writes could land in the wrong order, so only the newest one waits its turn.
    if (inFlightRef.current) {
      nextWriteRef.current = write;
      return;
    }
    lastWriteRef.current = write;
    const version = versionsRef.current.get(write.pid);
    inFlightRef.current = studioApiFetch(
      buildProjectApiPath(write.pid, `/files/${encodeURIComponent("caption-overrides.json")}`),
      {
        method: "PUT",
        headers: { "Content-Type": "text/plain", ...studioWriteHeaders(),
          // Cloud projects reject a write that does not name the version it replaces.
          ...(version ? { "If-Match": version } : { "If-None-Match": "*" }) },
        body: write.body,
      },
    )
      .then(async (res) => {
        const reply = (await res.json().catch(() => null)) as CaptionWriteReply | null;
        // The file already holds this text when only the reply to an earlier try was lost.
        const landed = res.status === 409 && reply?.currentContent === write.body;
        if (res.status === 409 && !landed) throw new CaptionConflictError();
        if (!res.ok && !landed) throw new Error(`HTTP ${res.status}`);
        const saved = landed ? reply?.currentVersion : (reply?.version ?? res.headers.get("etag"));
        if (saved) versionsRef.current.set(write.pid, saved);
        // A newer edit may have re-armed the debounce while this PUT was in
        // flight — its beforeunload/unmount flush still needs pending=true.
        if (editSeqRef.current === write.seq) pendingRef.current = false;
        const s = useCaptionStore.getState();
        if (s.syncError) s.setSyncError(null);
      })
      .catch((error: unknown) => {
        // Caption auto-save is a data-loss path: surface it to the user, not
        // just telemetry. pendingRef stays true so beforeunload still warns.
        trackEvent("studio_caption_autosave_failed", { error: String(error) });
        useCaptionStore.getState().setSyncError(
          error instanceof CaptionConflictError
            ? "Captions changed elsewhere. Reload to edit the latest version"
            : "Caption changes couldn't be saved",
        );
      })
      .finally(() => {
        inFlightRef.current = null;
        const next = nextWriteRef.current;
        nextWriteRef.current = null;
        if (next) send(next);
      });
  }, []);

  const save = useCallback(() => {
    const state = useCaptionStore.getState();
    // Note: deliberately no isEditMode guard — exiting caption mode (or any
    // path that fires the flush) must still write the last edits; the model
    // survives exit, and after a store reset it is null anyway.
    if (!state.model || !state.sourceFilePath) {
      pendingRef.current = false;
      return;
    }
    const pid = projectIdRef.current;
    if (!pid) {
      pendingRef.current = false;
      return;
    }

    send({ pid, seq: editSeqRef.current, body: JSON.stringify(buildOverrides(state.model), null, 2) });
  }, [send]);

  // Auto-save on model changes with 800ms debounce
  useMountEffect(() => {
    let prevModel = useCaptionStore.getState().model;
    let closed = false;
    releaseFailedWrite?.();
    releaseFailedWrite = null;
    const settled = async () => {
      while (inFlightRef.current) await inFlightRef.current;
    };

    const unsub = useCaptionStore.subscribe((state) => {
      if (!state.isEditMode || state.model === prevModel || !state.model) return;
      prevModel = state.model;

      // Skip save when loadOverrides just updated the model
      if (suppressSaveRef.current) {
        suppressSaveRef.current = false;
        return;
      }

      if (debounceRef.current) clearTimeout(debounceRef.current);
      pendingRef.current = true;
      editSeqRef.current++;
      debounceRef.current = setTimeout(() => {
        debounceRef.current = null;
        save();
      }, 800);
    });

    // Warn before the tab closes while an edit is unsaved.
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!pendingRef.current) return;
      // Flush best-effort, then let the browser show its confirm.
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
        save();
      }
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handleBeforeUnload);

    const unregister = registerDraftSource({
      status: () => {
        if (!pendingRef.current) return "saved";
        return inFlightRef.current || debounceRef.current ? "saving" : "unsaved";
      },
      async flush() {
        await settled();
        if (!pendingRef.current) return;
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = null;
        // The store may hold another project once this editor is closed.
        if (!closed) save();
        else if (lastWriteRef.current) send(lastWriteRef.current);
        await settled();
      },
    });

    // Let the caption error banner retry the save directly.
    useCaptionStore.getState().setRetrySave(save);

    return () => {
      unsub();
      window.removeEventListener("beforeunload", handleBeforeUnload);
      // Flush instead of discarding — clearTimeout alone drops the final edits.
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
        if (pendingRef.current) save();
      }
      closed = true;
      // The final write outlives this editor. Report it until it is saved.
      if (!pendingRef.current) unregister();
      else
        void settled().then(() => {
          if (!pendingRef.current) return unregister();
          releaseFailedWrite?.();
          releaseFailedWrite = unregister;
        });
      useCaptionStore.getState().setRetrySave(null);
    };
  });

  const loadOverrides = useCallback(async () => {
    const state = useCaptionStore.getState();
    if (!state.model || !state.sourceFilePath) return;
    const pid = projectIdRef.current;
    if (!pid) return;

    let data: { content?: string; version?: string };
    const lastWrite = lastWriteRef.current;
    try {
      const res = await studioApiFetch(
        buildProjectApiPath(pid, `/files/${encodeURIComponent("caption-overrides.json")}`),
      );
      const unwritten = () => lastWriteRef.current === lastWrite && !inFlightRef.current;
      if (res.status === 404 && unwritten()) versionsRef.current.set(pid, null);
      if (!res.ok) return; // no overrides file yet — normal
      data = await res.json();
      const version = data.version ?? res.headers.get("etag");
      // A write that started meanwhile knows a newer version than this reply.
      if (version && unwritten()) versionsRef.current.set(pid, version);
    } catch {
      return; // network failure fetching an optional file — nothing to restore
    }
    if (!data.content) return;

    try {
      const overrides: CaptionOverrideEntry[] = JSON.parse(data.content);
      if (!Array.isArray(overrides)) throw new Error("not an array");

      const model = state.model;
      const allSegIds: string[] = [];
      const segIdByWordId = new Map<string, string>();
      for (const groupId of model.groupOrder) {
        const group = model.groups.get(groupId);
        if (!group) continue;
        for (const segId of group.segmentIds) {
          allSegIds.push(segId);
          const seg = model.segments.get(segId);
          if (seg?.wordId) segIdByWordId.set(seg.wordId, segId);
        }
      }

      const newSegments = new Map(model.segments);
      for (const override of overrides) {
        const segId =
          (override.wordId ? segIdByWordId.get(override.wordId) : undefined) ??
          allSegIds[override.wordIndex];
        if (!segId) continue;
        const seg = newSegments.get(segId);
        if (!seg) continue;

        const style: Partial<CaptionStyle> = { ...seg.style };
        if (override.x !== undefined) style.x = override.x;
        if (override.y !== undefined) style.y = override.y;
        if (override.scale !== undefined) {
          style.scaleX = override.scale;
          style.scaleY = override.scale;
        }
        if (override.rotation !== undefined) style.rotation = override.rotation;
        if (override.activeColor !== undefined) style.activeColor = override.activeColor;
        if (override.dimColor !== undefined) style.dimColor = override.dimColor;
        if (override.opacity !== undefined) style.opacity = override.opacity;
        if (override.fontSize !== undefined) style.fontSize = override.fontSize;
        if (override.fontWeight !== undefined) style.fontWeight = override.fontWeight;
        if (override.fontFamily !== undefined) style.fontFamily = override.fontFamily;

        newSegments.set(segId, { ...seg, style });
      }

      suppressSaveRef.current = true;
      useCaptionStore.getState().setModel({ ...model, segments: newSegments });
    } catch {
      // File exists but is unreadable — previous edits would silently not load.
      useCaptionStore
        .getState()
        .setSyncError("caption-overrides.json is corrupt, so earlier caption edits didn't load");
    }
  }, []);

  return { save, loadOverrides };
}
