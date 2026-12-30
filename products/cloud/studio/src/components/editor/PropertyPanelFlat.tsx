import { HF_COLOR_GRADING_PRESETS } from "@hyperframes/core/color-grading";
import { useMvpEditor } from "../../motion/StudioHost";
import { useI18n } from "../../i18n/I18n";
import { scopedElementKey } from "../../hooks/gsapKeyframeCacheHelpers";
import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { DesignPanelInputProvider } from "../../contexts/DesignPanelInputContext";
import { slugifyDesignInput } from "../../utils/designInputTracking";
import { isTextEditableSelection } from "./domEditing";
import type { PropertyPanelFlatProps } from "./propertyPanelFlatProps";
import { useLinkedSpeedCommit, withLinkedPlaybackRate } from "./linkedSpeedEdits";
import { formatPxMetricValue } from "./propertyPanelHelpers";
import { audioFxSummary } from "./audioFxSummary";
import { resolveAudioGroups } from "@hyperframes/core/audio-groups";
import { usePanelHiddenToggle } from "./usePanelHiddenToggle";
import { PropertyPanelFlatHeader } from "./PropertyPanelFlatHeader";
import { PropertyPanelFlatFooter } from "./PropertyPanelFlatFooter";
import { PropertyLabel } from "./PropertyLabel";
import { PropertyPanelUnavailableState } from "./PropertyPanelUnavailableState";
import { closedGroupHeader, isSelectionHidden } from "./propertyPanelFlatClosedGroup";
import { FlatGroupHeader } from "./propertyPanelFlatPrimitives";
import { FlatTextSection } from "./propertyPanelFlatTextSection";
import { FlatOpacitySlider, FlatStyleSection } from "./propertyPanelFlatStyleSections";
import { FlatLayoutSection } from "./propertyPanelFlatLayoutSection";
import { FlatMotionSection, motionSectionLabel } from "./propertyPanelFlatMotionSection";
import { AudioFxGroup } from "./propertyPanelAudioFxGroup.js";
import { useVolumeAutomation } from "./useVolumeAutomation";
import { useAudioFxRevealSection } from "./useAudioFxRevealSection";
import { FlatMediaSection } from "./propertyPanelFlatMediaSection";
import { deriveElementTiming } from "./propertyPanelFlatTimingDerivation";
import { createGsapLivePreview } from "./gsapLivePreview";
import { formatTextFieldPreview } from "./propertyPanelSections";
import { useColorGradingController } from "./useColorGradingController";
import { usePlayerStore } from "../../player";
import { isFocusedEaseRequestCurrent } from "../../player/store/keyframeSlice";
import {
  FlatColorGradingAccessory,
  FlatColorGradingSection,
} from "./propertyPanelFlatColorGradingSection";
import {
  activeColorGradingEffectCount,
  FlatEffectsAccessory,
  FlatEffectsSection,
} from "./propertyPanelFlatEffectsSection";
import {
  deriveMediaOverlayPlacement,
  FlatOverlaysSection,
} from "./propertyPanelFlatOverlaysSection";
import {
  EMPTY_GSAP_EFFECT_HANDLERS,
  type FlatGroupDescriptor,
} from "./propertyPanelFlatDescriptors";
import { isAudioDomElement } from "../../utils/timelineInspector";

/** The flat inspector shell with one shared open-group state. */
// fallow-ignore-next-line complexity
export function PropertyPanelFlat({
  captionControls,
  element,
  styles,
  sections,
  sourceLabel,
  gsapAnimations = [],
  gsapBorderRadius,
  fontAssets = [],
  showEditableSections,
  selectedElementHidden,
  selectedElementId,
  clipboardCopied,
  onCopyElementInfo,
  projectId,
  assets,
  previewIframeRef,
  onClearSelection,
  onUngroup,
  onSetStyle,
  onPreviewStyle,
  onSetAttribute,
  onSetAttributes,
  onSetAttributeLive,
  onPreviewAttribute = onSetAttributeLive,
  onSetAttributeQuiet,
  onApplyColorGradingScope,
  onSetText,
  onSetTextFieldStyle,
  onPreviewTextFieldStyle,
  onAddTextField,
  onRemoveTextField,
  onAskAgent,
  onToggleElementHidden,
  onAutoGroupCarveSources,
  onImportAssets,
  onAddMediaOverlay,
  onImportFonts,
  recordingState,
  recordingDuration,
  onToggleRecording,
  displayX,
  displayY,
  displayW,
  displayH,
  displayR,
  manualOffsetEditingDisabled,
  manualSizeEditingDisabled,
  manualRotationEditingDisabled,
  commitManualOffset,
  commitManualSize,
  commitManualRotation,
  gsapAnimId,
  navKeyframes,
  currentTime,
  animIdForProp,
  gsapRuntimeValues,
  // The flat path derives timing consistently with its Motion section.
  elStart: _elStart,
  elDuration: _elDuration,
  onCommitAnimatedProperty,
  onCommitAnimatedProperties,
  onSeekToTime,
  onRemoveKeyframe,
  onConvertToKeyframes,
  gsapMultipleTimelines,
  gsapUnsupportedTimelinePattern,
  onUpdateGsapProperty,
  onUpdateGsapMeta,
  onDeleteGsapAnimation,
  onAddGsapProperty,
  onRemoveGsapProperty,
  onUpdateGsapFromProperty,
  onAddGsapFromProperty,
  onRemoveGsapFromProperty,
  onAddGsapAnimation,
  onSetArcPath,
  onUpdateArcSegment,
  onUnroll,
  onUpdateKeyframeEase,
  onUpdateSegmentEase,
  onSetAllKeyframeEases,
  ...forwardedProps
}: PropertyPanelFlatProps) {
  const { t } = useI18n();
  const mvp = useMvpEditor();
  // PropertyPanel keys this component by selection, so the default is per element.
  const [openGroupId, setOpenGroupId] = useState<string>(() =>
    isTextEditableSelection(element)
      ? "text"
      : showEditableSections
        ? "style"
        : sections.media
          ? "media"
          : // An `<hf-audio-group>` has no style, no layout and no media — its
            // chain is the only reason to select one. Without this the fallback
            // landed on "layout", a section a bus does not render, so opening the
            // rack on a group produced a panel with everything collapsed.
            sections.audioFx
            ? "audio-fx"
            : "layout",
  );

  // Tracks which group(s) are actively transitioning this toggle cycle, so
  // their header/body gets the fast entrance animation (hf-flat-group-enter)
  // and no one else's does. Deliberately NOT derived from remounting alone:
  // FlatGroupHeader instances are keyed by group id and React normally
  // preserves them across re-renders, but toggling a non-adjacent group still
  // shifts the untouched collapsed siblings between the before/after-open
  // slices below, and Chromium restarts a CSS animation on that kind of
  // position shift even though nothing about the sibling actually changed.
  // Gating on these ids (cleared shortly after the 120ms CSS animation
  // finishes) keeps the animation scoped to only the groups that actually
  // just toggled. Two ids, not one: the clicked (newly-opening/closing) group
  // AND whichever group was open immediately before the click and got
  // implicitly closed by it — both freshly-mounted headers need to animate.
  // When the inline timeline ease button focuses a segment on this element,
  // force the Motion group open so its AnimationCard (which only mounts while
  // the group is expanded) can consume the focus and reveal the ease editor.
  const { focusedEaseSegment, timelineProjectId, timelineSessionEpoch } = usePlayerStore(
    useShallow((state) => ({
      focusedEaseSegment: state.focusedEaseSegment,
      timelineProjectId: state.timelineProjectId,
      timelineSessionEpoch: state.timelineSessionEpoch,
    })),
  );
  const storeElements = usePlayerStore((state) => state.elements);
  // Identity of the element THIS panel actually renders (not the store's
  // selectedElementId, which flips synchronously on selection while the panel
  // still renders the previous element during async DOM-selection resolution):
  // a stale panel would otherwise consume a focus request meant for its
  // successor when both share a class-selector animation id.
  const renderedElementId = scopedElementKey(element);
  // Adjusted during render (not an effect) so the card mounts on the same
  // commit the request lands on. Keyed on request identity: a group the user
  // closes afterwards stays closed.
  const [consumedFocus, setConsumedFocus] = useState(focusedEaseSegment);
  if (focusedEaseSegment !== consumedFocus) {
    setConsumedFocus(focusedEaseSegment);
    const focusesThisPanel =
      focusedEaseSegment !== null &&
      // A request from a previous project/session/selection is stale: it must
      // not reopen Motion on whichever panel happens to be mounted now.
      isFocusedEaseRequestCurrent(focusedEaseSegment, {
        timelineProjectId,
        timelineSessionEpoch,
        selectedElementId,
      }) &&
      focusedEaseSegment.elementId === renderedElementId &&
      gsapAnimations.some((animation) => animation.id === focusedEaseSegment.animationId);
    if (focusesThisPanel) setOpenGroupId("motion");
  }

  /**
   * A lane's reveal request opens the Audio FX section, the same way a focused
   * ease segment opens Motion.
   *
   * Without this the request reached a collapsed section: the rack — and the
   * module the request names — is not mounted while it is closed, so the click
   * selected the clip and then appeared to do nothing.
   */
  const hiddenNow = isSelectionHidden(selectedElementHidden, element);
  const toggleHidden = usePanelHiddenToggle({
    element,
    hidden: hiddenNow,
    selectedElementId,
    onToggleElementHidden,
  });

  const reveal = useAudioFxRevealSection({
    elementId: element?.id,
    hasAudioFxSection: !mvp && Boolean(sections.audioFx),
  });
  if (reveal.revealNonce !== null) {
    reveal.consume(reveal.revealNonce);
    setOpenGroupId("audio-fx");
  }

  const [justToggledIds, setJustToggledIds] = useState<string[]>([]);
  const justToggledTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panelBodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    return () => {
      if (justToggledTimeoutRef.current) clearTimeout(justToggledTimeoutRef.current);
    };
  }, []);

  const colorGradingController = useColorGradingController({
    projectId,
    element,
    previewIframeRef,
    onSetAttributeLive,
    onApplyScope: onApplyColorGradingScope,
  });

  const isTextEditable = isTextEditableSelection(element);
  const elementKind = sections.media ? "media" : element.textFields.length > 0 ? "text" : "other";
  const toggleOpen = (groupId: string) => {
    const isOpening = openGroupId !== groupId;
    const previousOpenGroupId = openGroupId;
    setOpenGroupId((current) => (current === groupId ? "" : groupId));
    const implicitlyClosedId =
      previousOpenGroupId && previousOpenGroupId !== groupId ? previousOpenGroupId : null;
    setJustToggledIds(implicitlyClosedId ? [groupId, implicitlyClosedId] : [groupId]);
    if (justToggledTimeoutRef.current) clearTimeout(justToggledTimeoutRef.current);
    justToggledTimeoutRef.current = setTimeout(() => setJustToggledIds([]), 200);
    if (isOpening) {
      requestAnimationFrame(() =>
        panelBodyRef.current
          ?.querySelector<HTMLElement>('[data-flat-group-open="true"]')
          ?.scrollIntoView?.({ block: "start" }),
      );
    }
  };
  const { start: elStart, duration: elDuration } = deriveElementTiming(element, gsapAnimations);
  const seekFromKfPct = (pct: number) => onSeekToTime?.(elStart + (pct / 100) * elDuration);
  // Use the same timing basis for seeking and active keyframe state.
  const currentPct = elDuration > 0 ? ((currentTime - elStart) / elDuration) * 100 : 0;

  // Match the legacy Motion gate while preserving TypeScript narrowing.
  const showMotionTiming = Boolean(sections.timing);
  const gsapEffectHandlers =
    onUpdateGsapProperty &&
    onUpdateGsapMeta &&
    onDeleteGsapAnimation &&
    onAddGsapProperty &&
    onAddGsapAnimation
      ? {
          onAddAnimation: onAddGsapAnimation,
          onUpdateProperty: onUpdateGsapProperty,
          onUpdateMeta: onUpdateGsapMeta,
          onDeleteAnimation: onDeleteGsapAnimation,
          onAddProperty: onAddGsapProperty,
          onRemoveProperty: onRemoveGsapProperty ?? (() => {}),
          onUpdateFromProperty: onUpdateGsapFromProperty,
          onAddFromProperty: onAddGsapFromProperty,
          onRemoveFromProperty: onRemoveGsapFromProperty,
          onSetArcPath,
          onUpdateArcSegment,
          onUnroll,
          onUpdateKeyframeEase,
          onUpdateSegmentEase,
          onSetAllKeyframeEases,
        }
      : null;
  const audioSelection = isAudioDomElement(element.element);
  // Gated on the tag, not `sections.animation` (`animationCount > 0`): an audio
  // clip/bus has no tween to move, but a fresh div with no tweens yet must
  // still offer "+ Add" — "has none" and "can have none" differ.
  const showMotionEffects = gsapEffectHandlers !== null && !audioSelection;
  const showMotionGroup = showMotionTiming || showMotionEffects;

  const linkedSpeed = useLinkedSpeedCommit(element, forwardedProps.onSetAttributeBatch);
  const volumeAutomation = useVolumeAutomation(
    element,
    currentTime,
    onSetAttributeQuiet ?? onSetAttributeLive,
    linkedSpeed,
  );

  // The group this clip belongs to, if any — the Audio FX summary reads
  // "in Voiceover" for a member (see `audioFxSummary`). Membership lives on the
  // members, so resolve the owning label from the live document.
  const audioGroupLabel = useMemo((): string | undefined => {
    const doc = element.element?.ownerDocument;
    const id = element.id;
    if (!doc || !id) return undefined;
    return resolveAudioGroups(doc).find((group) => group.memberIds.includes(id))?.label;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- store replacement signals live group membership changed
  }, [element, storeElements]);

  const preserveOpacityAnimation = mvp && gsapAnimations.some(animation =>
    [animation.properties, animation.fromProperties, ...(animation.keyframes?.keyframes.map(frame => frame.properties) ?? [])]
      .some(properties => properties && ("opacity" in properties || "autoAlpha" in properties)),
  );
  const groups: FlatGroupDescriptor[] = [];
  if (isTextEditable) {
    groups.push({
      id: "text",
      title: "Text",
      accessory: captionControls && <span className="text-step-11 text-panel-text-3">{captionControls.code}</span>,
      summary: formatTextFieldPreview(element.textFields[0]?.value ?? ""),
      content: (
        <>
          <FlatTextSection
            captionPresets={captionControls?.presets}
            element={element}
            styles={styles}
            fontAssets={fontAssets}
            onImportFonts={onImportFonts}
            onSetText={onSetText}
            onSetTextFieldStyle={onSetTextFieldStyle}
            onPreviewTextFieldStyle={onPreviewTextFieldStyle}
            onAddTextField={onAddTextField}
            onRemoveTextField={onRemoveTextField}
          />
          {mvp && showEditableSections && (
            <div className="mt-2.5 grid min-h-8 content-center">
              <FlatOpacitySlider
                styles={styles}
                inlineStyles={element.inlineStyles}
                preserveOpacityAnimation={preserveOpacityAnimation}
                disabled={!element.capabilities.canEditStyles}
                onSetStyle={onSetStyle}
              />
            </div>
          )}
          {captionControls?.placement}
        </>
      ),
    });
  }
  if (showEditableSections && !(mvp && isTextEditable)) {
    const opacityValue = parseFloat(styles.opacity ?? "1");
    const opacityPct = Math.round((Number.isFinite(opacityValue) ? opacityValue : 1) * 100);
    groups.push({
      id: "style",
      title: "Style",
      summary: t("Fill: {fill} · {opacity}%", { fill: t(styles["background-image"] && styles["background-image"] !== "none" ? "Image/gradient" : styles["background-color"] ? "Solid" : "None"), opacity: opacityPct }),
      content: (
        <FlatStyleSection
          preserveOpacityAnimation={preserveOpacityAnimation}
          projectId={projectId}
          element={element}
          styles={styles}
          assets={assets}
          onSetStyle={onSetStyle}
          onSetHtmlAttribute={forwardedProps.onSetHtmlAttribute}
          onPreviewStyle={onPreviewStyle}
          onImportAssets={onImportAssets}
          gsapBorderRadius={gsapBorderRadius}
        />
      ),
    });
  }
  if (!mvp && sections.layout) {
    groups.push({
      id: "layout",
      title: "Layout",
      summary: `${formatPxMetricValue(displayX)},${formatPxMetricValue(displayY)} · ${Math.round(displayW)}×${Math.round(displayH)}`,
      content: (
        <FlatLayoutSection
          element={element}
          styles={styles}
          onSetStyle={onSetStyle}
          disabled={!element.capabilities.canEditStyles}
          displayX={displayX}
          displayY={displayY}
          displayW={displayW}
          displayH={displayH}
          displayR={displayR}
          manualOffsetEditingDisabled={manualOffsetEditingDisabled}
          manualSizeEditingDisabled={manualSizeEditingDisabled}
          manualRotationEditingDisabled={manualRotationEditingDisabled}
          commitManualOffset={commitManualOffset}
          commitManualSize={commitManualSize}
          commitManualRotation={commitManualRotation}
          gsapAnimId={gsapAnimId}
          navKeyframes={navKeyframes}
          currentPct={currentPct}
          seekFromKfPct={seekFromKfPct}
          animIdForProp={animIdForProp}
          resolveAnimIdForProp={animIdForProp}
          gsapRuntimeValues={gsapRuntimeValues}
          gsapKeyframes={navKeyframes}
          elStart={elStart}
          elDuration={elDuration}
          onCommitAnimatedProperty={onCommitAnimatedProperty}
          onCommitAnimatedProperties={onCommitAnimatedProperties}
          onSeekToTime={onSeekToTime}
          onRemoveKeyframe={onRemoveKeyframe}
          onConvertToKeyframes={onConvertToKeyframes}
          onLivePreviewProps={createGsapLivePreview(previewIframeRef ?? { current: null })}
        />
      ),
    });
  }
  if (!mvp && showMotionGroup) {
    groups.push({
      id: "motion",
      ...motionSectionLabel({
        timingOnly: audioSelection,
        start: elStart,
        duration: elDuration,
        effectCount: gsapAnimations.length,
      }, t),
      content: (
        <FlatMotionSection
          element={element}
          animations={gsapAnimations}
          showTiming={showMotionTiming}
          showEffects={showMotionEffects}
          multipleTimelines={gsapMultipleTimelines}
          unsupportedTimelinePattern={gsapUnsupportedTimelinePattern}
          onSetAttribute={onSetAttribute}
          onSetAttributes={onSetAttributes}
          {...(gsapEffectHandlers ?? EMPTY_GSAP_EFFECT_HANDLERS)}
        />
      ),
    });
  }
  if (!mvp && sections.colorGrading) {
    groups.push({
      id: "grade",
      title: "Grade",
      accessory: <FlatColorGradingAccessory state={colorGradingController} />,
      summary: `${t(HF_COLOR_GRADING_PRESETS.find(preset => preset.id === colorGradingController.grading.preset)?.label ?? "Neutral")} · ${Math.round(colorGradingController.grading.intensity * 100)}%`,
      content: (
        <FlatColorGradingSection
          grading={colorGradingController.grading}
          assets={assets}
          onImportAssets={onImportAssets}
          onCommitColorGrading={colorGradingController.commitColorGrading}
          onPreviewColorGrading={colorGradingController.previewColorGrading}
          applyScope={colorGradingController.applyScope}
          applyBusy={colorGradingController.applyBusy}
          onSetApplyScope={colorGradingController.setApplyScope}
          onApplyToScope={() => void colorGradingController.applyToScope()}
          onApplyScopeAvailable={Boolean(onApplyColorGradingScope)}
          mediaMetadata={colorGradingController.mediaMetadata}
          presetPreviews={colorGradingController.presetPreviews}
          onRequestPresetPreviews={colorGradingController.requestPresetPreviews}
          captureGradedFrame={colorGradingController.captureGradedFrame}
        />
      ),
    });
    const activeEffects = activeColorGradingEffectCount(colorGradingController.grading);
    const effectsProps = {
      grading: colorGradingController.grading,
      onCommitColorGrading: colorGradingController.commitColorGrading,
    };
    groups.push({
      id: "effects",
      title: "Effects",
      accessory: <FlatEffectsAccessory {...effectsProps} />,
      summary: activeEffects ? t("{count} active effects", { count: activeEffects }) : t("None"),
      content: (
        <FlatEffectsSection
          {...effectsProps}
          previews={colorGradingController.effectPreviews}
          presetPreviews={colorGradingController.presetPreviews}
          onPreviewColorGrading={colorGradingController.previewColorGrading}
          onRequestEffectPreviews={colorGradingController.requestEffectPreviews}
          onRequestPresetPreviews={colorGradingController.requestPresetPreviews}
        />
      ),
    });
    if (onAddMediaOverlay) {
      groups.push({
        id: "overlays",
        title: "Overlays",
        summary: t("Add layer"),
        content: (
          <FlatOverlaysSection
            onAddOverlay={(blockName) =>
              onAddMediaOverlay(
                blockName,
                deriveMediaOverlayPlacement(element, { start: elStart, duration: elDuration }),
              )
            }
          />
        ),
      });
    }
  }
  if (!mvp && sections.audioFx) {
    groups.push({
      id: "audio-fx",
      title: "Audio FX",
      summary: audioFxSummary(element, audioGroupLabel, t),
      content: (
        <AudioFxGroup
          element={element}
          onSetAttributeQuiet={onSetAttributeQuiet ?? onSetAttributeLive}
          onSetAttributeLive={onPreviewAttribute}
          onAutoGroupCarveSources={onAutoGroupCarveSources}
        />
      ),
    });
  }
  if (sections.media) {
    groups.push({
      id: "media",
      title: "Media",
      summary: t(element.tagName === "img" ? "Image" : element.tagName === "video" ? "Video" : "Audio"),
      content: (
        <FlatMediaSection
          {...forwardedProps}
          projectId={projectId}
          element={element}
          styles={styles}
          onSetStyle={onSetStyle}
          onSetAttribute={withLinkedPlaybackRate(onSetAttribute, linkedSpeed)}
          {...volumeAutomation}
        />
      ),
    });
  }

  const openIndex = groups.findIndex((g) => g.id === openGroupId);
  const beforeOpen = openIndex === -1 ? groups : groups.slice(0, openIndex);
  const openGroup = openIndex === -1 ? null : groups[openIndex];
  const afterOpen = openIndex === -1 ? [] : groups.slice(openIndex + 1);
  const renderClosedGroup = (group: FlatGroupDescriptor) =>
    closedGroupHeader(group, toggleOpen, justToggledIds);

  return (
    <DesignPanelInputProvider ui="flat">
      <div data-motion-inspector={mvp ? "true" : undefined} className="@container/inspector flex h-full min-h-0 flex-col overflow-hidden bg-panel-bg text-panel-text-1">
        {!mvp && (
          <DesignPanelInputProvider section="header">
            <PropertyPanelFlatHeader
              name={element.label}
              meta={`${sourceLabel} · ${element.tagName}`}
              elementKind={elementKind}
              hidden={hiddenNow}
              asMute={audioSelection}
              onToggleHidden={toggleHidden}
              copied={clipboardCopied}
              onCopy={onCopyElementInfo}
              onClear={onClearSelection}
              onUngroup={onUngroup}
              showUngroup={Boolean(onUngroup && element.dataAttributes["hf-group"] != null)}
            />
          </DesignPanelInputProvider>
        )}
        <div
          ref={panelBodyRef}
          data-flat-panel-body="true"
          className="flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          {captionControls && <div className="shrink-0 px-4 pt-3">{captionControls.scope}</div>}
          {groups.length === 0 ? <PropertyPanelUnavailableState element={element} /> : mvp ? groups.map((group) => (
            <DesignPanelInputProvider key={group.id} section={slugifyDesignInput(group.title)}>
              <section data-flat-group-open="true" className="shrink-0 border-b border-panel-hairline last:border-b-0">
                <div className={`flex items-center justify-between px-4 ${captionControls && group.id === "text" ? "pt-2.5 pb-2" : "py-3"}`}>
                  {captionControls && group.id === "text"
                    ? <PropertyLabel label={t(group.title)} className="text-panel-text-2" />
                    : <h3 className="text-[12px] font-semibold text-panel-text-0">{t(group.title)}</h3>}
                  {group.accessory}
                </div>
                <div className="px-4 pb-4">{group.content}</div>
              </section>
            </DesignPanelInputProvider>
          )) : <>
          {beforeOpen.map(renderClosedGroup)}
          {openGroup && (
            <DesignPanelInputProvider section={slugifyDesignInput(openGroup.title)}>
              <div data-flat-group-open="true" className="flex min-h-[180px] flex-none flex-col">
                <FlatGroupHeader
                  title={openGroup.title}
                  isOpen
                  onToggleOpen={() => toggleOpen(openGroup.id)}
                  accessory={openGroup.accessory}
                  animateEntrance={justToggledIds.includes(openGroup.id)}
                />
                <div
                  className={`${justToggledIds.includes(openGroup.id) ? "hf-flat-group-enter " : ""}min-h-0 flex-1 overflow-y-auto border-b border-panel-hairline px-4 py-3 ${mvp ? "bg-panel-bg" : "bg-panel-bg-inset shadow-[inset_0_2px_4px_-1px_rgba(0,0,0,0.5)]"}`}
                >
                  {openGroup.content}
                </div>
              </div>
            </DesignPanelInputProvider>
          )}
          {afterOpen.map(renderClosedGroup)}
          </>}
        </div>
        <DesignPanelInputProvider section="footer">
          <PropertyPanelFlatFooter
            onAskAgent={onAskAgent}
            recordingState={recordingState}
            recordingDuration={recordingDuration}
            onToggleRecording={onToggleRecording}
          />
        </DesignPanelInputProvider>
      </div>
    </DesignPanelInputProvider>
  );
}
