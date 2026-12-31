import React, { useEffect, useMemo, useRef, useState } from 'react';
import RiArrowLeftSLine from 'open-design-ui/icons/arrow-left-s-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCheckboxCircleLine from 'open-design-ui/icons/checkbox-circle-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import type {
  AgentChoiceCard,
  AgentChoiceCardResponse,
  AgentChoiceCardSubmission,
} from '@shared/agent-types';
import {
  DEFAULT_CHOICE_CARD_ACTION_LABEL,
  resolveChoiceCardDefaultSelections,
  summarizeChoiceCardSelections,
} from '@shared/agent-utils';
import { Button } from 'open-design-ui/button';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { trackUiClick } from '@/tracking/tracert';
import { useElementViewed } from '@/tracking/useElementViewed';
import { useAppStore } from '@/store/useAppStore';

export type AgentChoiceCardSubmit = {
  text: string;
  response: AgentChoiceCardResponse;
};

export type AgentChoiceCardDraft = {
  card: AgentChoiceCard;
  selections: Record<string, string[]>;
  isDirty: boolean;
};

export interface ChoiceCardProps {
  card: AgentChoiceCard;
  chatId?: string;
  turnId?: string;
  isLatestTurn?: boolean;
  submittedResponse?: AgentChoiceCardResponse;
  disabled?: boolean;
  isZh?: boolean;
  onSubmit: (summaryText: string, response: AgentChoiceCardResponse) => Promise<boolean | void> | boolean | void;
  onDraftChange?: (draft: AgentChoiceCardDraft | null) => void;
}

function selectionsMatchDefaults(
  card: AgentChoiceCard,
  current: Record<string, string[]>,
  defaults: Record<string, string[]>,
): boolean {
  for (const group of card.groups) {
    const picked = current[group.id] ?? group.defaultOptionIds;
    const base = defaults[group.id] ?? group.defaultOptionIds;
    if (picked.length !== base.length) return false;
    const baseSet = new Set(base);
    if (picked.some((id) => !baseSet.has(id))) return false;
  }
  return true;
}

export const ChoiceCard = React.memo<ChoiceCardProps>(({
  card,
  chatId,
  turnId,
  isLatestTurn = true,
  submittedResponse,
  disabled = false,
  isZh = true,
  onSubmit,
  onDraftChange,
}) => {
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const defaultSelections = useMemo(
    () => resolveChoiceCardDefaultSelections(card),
    [card],
  );
  const [selections, setSelections] = useState<Record<string, string[]>>(defaultSelections);
  const [submitting, setSubmitting] = useState(false);
  const [localSubmitted, setLocalSubmitted] = useState<AgentChoiceCardSubmission | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [visitedSteps, setVisitedSteps] = useState<Set<number>>(() => new Set([0]));
  const [showAllGroups, setShowAllGroups] = useState(false);

  const submittingRef = useRef(false);
  const publishedDraftRef = useRef(false);
  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;

  useEffect(() => {
    setSelections(resolveChoiceCardDefaultSelections(card));
    setSubmitting(false);
    setLocalSubmitted(null);
    setStepIndex(0);
    setVisitedSteps(new Set([0]));
    setShowAllGroups(false);
    submittingRef.current = false;
  }, [card.id]);

  const resolvedSubmission: AgentChoiceCardSubmission | null = useMemo(() => {
    if (card.submitted) return card.submitted;
    if (localSubmitted) return localSubmitted;
    if (submittedResponse) {
      return {
        selections: submittedResponse.selections,
        usedDefaults: Boolean(submittedResponse.usedDefaults),
        submittedAt: Date.now(),
      };
    }
    return null;
  }, [card.submitted, localSubmitted, submittedResponse]);

  const isDirty = !selectionsMatchDefaults(card, selections, defaultSelections);

  useElementViewed(
    Boolean(!resolvedSubmission && isLatestTurn),
    !resolvedSubmission && isLatestTurn ? `choice_card:${card.id}` : null,
    'agent_card',
    'choice_card',
    {
      ...(activeProjectId ? { work_id: activeProjectId } : {}),
      ...(chatId ? { chat_id: chatId } : {}),
      ...(turnId ? { turn_id: turnId } : {}),
    },
  );

  useEffect(() => {
    if (!onDraftChangeRef.current) return;
    if (resolvedSubmission || !isLatestTurn) {
      if (publishedDraftRef.current) {
        publishedDraftRef.current = false;
        onDraftChangeRef.current(null);
      }
      return;
    }
    publishedDraftRef.current = true;
    onDraftChangeRef.current({ card, selections, isDirty });
  }, [card, selections, isDirty, resolvedSubmission, isLatestTurn]);

  useEffect(
    () => () => {
      if (publishedDraftRef.current) {
        publishedDraftRef.current = false;
        onDraftChangeRef.current?.(null);
      }
    },
    [card.id],
  );

  if (resolvedSubmission) {
    const summaryParts = summarizeChoiceCardSelections(card, resolvedSubmission.selections)
      .map((item) => `${item.groupLabel}: ${item.optionLabels.join(', ')}`);
    return (
      <div
        className="otv-choice-resolved"
        data-choice-card-resolved="true"
        data-choice-card-id={card.id}
        role="status"
      >
        <span className="otv-choice-resolved-icon" aria-hidden="true">
          <RiCheckboxCircleLine size={15} />
        </span>
        <div className="otv-choice-resolved-body">
          <span className="otv-choice-resolved-status">
            {resolvedSubmission.usedDefaults
              ? isZh
                ? '已按推荐默认开始'
                : 'Started with defaults'
              : isZh
                ? '创作方向已确认'
                : 'Direction confirmed'}
          </span>
          {summaryParts.length > 0 && (
            <span className="otv-choice-resolved-summary">{summaryParts.join(' · ')}</span>
          )}
        </div>
      </div>
    );
  }

  if (!isLatestTurn) {
    return (
      <div
        className="otv-choice-resolved"
        data-choice-card-resolved="true"
        data-superseded="true"
        data-choice-card-id={card.id}
      >
        <span className="otv-choice-resolved-icon" aria-hidden="true">
          <RiSparkling2Line size={14} />
        </span>
        <div className="otv-choice-resolved-body">
          <span className="otv-choice-resolved-status">{card.title}</span>
          <span className="otv-choice-resolved-summary">
            {isZh ? '已跳过 — 在下方继续对话' : 'Skipped — continued in chat'}
          </span>
        </div>
      </div>
    );
  }

  const isLocked = disabled || submitting;
  const totalGroups = card.groups.length;
  const isWizard = totalGroups > 1 && !showAllGroups;
  const clampedStep = Math.min(stepIndex, Math.max(0, totalGroups - 1));
  const isLastStep = clampedStep >= totalGroups - 1;
  const visibleGroups = isWizard ? [card.groups[clampedStep]] : card.groups;

  const handleToggleOption = (groupId: string, optionId: string, mode: 'single' | 'multi') => {
    if (isLocked) return;
    setSelections((prev) => {
      const current = prev[groupId] ?? [];
      if (mode === 'single') {
        if (current.length === 1 && current[0] === optionId) return prev;
        return { ...prev, [groupId]: [optionId] };
      }
      const exists = current.includes(optionId);
      return {
        ...prev,
        [groupId]: exists ? current.filter((id) => id !== optionId) : [...current, optionId],
      };
    });
  };

  const handleReset = () => {
    if (isLocked || !isDirty) return;
    setSelections(resolveChoiceCardDefaultSelections(card));
  };

  const goToStep = (nextIndex: number) => {
    const safe = Math.max(0, Math.min(totalGroups - 1, nextIndex));
    setStepIndex(safe);
    setVisitedSteps((prev) => {
      const next = new Set(prev);
      next.add(safe);
      return next;
    });
  };

  const handleSubmit = async (forceDefaults = false) => {
    if (isLocked || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);

    const useDefaults = forceDefaults || !isDirty;
    trackUiClick('agent_card', 'confirm_choice', {
      option_value: useDefaults ? 'defaults' : 'custom',
      ...(activeProjectId ? { work_id: activeProjectId } : {}),
      ...(chatId ? { chat_id: chatId } : {}),
      ...(turnId ? { turn_id: turnId } : {}),
    });
    const chosenSelections = useDefaults ? resolveChoiceCardDefaultSelections(card) : selections;
    const summaryItems = summarizeChoiceCardSelections(card, chosenSelections);
    const header = useDefaults
      ? isZh
        ? '按推荐默认开始：'
        : 'Start with defaults:'
      : isZh
        ? '按以下确认方案继续：'
        : 'Proceed with these choices:';
    const messageText = [
      header,
      ...summaryItems.map((item) => `- ${item.groupLabel}: ${item.optionLabels.join(', ')}`),
    ].join('\n');

    const response: AgentChoiceCardResponse = {
      cardId: card.id,
      selections: chosenSelections,
      usedDefaults: useDefaults,
    };

    try {
      const ok = await onSubmit(messageText, response);
      if (ok !== false) {
        publishedDraftRef.current = false;
        onDraftChangeRef.current?.(null);
        setLocalSubmitted({
          selections: chosenSelections,
          usedDefaults: useDefaults,
          submittedAt: Date.now(),
        });
      } else {
        submittingRef.current = false;
      }
    } catch {
      submittingRef.current = false;
    } finally {
      setSubmitting(false);
    }
  };

  const defaultButtonLabel =
    card.defaultActionLabel === DEFAULT_CHOICE_CARD_ACTION_LABEL
      ? isZh
        ? '按推荐默认开始'
        : 'Start with defaults'
      : card.defaultActionLabel;
  const confirmButtonLabel = card.confirmActionLabel || (isZh ? '确认并开始' : 'Confirm & start');
  const finalPrimaryLabel = isDirty ? confirmButtonLabel : defaultButtonLabel;

  const priorSummaries = isWizard && clampedStep > 0
    ? summarizeChoiceCardSelections(
        { ...card, groups: card.groups.slice(0, clampedStep) },
        selections,
      )
    : [];

  return (
    <section
      className="otv-choice-card"
      data-choice-card-active="true"
      data-choice-card-id={card.id}
      aria-label={card.title || (isZh ? '确认创作方向' : 'Creative direction choices')}
    >
      <div className="otv-choice-head">
        <div className="otv-choice-head-row">
          <div className="otv-choice-title">
            <RiSparkling2Line size={14} className="otv-choice-title-icon" aria-hidden="true" />
            <span>{card.title}</span>
          </div>
          {totalGroups > 1 && (
            <Button
              variant="plain"
              type="button"
              className="otv-choice-mode-toggle"
              onClick={() => setShowAllGroups((v) => !v)}
              title={showAllGroups ? (isZh ? '切换为分步确认' : 'Switch to step-by-step') : isZh ? '展开全部选项' : 'Show all steps'}
            >
              <RiStackLine size={12} />
              <span>
                {showAllGroups
                  ? isZh
                    ? '分步确认'
                    : 'Step-by-step'
                  : isZh
                    ? `展开全部 (${totalGroups})`
                    : `Show all (${totalGroups})`}
              </span>
            </Button>
          )}
        </div>
        {card.subtitle && <p className="otv-choice-subtitle">{card.subtitle}</p>}
      </div>

      {isWizard && (
        <Tabs
          variant="text"
          size="mini"
          value={String(clampedStep)}
          onValueChange={(value) => goToStep(Number(value))}
        >
          <TabsList className="otv-choice-stepper" aria-label={isZh ? '确认步骤' : 'Confirmation steps'}>
            {card.groups.map((grp, idx) => {
              const isReviewed = visitedSteps.has(idx) && idx < clampedStep;
              return (
                <TabsTrigger
                  key={grp.id}
                  value={String(idx)}
                  className="otv-choice-step-pill"
                  data-done={isReviewed ? 'true' : undefined}
                >
                  <span className="otv-choice-step-num" aria-hidden="true">
                    {isReviewed ? <RiCheckLine size={10} /> : idx + 1}
                  </span>
                  <span className="otv-choice-step-name">{grp.label}</span>
                </TabsTrigger>
              );
            })}
          </TabsList>
        </Tabs>
      )}

      {priorSummaries.length > 0 && (
        <div className="otv-choice-prior-summary">
          {priorSummaries.map((item) => (
            <span key={item.groupId} className="otv-choice-prior-chip">
              <strong>{item.groupLabel}：</strong>
              {item.optionLabels.join('、')}
            </span>
          ))}
        </div>
      )}

      <div className="otv-choice-groups">
        {visibleGroups.map((group) => {
          const picked = selections[group.id] ?? group.defaultOptionIds;
          const isSingle = group.selectionMode === 'single';
          return (
            <div
              key={group.id}
              className="otv-choice-group"
              role={isSingle ? 'radiogroup' : 'group'}
              aria-label={group.label}
            >
              <div className="otv-choice-group-head">
                <span className="otv-choice-group-label">
                  {isWizard
                    ? isZh
                      ? `第 ${clampedStep + 1} / ${totalGroups} 步 · ${group.label}`
                      : `Step ${clampedStep + 1} of ${totalGroups} · ${group.label}`
                    : group.label}
                </span>
                <span className="otv-choice-group-hint">
                  {isSingle
                    ? isZh
                      ? '单选'
                      : 'Single'
                    : isZh
                      ? '可多选'
                      : 'Multi-select'}
                </span>
              </div>
              <div
                className="otv-choice-options"
                data-count={String(group.options.length)}
              >
                {group.options.map((option) => {
                  const isSelected = picked.includes(option.id);
                  const isDefault = group.defaultOptionIds.includes(option.id);
                  return (
                    <Button
                      key={option.id}
                      variant="plain"
                      type="button"
                      role={isSingle ? 'radio' : 'checkbox'}
                      aria-checked={isSelected}
                      disabled={isLocked}
                      className="otv-choice-option"
                      data-selected={isSelected ? 'true' : undefined}
                      data-choice-option-id={option.id}
                      onClick={() => handleToggleOption(group.id, option.id, group.selectionMode)}
                    >
                      <span className="otv-choice-option-top">
                        <span className="otv-choice-option-label-wrap">
                          <span className="otv-choice-option-label">{option.label}</span>
                          {isDefault && (
                            <span className="otv-choice-rec-tag">
                              {isZh ? '推荐' : 'Rec'}
                            </span>
                          )}
                        </span>
                        <span
                          className="otv-choice-option-check"
                          data-mode={group.selectionMode}
                          aria-hidden="true"
                        >
                          {isSelected ? <RiCheckLine size={10} /> : null}
                        </span>
                      </span>
                      {option.description && (
                        <span className="otv-choice-option-desc">{option.description}</span>
                      )}
                    </Button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="otv-choice-foot">
        <div className="otv-choice-foot-left">
          {isWizard && clampedStep > 0 ? (
            <Button
              variant="plain"
              type="button"
              className="otv-choice-btn-quiet"
              disabled={isLocked}
              onClick={() => goToStep(clampedStep - 1)}
            >
              <RiArrowLeftSLine size={13} />
              <span>{isZh ? '上一步' : 'Back'}</span>
            </Button>
          ) : isDirty ? (
            <Button
              variant="plain"
              type="button"
              className="otv-choice-btn-quiet"
              disabled={isLocked}
              data-choice-action="reset"
              onClick={handleReset}
            >
              {isZh ? '重置默认' : 'Reset defaults'}
            </Button>
          ) : isWizard ? (
            <Button
              variant="plain"
              type="button"
              className="otv-choice-btn-quiet"
              disabled={isLocked}
              data-choice-action="defaults"
              onClick={() => void handleSubmit(true)}
            >
              {isZh ? '跳过，按默认开始' : 'Skip & use defaults'}
            </Button>
          ) : null}
        </div>

        <div className="otv-choice-foot-right">
          {isWizard && !isLastStep ? (
            <Button
              variant="plain"
              type="button"
              className="otv-choice-btn-primary"
              disabled={isLocked}
              data-choice-action="next-step"
              onClick={() => goToStep(clampedStep + 1)}
            >
              <span>
                {isZh
                  ? `下一步 (${clampedStep + 2}/${totalGroups})`
                  : `Next (${clampedStep + 2}/${totalGroups})`}
              </span>
              <RiArrowRightSLine size={14} />
            </Button>
          ) : (
            <Button
              variant="plain"
              type="button"
              className="otv-choice-btn-primary"
              disabled={isLocked}
              loading={submitting}
              data-choice-action={isDirty ? 'confirm' : 'defaults'}
              onClick={() => void handleSubmit(false)}
            >
              {finalPrimaryLabel}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
});
ChoiceCard.displayName = 'ChoiceCard';
