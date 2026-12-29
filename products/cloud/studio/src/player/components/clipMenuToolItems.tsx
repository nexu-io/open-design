import {
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuGroupLabel,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubTrigger,
} from "open-design-ui/context-menu";
import { useI18n } from "../../i18n/I18n";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { HF_AUDIO_FX_ATTR } from "@hyperframes/core/audio-fx";
import { HF_COLOR_GRADING_ATTR } from "@hyperframes/core/color-grading";
import type { TimelineElement } from "../store/playerStore";
import { useTimelineEditContextOptional } from "../../contexts/TimelineEditContext";
import { useCropPresetBarStore } from "../../components/editor/cropPresetStore";
import { useStudioPortalContainer } from "../../components/ui/PortalContainer";
import {
  CHARACTER_CHOICES,
  LOOK_CHOICES,
  VOICE_CHOICES,
  activeLook,
  activeVoicePreset,
  chainWithVoicePreset,
  lookAttrValue,
  type ClipToolChoice,
} from "./clipToolAttrs";
import { useClipToolState } from "./useClipToolState";

export type ClipMenuToolGroup = "time" | "sound" | "picture";

interface ClipMenuToolItemsProps {
  group: ClipMenuToolGroup;
  element: TimelineElement;
  currentTime: number;
  onClose: () => void;
}

const NONE_VALUE = "__none__";
const HOVER_PREVIEW_DELAY_MS = 80;

interface HoverPreview {
  apply: (id: string | null) => void;
  clear: () => void;
}

function useHoverPreview(preview: HoverPreview | undefined) {
  const previewRef = useRef(preview);
  previewRef.current = preview;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRef = useRef(false);

  const cancelTimer = () => {
    if (timerRef.current === null) return;
    clearTimeout(timerRef.current);
    timerRef.current = null;
  };
  const end = () => {
    cancelTimer();
    if (!activeRef.current) return;
    activeRef.current = false;
    previewRef.current?.clear();
  };
  const settle = () => {
    cancelTimer();
    activeRef.current = false;
  };
  const start = (id: string | null) => {
    if (!previewRef.current) return;
    cancelTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      activeRef.current = true;
      previewRef.current?.apply(id);
    }, HOVER_PREVIEW_DELAY_MS);
  };

  useEffect(() => end, []);
  return { start, end, settle };
}

interface ChoiceSection {
  heading?: string;
  choices: readonly ClipToolChoice[];
}

function ChoiceSubmenu({
  label,
  sections,
  activeId,
  onPick,
  preview,
}: {
  label: string;
  sections: readonly ChoiceSection[];
  activeId: string | null;
  onPick: (id: string | null) => void;
  preview?: HoverPreview;
}) {
  const { t } = useI18n();
  const portalContainer = useStudioPortalContainer();
  const [open, setOpen] = useState(false);
  const hover = useHoverPreview(preview);
  const suppressInitialFocusRef = useRef(false);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      suppressInitialFocusRef.current = false;
      hover.end();
    }
    setOpen(nextOpen);
  };

  const openFromClick = (event: MouseEvent) => {
    // Base UI's useListNavigation only auto-focuses the first option on virtual/keyboard
    // clicks (`detail === 0`), not real pointer clicks (`detail >= 1`). Setting the guard
    // only for `detail === 0` avoids leaving it stale after a pointer click.
    if (event.detail === 0) {
      suppressInitialFocusRef.current = true;
    }
    setOpen(true);
  };

  const choiceRow = (id: string | null, text: string) => (
    <ContextMenuRadioItem
      key={id ?? "none"}
      value={id ?? NONE_VALUE}
      closeOnClick={false}
      onClick={() => {
        hover.settle();
        onPick(id);
      }}
      onMouseEnter={() => hover.start(id)}
      onFocus={(event) => {
        // Base UI's useListNavigation auto-focuses the first option ("None") on
        // click/keyboard submenu open; ignore that one programmatic focus so
        // opening the submenu never triggers a spurious live preview or overrides
        // an active pointer hover.
        if (
          id === null &&
          suppressInitialFocusRef.current &&
          document.activeElement === event.currentTarget
        ) {
          suppressInitialFocusRef.current = false;
          return;
        }
        if (id !== null) suppressInitialFocusRef.current = false;
        hover.start(id);
      }}
    >
      {t(text)}
    </ContextMenuRadioItem>
  );

  return (
    <ContextMenuSub open={open} onOpenChange={handleOpenChange}>
      <ContextMenuSubTrigger
        onClick={openFromClick}
        onKeyDown={(event) => {
          if (event.key !== "ArrowRight") return;
          suppressInitialFocusRef.current = true;
        }}
      >
        <span>{label}</span>
      </ContextMenuSubTrigger>
      <ContextMenuContent
        density="compact"
        aria-label={label}
        container={portalContainer}
        positionMethod="fixed"
        collisionPadding={8}
        positionerClassName="z-200"
        className="hf-od-floating-surface min-w-42 shadow-dropdown"
        onMouseLeave={() => hover.end()}
      >
        <ContextMenuRadioGroup value={activeId ?? NONE_VALUE}>
          {choiceRow(null, "None")}
          {sections.map((section, index) =>
            section.heading ? (
              <ContextMenuGroup key={section.heading}>
                <ContextMenuSeparator />
                <ContextMenuGroupLabel className="text-step-10 uppercase tracking-wide">
                  {t(section.heading)}
                </ContextMenuGroupLabel>
                {section.choices.map((choice) => choiceRow(choice.id, choice.label))}
              </ContextMenuGroup>
            ) : (
              <div key={index}>
                {section.choices.map((choice) => choiceRow(choice.id, choice.label))}
              </div>
            ),
          )}
        </ContextMenuRadioGroup>
      </ContextMenuContent>
    </ContextMenuSub>
  );
}

const VOICE_SECTIONS: readonly ChoiceSection[] = [
  { choices: VOICE_CHOICES },
  { heading: "Character", choices: CHARACTER_CHOICES },
];
const LOOK_SECTIONS: readonly ChoiceSection[] = [{ choices: LOOK_CHOICES }];

function isPictureClip(tag: string): boolean {
  return tag === "video" || tag === "img";
}

function FreezeFrameItem({ element, currentTime, onClose }: Omit<ClipMenuToolItemsProps, "group">) {
  const { t } = useI18n();
  const { onFreezeFrame } = useTimelineEditContextOptional();
  if (!onFreezeFrame || element.tag.trim().toLowerCase() !== "video") return null;
  const inside = currentTime > element.start && currentTime < element.start + element.duration;
  return (
    <ContextMenuItem
      disabled={!inside}
      closeOnClick={false}
      onClick={() => {
        void onFreezeFrame(element, currentTime);
        onClose();
      }}
    >
      <span>{inside ? t("Freeze frame") : t("Freeze frame (move playhead inside clip)")}</span>
    </ContextMenuItem>
  );
}

/** Freeze (time), Voice (sound), Look and Crop (picture). */
export function ClipMenuToolItems(props: ClipMenuToolItemsProps) {
  if (props.group === "time") return <FreezeFrameItem {...props} />;
  return <ClipMenuAttributeItems {...props} />;
}

function ClipMenuAttributeItems({ group, element, onClose }: ClipMenuToolItemsProps) {
  const { t } = useI18n();
  const { onSetElementAttributeQuiet, onSetElementAttributeLive, onRevertElementAttributeLive } =
    useTimelineEditContextOptional();
  const state = useClipToolState(element);
  const openCropBar = useCropPresetBarStore((s) => s.open);
  if (!onSetElementAttributeQuiet) return null;

  const write = (attr: string, value: string | null, label: string) => {
    void onSetElementAttributeQuiet(element, attr, value, label);
    onClose();
  };

  if (group === "sound") {
    if (!state.hasSound) return null;
    return (
      <ChoiceSubmenu
        label={t("Voice")}
        sections={VOICE_SECTIONS}
        activeId={activeVoicePreset(state.fxChain)}
        onPick={(id) =>
          write(HF_AUDIO_FX_ATTR, chainWithVoicePreset(state.fxChain, id), "Voice preset")
        }
      />
    );
  }

  if (!isPictureClip(state.tag)) return null;
  const lookPreview =
    onSetElementAttributeLive && onRevertElementAttributeLive
      ? {
          apply: (id: string | null) =>
            onSetElementAttributeLive(element, HF_COLOR_GRADING_ATTR, lookAttrValue(id)),
          clear: () => onRevertElementAttributeLive(element, HF_COLOR_GRADING_ATTR),
        }
      : undefined;
  return (
    <>
      <ChoiceSubmenu
        label={t("Look")}
        sections={LOOK_SECTIONS}
        activeId={activeLook(state.colorGrading)}
        onPick={(id) => write(HF_COLOR_GRADING_ATTR, lookAttrValue(id), "Look")}
        preview={lookPreview}
      />
      <ContextMenuItem
        closeOnClick={false}
        onClick={() => {
          openCropBar({ hfId: element.hfId, id: element.domId ?? element.id });
          onClose();
        }}
      >
        <span>{t("Crop")}</span>
      </ContextMenuItem>
    </>
  );
}
