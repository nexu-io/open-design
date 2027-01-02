import React, { useEffect, useMemo, useState } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiPencilLine from 'open-design-ui/icons/pencil-line';
import RiPushpinLine from 'open-design-ui/icons/pushpin-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import { CompactContextIcon } from '@/components/common/ToolIcons';
import type { AgentSession, AgentTaskSummary } from '@shared/types';

const EMPTY_SESSIONS: AgentSession[] = [];
import {
  resolveLegacyCanvasId,
  sessionBelongsToCanvas,
  summarizeAgentSession,
} from '@shared/agent-utils';
import { api } from '@/api/client';
import { useAppStore } from '@/store/useAppStore';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';

export interface SessionDrawerProps {
  open: boolean;
  onClose: () => void;
  activeProjectId: string;
  activeCanvasId: string | null;
  activeSessionId: string;
  isZh: boolean;
  isUnread: (task: AgentTaskSummary) => boolean;
}

export const SessionDrawer: React.FC<SessionDrawerProps> = ({
  open,
  onClose,
  activeProjectId,
  activeCanvasId,
  activeSessionId,
  isZh,
  isUnread,
}) => {
  const sessions = useAppStore((s) => s.sessions[activeProjectId] ?? EMPTY_SESSIONS);
  const agentTasks = useAppStore((s) => s.agentTasks);
  const projects = useAppStore((s) => s.projects);
  const loadSessions = useAppStore((s) => s.loadSessions);
  const createSession = useAppStore((s) => s.createSession);
  const setActiveSession = useAppStore((s) => s.setActiveSession);
  const updateAgentSession = useAppStore((s) => s.updateAgentSession);
  const deleteAgentSession = useAppStore((s) => s.deleteAgentSession);
  const compactAgentSession = useAppStore((s) => s.compactAgentSession);
  const openAgentTask = useAppStore((s) => s.openAgentTask);
  const userSettings = useAppStore((s) => s.userSettings);

  const [scope, setScope] = useState<'canvas' | 'project' | 'all'>('canvas');
  const [query, setQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  useEffect(() => {
    if (open && scope === 'project' && activeProjectId) {
      void loadSessions(activeProjectId);
    }
  }, [open, scope, activeProjectId, loadSessions]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );
  const legacyCanvasId = useMemo(
    () => resolveLegacyCanvasId(activeProject?.canvases),
    [activeProject?.canvases],
  );

  const resolveCanvasName = useMemo(() => {
    return (task: Pick<AgentTaskSummary, 'projectId' | 'canvasId'>): string | undefined => {
      const proj = projects.find((p) => p.id === task.projectId);
      if (!proj) return undefined;
      const effectiveCid = task.canvasId?.trim() || resolveLegacyCanvasId(proj.canvases);
      if (!effectiveCid) return undefined;
      return proj.canvases.find((c) => c.id === effectiveCid)?.name;
    };
  }, [projects]);

  const items = useMemo(() => {
    const projectName = activeProject?.name;
    let baseList: AgentTaskSummary[];
    if (scope === 'canvas') {
      baseList = activeCanvasId
        ? sessions
            .filter((s) => sessionBelongsToCanvas(s, activeCanvasId, legacyCanvasId))
            .map((s) => summarizeAgentSession(s, projectName))
        : [];
    } else if (scope === 'project') {
      const merged = new Map<string, AgentTaskSummary>();
      for (const t of agentTasks) {
        if (t.projectId === activeProjectId) merged.set(t.id, t);
      }
      for (const s of sessions) {
        merged.set(s.id, summarizeAgentSession(s, projectName));
      }
      baseList = Array.from(merged.values());
    } else {
      baseList = agentTasks;
    }
    const q = query.trim().toLowerCase();
    const filtered = q
      ? baseList.filter((t) => {
          const canvasName = resolveCanvasName(t) || '';
          return (
            t.title.toLowerCase().includes(q) ||
            (t.projectName || '').toLowerCase().includes(q) ||
            canvasName.toLowerCase().includes(q) ||
            t.agentId.toLowerCase().includes(q)
          );
        })
      : baseList;
    return [...filtered].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [
    scope,
    sessions,
    agentTasks,
    activeProject,
    activeProjectId,
    activeCanvasId,
    legacyCanvasId,
    query,
    resolveCanvasName,
  ]);

  if (!open) return null;

  const handleNewSession = async () => {
    const defAgent = userSettings.defaultAgent;
    await createSession(activeProjectId, {
      agentId: defAgent?.agentId || 'opentv-native',
      modelId: defAgent?.modelId,
      reasoning: defAgent?.reasoning,
      mode: 'auto',
      canvasId: activeCanvasId ?? undefined,
    });
    onClose();
  };

  const commitRename = async (task: AgentTaskSummary) => {
    const trimmed = renameText.trim();
    setRenamingId(null);
    if (!trimmed || trimmed === task.title) return;
    await updateAgentSession(task.projectId, task.id, { title: trimmed });
  };

  return (
    <div className="otv-session-drawer" data-testid="agent-session-drawer">
      <div className="otv-session-drawer-head">
        <Tabs
          variant="text"
          size="mini"
          value={scope}
          onValueChange={(value) => setScope(value as 'canvas' | 'project' | 'all')}
        >
          <TabsList
            className="otv-session-scope-tabs"
            aria-label={isZh ? '会话范围' : 'Session scope'}
          >
            <TabsTrigger
              value="canvas"
              data-testid="session-scope-canvas"
              className={`otv-scope-tab ${scope === 'canvas' ? 'is-active' : ''}`}
            >
              {isZh ? '本画布' : 'Canvas'}
            </TabsTrigger>
            <TabsTrigger
              value="project"
              data-testid="session-scope-project"
              className={`otv-scope-tab ${scope === 'project' ? 'is-active' : ''}`}
            >
              {isZh ? '本项目' : 'Project'}
            </TabsTrigger>
            <TabsTrigger
              value="all"
              data-testid="session-scope-all"
              className={`otv-scope-tab ${scope === 'all' ? 'is-active' : ''}`}
            >
              {isZh ? `全部 (${agentTasks.length})` : `All (${agentTasks.length})`}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="otv-session-head-btns">
          <Button variant="plain"
            type="button"
            className="otv-icon-action"
            onClick={handleNewSession}
            title={isZh ? '新建会话' : 'New session'}
          >
            <RiAddLine size={14} />
          </Button>
          <Button variant="plain"
            type="button"
            className="otv-icon-action"
            onClick={onClose}
            title={isZh ? '关闭' : 'Close'}
          >
            <RiCloseLine size={14} />
          </Button>
        </div>
      </div>

      <Input
        size="small"
        type="text"
        className="otv-session-search-wrap"
        data-panel-search-input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={isZh ? '搜索历史会话或项目...' : 'Search sessions...'}
        prefix={<RiSearchLine size={12} aria-hidden="true" />}
      />

      <div className="otv-session-list">
        {items.length === 0 ? (
          <div className="otv-session-empty" data-testid="session-drawer-empty">
            {!query.trim() && scope === 'canvas'
              ? isZh ? '当前画布暂无会话' : 'No sessions on this canvas'
              : isZh ? '暂无匹配会话' : 'No sessions found'}
          </div>
        ) : (
          items.map((task) => {
            const isSameCanvas =
              task.projectId === activeProjectId &&
              sessionBelongsToCanvas(task, activeCanvasId, legacyCanvasId);
            const isCurrent = isSameCanvas && task.id === activeSessionId;
            const unread = isUnread(task);
            const isEditing = renamingId === task.id;
            const canvasName = scope === 'canvas' ? undefined : resolveCanvasName(task);
            const missingCanvasLabel =
              scope !== 'canvas' && !canvasName
                ? isZh ? '画布已删' : 'Canvas deleted'
                : undefined;
            const canvasTag = canvasName || missingCanvasLabel;
            return (
              <div
                key={`${task.projectId}:${task.id}`}
                className={`otv-session-row ${isCurrent ? 'is-active' : ''}`}
              >
                {isEditing ? (
                  <div className="otv-session-rename-row">
                    <Input
                      size="mini"
                      type="text"
                      className="otv-session-rename-input"
                      inputClassName="otv-session-rename-field"
                      value={renameText}
                      autoFocus
                      onChange={(e) => setRenameText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitRename(task);
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                      onBlur={() => void commitRename(task)}
                    />
                    <Button variant="plain"
                      type="button"
                      className="otv-icon-action"
                      onClick={() => void commitRename(task)}
                    >
                      <RiCheckLine size={12} />
                    </Button>
                  </div>
                ) : (
                  <Button variant="plain"
                    type="button"
                    className="otv-session-select-btn"
                    onClick={async () => {
                      if (isSameCanvas) {
                        setActiveSession(task.projectId, task.id, activeCanvasId ?? undefined);
                      } else {
                        await openAgentTask(task.projectId, task.id);
                      }
                      onClose();
                    }}
                  >
                    <span className="otv-session-status-col">
                      {task.state === 'running' ? (
                        <RiLoader4Line size={12} className="otv-spin otv-tool-icon-running" />
                      ) : unread ? (
                        <span className="otv-unread-dot" />
                      ) : (
                        <span className={`otv-state-dot is-${task.state}`} />
                      )}
                    </span>
                    <span className="otv-session-text-col">
                      <span className="otv-session-title otv-truncate">{task.title}</span>
                      <span className="otv-session-meta otv-truncate">
                        {scope === 'all' && task.projectName ? `${task.projectName} · ` : ''}
                        {canvasTag ? `${canvasTag} · ` : ''}
                        {task.agentId} · {task.messageCount} {isZh ? '条' : 'msgs'}
                      </span>
                    </span>
                  </Button>
                )}

                {!isEditing && (
                  <div className="otv-session-row-actions">
                    <Button variant="plain"
                      type="button"
                      className={`otv-icon-action ${task.pinned ? 'is-pinned' : ''}`}
                      onClick={() =>
                        void updateAgentSession(task.projectId, task.id, { pinned: !task.pinned })
                      }
                      title={isZh ? '置顶' : 'Pin'}
                    >
                      <RiPushpinLine size={11} />
                    </Button>
                    <Button variant="plain"
                      type="button"
                      className="otv-icon-action"
                      onClick={() => {
                        setRenamingId(task.id);
                        setRenameText(task.title);
                      }}
                      title={isZh ? '重命名' : 'Rename'}
                    >
                      <RiPencilLine size={11} />
                    </Button>
                    <Button variant="plain"
                      type="button"
                      className="otv-icon-action"
                      onClick={() => void compactAgentSession(task.projectId, task.id)}
                      title={isZh ? '压缩上下文' : 'Compact context'}
                    >
                      <CompactContextIcon size={11} />
                    </Button>
                    <a
                      className="otv-icon-action"
                      href={api.getAgentSessionExportUrl(task.projectId, task.id)}
                      download={`session-${task.id}.md`}
                      title={isZh ? '导出 Markdown' : 'Export Markdown'}
                    >
                      <RiDownload2Line size={11} />
                    </a>
                    <Button variant="plain"
                      type="button"
                      className="otv-icon-action is-danger"
                      onClick={() => void deleteAgentSession(task.projectId, task.id)}
                      title={isZh ? '删除' : 'Delete'}
                    >
                      <RiDeleteBinLine size={11} />
                    </Button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
