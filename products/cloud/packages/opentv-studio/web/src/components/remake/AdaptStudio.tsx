import { tvRoute } from '../../../../../../shared/tv-route.ts';
import { useHostDraft } from '../../utils/hostDraft';
import { isStudioEmbed, isStudioPaneEmbed } from '../../utils/studioEmbed';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import ArrowLeft from 'open-design-ui/icons/arrow-left-line';
import ArrowRight from 'open-design-ui/icons/arrow-right-line';
import Check from 'open-design-ui/icons/check-line';
import Close from 'open-design-ui/icons/close-line';
import FileText from 'open-design-ui/icons/file-text-line';
import FolderOpen from 'open-design-ui/icons/folder-open-line';
import Link2 from 'open-design-ui/icons/link';
import Loader2 from 'open-design-ui/icons/loader-4-line';
import Plus from 'open-design-ui/icons/add-line';
import RefreshCw from 'open-design-ui/icons/refresh-line';
import RotateCcw from 'open-design-ui/icons/restart-line';
import Sparkles from 'open-design-ui/icons/sparkling-2-line';
import Trash2 from 'open-design-ui/icons/delete-bin-line';
import Upload from 'open-design-ui/icons/upload-line';
import { DuplicateIcon } from '@/components/common/ToolIcons';
import { Alert } from 'open-design-ui/alert';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useStore } from 'zustand';
import { useLocation, useNavigate } from 'react-router';
import type {
  AdaptAnalysis,
  AdaptBeatStage,
  AdaptCharacter,
  AdaptDraft,
  AdaptRelationship,
  AdaptRunSummary,
  AdaptSessionDetail,
  AdaptSessionSummary,
  AdaptWorkflowResult,
  AdaptedCharacterSpec,
  AdaptedShotSpec,
  RemakeLibraryItem,
} from '@shared/remake-types';
import { productMediaUrl } from '../../api/transport';
import { draftSaver } from '../../api/adaptDraftSave';
import { AdaptJobError } from '../../api/cloudJobs';
import { formatCopy, remakeApi, remakeErrorMessage } from '../../api/remake';
import { editedPortraitRisk, hasLiveCast, LIVE_ACTION_STYLE, liveGenre, preferDirectScene, recommendProductionVideo, recommendScriptVideo, supportsCastPortrait } from '@shared/adapt-production';
import {
  episodeLimitWarning, MAX_EPISODE_SEC, planShotTiming, runtimeSec, supportsTimedTakes, timingNote,
} from '@shared/adapt-timing';
import { dialogueSections, prepareSceneDialogue } from '@shared/scene-dialogue';
import type { AdaptProductionSettings } from '@shared/types';
import { buildAdaptStoryboardPath } from '../../router/paths';
import { cloudEnabled, cloudScope, isCloud } from '@/api/cloud';
import { sha256Hex } from './referenceFile';
import { useI18n } from '../../store/useI18n';
import { isApiMounted } from '../../api/transport';
import { useLinkPreview } from './useLinkPreview';
import { classifyVideoLink, storyLimits, validateVideo } from './adapt-input';
import { useRemakeCapabilities } from './useRemakeCapabilities';
import { agentDraftScope, homeDraftKey, useAppStore } from '../../store/useAppStore';
import { clearSourceDraft, sourceDraftStore, type SourceTab } from './source-draft';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { defaultProjectCover } from '../home/CardCover';
import { StoryExamples } from './StoryExamples';
import { RecentProjectTrack } from '../home/RecentProjects';
import { ComposerAttachmentTray } from '../common/ComposerAttachmentTray';
import { useExampleReplacement } from '../common/useExampleReplacement';
import { trackUiClick } from '../../tracking/tracert';
import { SelectDropdown } from '../common/SelectDropdown';
import { CloudProduction } from './CloudProduction';
import { buildWorkspacePath as cloudCanvasPath } from '../../router/paths';
import { AdaptProductionStage } from './AdaptProductionStage';
import { portraitError, runPortraitQueue } from './cast-portraits';
import { ElapsedTime, sourceClock } from './ElapsedTime';
import { directVideoNotice, reviewNotice } from './film-review';
import {
  fitsScene, modelOption, ProductionSettings, productionDefaults, requiresDirect, ScriptVideoModel, useProductionModels,
} from './ProductionSettings';

type WorkspaceStep = 1 | 2 | 3;
/** Where opening a source lands: its breakdown page, the open adaptation's furthest step, or by run count. */
type Landing = 'source' | 'latest' | 'auto';
type OpenOutcome = 'opened' | 'failed' | 'superseded';

// Keep the subject of each widescreen still in frame when cropping to a portrait poster.
const POSTER_STILLS = [
  { name: 'xianxia-sword', focus: '9%' },
  { name: 'twist-revenge', focus: '70%' },
  { name: 'cyber-changan', focus: '29%' },
  { name: 'ab-compare', focus: '56%' },
  { name: 'neon-rain', focus: '64%' },
  { name: 'midnight-call', focus: '87%' },
  { name: 'mecha-wasteland', focus: '50%' },
];

const ACTIVE_SESSION_KEY = 'opentv_adapt_active_id';
const LOOKUP_DEBOUNCE_MS = 450;

const STAGE_LABEL: Record<AdaptBeatStage, string> = {
  hook: '黄金钩子',
  setup: '建立局势',
  escalation: '矛盾升级',
  twist: '高能反转',
  climax: '情绪爆发',
  cliffhanger: '悬念收尾',
  resolution: '故事收束',
};

const RUN_STAGE_LABEL: Record<AdaptRunSummary['stage'], string> = {
  drafted: '剧本草稿',
  ready: '已开拍',
};

const DIRECTION_TAGS = [
  '豪门真假千金反转',
  '校园奇幻时间循环',
  '末世庇护所信任博弈',
  '悬疑刑侦双强破案',
  '轻喜沙雕反套路',
];

interface BootTarget {
  id: string;
  runId: string | null;
  /** True when the address bar named the source, false when it is only the last one opened. */
  fromUrl: boolean;
}

function readBootTarget(): BootTarget | null {
  try {
    const params = new URL(window.location.href).searchParams;
    const fromUrl = params.get('session') || params.get('adapt');
    if (fromUrl) return { id: fromUrl, runId: params.get('run'), fromUrl: true };
    if (isCloud()) return null;
    const stored = localStorage.getItem(ACTIVE_SESSION_KEY);
    return stored ? { id: stored, runId: null, fromUrl: false } : null;
  } catch {
    return null;
  }
}

function formatRelativeTime(iso: string, locale: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (!minutes) return relative.format(0, 'second');
  if (minutes < 60) return relative.format(-minutes, 'minute');
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour');
  if (minutes < 10080) return relative.format(-Math.floor(minutes / 1440), 'day');
  return new Date(ts).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** SVG text cannot ellipsize itself, so widths are estimated: CJK glyphs count 1, Latin about half. */
function textUnits(text: string): number {
  let units = 0;
  for (const ch of text) units += ch.charCodeAt(0) > 0x2e7f ? 1 : 0.56;
  return units;
}

function clampUnits(text: string, maxUnits: number): string {
  let units = 0;
  let out = '';
  for (const ch of text) {
    const width = ch.charCodeAt(0) > 0x2e7f ? 1 : 0.56;
    if (units + width > maxUnits) return `${out.trimEnd()}…`;
    units += width;
    out += ch;
  }
  return out;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function activateOnKey(handler: () => void) {
  return (e: ReactKeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handler();
    }
  };
}

// ---------------------------------------------------------------------------
// Relationship graph
// ---------------------------------------------------------------------------

const GRAPH_W = 960;
const GRAPH_H = 440;
const GRAPH_H_COMPACT = 232;
const NODE_W = 212;
const NODE_H = 76;
const PORT_GAP = 5;
const AVATAR_R = 20;
const AVATAR_CX = -NODE_W / 2 + 16 + AVATAR_R;
const NODE_TEXT_X = AVATAR_CX + AVATAR_R + 12;

interface GraphPoint {
  x: number;
  y: number;
}

type GraphFocus = { kind: 'rel'; index: number } | { kind: 'char'; id: string } | null;

/** One or two characters sit on a single row, so the stage does not need the full height. */
function graphHeight(count: number): number {
  return count <= 2 ? GRAPH_H_COMPACT : GRAPH_H;
}

function defaultGraphLayout(characters: AdaptCharacter[]): Map<string, GraphPoint> {
  const cx = GRAPH_W / 2;
  const cy = graphHeight(characters.length) / 2;
  const presets: Record<number, GraphPoint[]> = {
    1: [{ x: cx, y: cy }],
    2: [
      { x: cx - 230, y: cy },
      { x: cx + 230, y: cy },
    ],
    3: [
      { x: cx, y: 92 },
      { x: cx - 280, y: 340 },
      { x: cx + 280, y: 340 },
    ],
    4: [
      { x: 200, y: 100 },
      { x: 760, y: 100 },
      { x: 760, y: 340 },
      { x: 200, y: 340 },
    ],
  };
  const preset = presets[characters.length];
  const coords = new Map<string, GraphPoint>();
  characters.forEach((c, idx) => {
    if (preset) {
      coords.set(c.id, preset[idx]);
      return;
    }
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / characters.length;
    coords.set(c.id, { x: cx + Math.cos(angle) * 344, y: cy + Math.sin(angle) * 166 });
  });
  return coords;
}

function cubicPoint(p0: GraphPoint, c1: GraphPoint, c2: GraphPoint, p3: GraphPoint, t: number): GraphPoint {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * c1.x + c * c2.x + d * p3.x,
    y: a * p0.y + b * c1.y + c * c2.y + d * p3.y,
  };
}

/** Leaves each card through the side facing the other card, so curves never cut across a node. */
function edgeCurve(a: GraphPoint, b: GraphPoint, shift: number) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) / NODE_W >= Math.abs(dy) / NODE_H) {
    const dir = dx >= 0 ? 1 : -1;
    const limit = NODE_H / 2 - 12;
    const spread = clamp(dy * 0.12, -limit, limit);
    const p0 = { x: a.x + dir * (NODE_W / 2 + PORT_GAP), y: a.y + clamp(spread + shift, -limit, limit) };
    const p3 = { x: b.x - dir * (NODE_W / 2 + PORT_GAP), y: b.y + clamp(shift - spread, -limit, limit) };
    const reach = Math.max(32, Math.abs(p3.x - p0.x) * 0.45);
    return { p0, c1: { x: p0.x + dir * reach, y: p0.y }, c2: { x: p3.x - dir * reach, y: p3.y }, p3 };
  }
  const dir = dy >= 0 ? 1 : -1;
  const limit = NODE_W / 2 - 28;
  const spread = clamp(dx * 0.12, -limit, limit);
  const p0 = { x: a.x + clamp(spread + shift, -limit, limit), y: a.y + dir * (NODE_H / 2 + PORT_GAP) };
  const p3 = { x: b.x + clamp(shift - spread, -limit, limit), y: b.y - dir * (NODE_H / 2 + PORT_GAP) };
  const reach = Math.max(32, Math.abs(p3.y - p0.y) * 0.45);
  return { p0, c1: { x: p0.x, y: p0.y + dir * reach }, c2: { x: p3.x, y: p3.y - dir * reach }, p3 };
}

function RelationshipGraph({
  characters,
  relationships,
  selectedCharId,
  onSelectChar,
  characterPortraits,
}: {
  characters: AdaptCharacter[];
  relationships: AdaptRelationship[];
  selectedCharId: string | null;
  onSelectChar: (id: string | null) => void;
  characterPortraits: Map<string, string>;
}) {
  const uid = useId().replace(/:/g, '');
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  } | null>(null);

  const [hoveredCharId, setHoveredCharId] = useState<string | null>(null);
  const [hoveredRelIdx, setHoveredRelIdx] = useState<number | null>(null);
  const [selectedRelIdx, setSelectedRelIdx] = useState<number | null>(null);
  const [overrides, setOverrides] = useState<Record<string, GraphPoint>>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const graphH = graphHeight(characters.length);

  const positions = useMemo(() => {
    const coords = defaultGraphLayout(characters);
    for (const [id, point] of Object.entries(overrides)) {
      if (coords.has(id)) coords.set(id, point);
    }
    return coords;
  }, [characters, overrides]);

  const edges = useMemo(() => {
    const pairTotals = new Map<string, number>();
    for (const rel of relationships) {
      const key = [rel.from, rel.to].sort().join('::');
      pairTotals.set(key, (pairTotals.get(key) ?? 0) + 1);
    }
    const pairSeen = new Map<string, number>();
    const placedLabels: Array<{ x: number; y: number; w: number }> = [];

    return relationships.map((rel, index) => {
      const a = positions.get(rel.from);
      const b = positions.get(rel.to);
      if (!a || !b || rel.from === rel.to) return null;

      const key = [rel.from, rel.to].sort().join('::');
      const total = pairTotals.get(key) ?? 1;
      const seen = pairSeen.get(key) ?? 0;
      pairSeen.set(key, seen + 1);
      const shift = total > 1 ? (seen - (total - 1) / 2) * 20 : 0;

      const { p0, c1, c2, p3 } = edgeCurve(a, b, shift);
      const labelText = clampUnits(rel.label, 10);
      const labelW = Math.max(44, textUnits(labelText) * 11.5 + 22);
      const clashes = (pt: GraphPoint) =>
        placedLabels.some(
          (other) =>
            Math.abs(other.x - pt.x) < (other.w + labelW) / 2 + 6 && Math.abs(other.y - pt.y) < 26,
        );
      const labelAt =
        [0.5, 0.36, 0.64, 0.26, 0.74]
          .map((t) => cubicPoint(p0, c1, c2, p3, t))
          .find((pt) => !clashes(pt)) ?? cubicPoint(p0, c1, c2, p3, 0.5);
      placedLabels.push({ x: labelAt.x, y: labelAt.y, w: labelW });

      return {
        index,
        rel,
        labelText,
        labelW,
        labelAt,
        d: `M ${p0.x} ${p0.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p3.x} ${p3.y}`,
      };
    });
  }, [relationships, positions]);

  const focus: GraphFocus =
    hoveredRelIdx !== null
      ? { kind: 'rel', index: hoveredRelIdx }
      : hoveredCharId
        ? { kind: 'char', id: hoveredCharId }
        : selectedRelIdx !== null
          ? { kind: 'rel', index: selectedRelIdx }
          : selectedCharId
            ? { kind: 'char', id: selectedCharId }
            : null;

  const focusRel = focus?.kind === 'rel' ? relationships[focus.index] ?? null : null;
  const focusChar = focus?.kind === 'char' ? characters.find((c) => c.id === focus.id) ?? null : null;
  const nameOf = (id: string) => characters.find((c) => c.id === id)?.name || id;

  const isEdgeActive = (rel: AdaptRelationship, index: number) =>
    focus?.kind === 'rel'
      ? focus.index === index
      : focus?.kind === 'char'
        ? rel.from === focus.id || rel.to === focus.id
        : false;

  const isNodeRelated = (id: string) => {
    if (!focus) return true;
    if (focus.kind === 'rel') return focusRel ? focusRel.from === id || focusRel.to === id : true;
    if (focus.id === id) return true;
    return relationships.some(
      (r) => (r.from === focus.id && r.to === id) || (r.to === focus.id && r.from === id),
    );
  };

  const selectChar = (id: string) => {
    setSelectedRelIdx(null);
    onSelectChar(selectedCharId === id ? null : id);
  };

  const selectRel = (index: number) => {
    onSelectChar(null);
    setSelectedRelIdx((prev) => (prev === index ? null : index));
  };

  const toSvgPoint = (clientX: number, clientY: number): GraphPoint | null => {
    const matrix = svgRef.current?.getScreenCTM();
    if (!matrix) return null;
    const pt = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return { x: pt.x, y: pt.y };
  };

  const handleNodePointerDown = (e: ReactPointerEvent<SVGGElement>, id: string) => {
    if (e.button !== 0) return;
    const pt = toSvgPoint(e.clientX, e.clientY);
    const pos = positions.get(id);
    if (!pt || !pos) return;
    dragRef.current = {
      id,
      startX: pt.x,
      startY: pt.y,
      offsetX: pt.x - pos.x,
      offsetY: pt.y - pos.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleNodePointerMove = (e: ReactPointerEvent<SVGGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const pt = toSvgPoint(e.clientX, e.clientY);
    if (!pt) return;
    if (!drag.moved && Math.hypot(pt.x - drag.startX, pt.y - drag.startY) < 4) return;
    if (!drag.moved) {
      drag.moved = true;
      setDraggingId(drag.id);
    }
    const next = {
      x: clamp(pt.x - drag.offsetX, NODE_W / 2 + 8, GRAPH_W - NODE_W / 2 - 8),
      y: clamp(pt.y - drag.offsetY, NODE_H / 2 + 8, graphH - NODE_H / 2 - 8),
    };
    setOverrides((prev) => ({ ...prev, [drag.id]: next }));
  };

  const handleNodePointerEnd = (e: ReactPointerEvent<SVGGElement>, id: string, cancelled: boolean) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setDraggingId(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (drag && !drag.moved && !cancelled) selectChar(id);
  };

  const hasCustomLayout = Object.keys(overrides).length > 0;
  const focusPortrait = focusChar ? characterPortraits.get(focusChar.id) : undefined;

  return (
    <div className="adp-graph">
      {hasCustomLayout && (
        <div className="adp-graph-tools">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={<RotateCcw size={12} aria-hidden="true" />}
            onClick={() => setOverrides({})}
          >
            重置布局
          </Button>
        </div>
      )}

      <svg
        ref={svgRef}
        className="adp-graph-svg"
        viewBox={`0 0 ${GRAPH_W} ${graphH}`}
        role="group"
        aria-label="人物关系图"
        data-dragging={draggingId !== null}
      >
        <defs>
          <filter id={`${uid}-shadow`} x="-12%" y="-30%" width="124%" height="170%">
            <feDropShadow className="adp-graph-shadow" dx="0" dy="2" stdDeviation="4" />
          </filter>
          <clipPath id={`${uid}-avatar`}>
            <circle cx={AVATAR_CX} cy={0} r={AVATAR_R} />
          </clipPath>
          {(['idle', 'active'] as const).map((tone) => (
            <marker
              key={tone}
              id={`${uid}-arrow-${tone}`}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="8"
              markerHeight="8"
              markerUnits="userSpaceOnUse"
              orient="auto"
            >
              <path className={`adp-graph-arrow adp-graph-arrow-${tone}`} d="M 2 1.5 L 9 5 L 2 8.5" />
            </marker>
          ))}
        </defs>

        <rect
          className="adp-graph-backdrop"
          width={GRAPH_W}
          height={graphH}
          onClick={() => {
            setSelectedRelIdx(null);
            onSelectChar(null);
          }}
        />

        {edges.map((edge) => {
          if (!edge) return null;
          const active = isEdgeActive(edge.rel, edge.index);
          return (
            <g
              key={`edge-${edge.index}`}
              className="adp-graph-edge"
              data-active={active}
              data-dimmed={Boolean(focus) && !active}
              onPointerEnter={() => setHoveredRelIdx(edge.index)}
              onPointerLeave={() => setHoveredRelIdx(null)}
              onClick={() => selectRel(edge.index)}
            >
              <path className="adp-graph-edge-hit" d={edge.d} />
              <path
                className="adp-graph-edge-path"
                d={edge.d}
                markerEnd={`url(#${uid}-arrow-${active ? 'active' : 'idle'})`}
              />
            </g>
          );
        })}

        {edges.map((edge) => {
          if (!edge) return null;
          const active = isEdgeActive(edge.rel, edge.index);
          return (
            <g
              key={`label-${edge.index}`}
              className="adp-graph-label"
              transform={`translate(${edge.labelAt.x} ${edge.labelAt.y})`}
              data-active={active}
              data-dimmed={Boolean(focus) && !active}
              role="button"
              tabIndex={0}
              aria-label={`${nameOf(edge.rel.from)} 对 ${nameOf(edge.rel.to)}：${edge.rel.label}`}
              aria-pressed={selectedRelIdx === edge.index}
              onPointerEnter={() => setHoveredRelIdx(edge.index)}
              onPointerLeave={() => setHoveredRelIdx(null)}
              onClick={() => selectRel(edge.index)}
              onKeyDown={activateOnKey(() => selectRel(edge.index))}
            >
              <rect
                className="adp-graph-label-pill"
                x={-edge.labelW / 2}
                y={-10.5}
                width={edge.labelW}
                height={21}
                rx={10.5}
              />
              <text className="adp-graph-label-text" textAnchor="middle" dy="0.36em">
                {edge.labelText}
              </text>
            </g>
          );
        })}

        {characters.map((c, idx) => {
          const pos = positions.get(c.id);
          if (!pos) return null;
          const portrait = characterPortraits.get(c.id);
          const related = isNodeRelated(c.id);
          const active =
            focus?.kind === 'char'
              ? focus.id === c.id
              : focusRel
                ? focusRel.from === c.id || focusRel.to === c.id
                : false;
          return (
            <g
              key={c.id}
              className="adp-graph-node"
              transform={`translate(${pos.x} ${pos.y})`}
              data-selected={selectedCharId === c.id}
              data-active={active}
              data-dimmed={!related}
              data-lead={idx === 0}
              role="button"
              tabIndex={0}
              aria-label={`${c.name}，${c.archetype}`}
              aria-pressed={selectedCharId === c.id}
              onPointerEnter={() => setHoveredCharId(c.id)}
              onPointerLeave={() => setHoveredCharId(null)}
              onPointerDown={(e) => handleNodePointerDown(e, c.id)}
              onPointerMove={handleNodePointerMove}
              onPointerUp={(e) => handleNodePointerEnd(e, c.id, false)}
              onPointerCancel={(e) => handleNodePointerEnd(e, c.id, true)}
              onKeyDown={activateOnKey(() => selectChar(c.id))}
            >
              <rect
                className="adp-graph-node-card"
                x={-NODE_W / 2}
                y={-NODE_H / 2}
                width={NODE_W}
                height={NODE_H}
                rx={14}
                filter={`url(#${uid}-shadow)`}
              />
              {portrait ? (
                <image
                  href={portrait}
                  x={AVATAR_CX - AVATAR_R}
                  y={-AVATAR_R}
                  width={AVATAR_R * 2}
                  height={AVATAR_R * 2}
                  preserveAspectRatio="xMidYMid slice"
                  clipPath={`url(#${uid}-avatar)`}
                />
              ) : (
                <>
                  <circle className="adp-graph-avatar" cx={AVATAR_CX} cy={0} r={AVATAR_R} />
                  <text className="adp-graph-avatar-text" x={AVATAR_CX} textAnchor="middle" dy="0.36em">
                    {c.name.trim().slice(0, 1)}
                  </text>
                </>
              )}
              <circle className="adp-graph-avatar-ring" cx={AVATAR_CX} cy={0} r={AVATAR_R} />
              <text className="adp-graph-node-name" x={NODE_TEXT_X} y={-12}>
                {clampUnits(c.name, 9.4)}
              </text>
              <text className="adp-graph-node-role" x={NODE_TEXT_X} y={5}>
                {clampUnits(c.archetype, 11)}
              </text>
              <text className="adp-graph-node-note" x={NODE_TEXT_X} y={22}>
                {clampUnits(c.motivation, 11)}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="adp-inspector" aria-live="polite">
        {focusRel ? (
          <>
            <div className="adp-inspector-id">
              <div className="adp-inspector-who">
                <span className="adp-inspector-name">
                  {nameOf(focusRel.from)}
                  <ArrowRight size={13} aria-hidden="true" />
                  {nameOf(focusRel.to)}
                </span>
                <span className="adp-inspector-role">{focusRel.label}</span>
              </div>
            </div>
            <p className="adp-inspector-text" title={focusRel.tension}>
              {focusRel.tension}
            </p>
          </>
        ) : focusChar ? (
          <>
            <div className="adp-inspector-id">
              {focusPortrait ? (
                <img className="adp-avatar" src={focusPortrait} alt="" />
              ) : (
                <span className="adp-avatar">{focusChar.name.trim().slice(0, 1)}</span>
              )}
              <div className="adp-inspector-who">
                <span className="adp-inspector-name">{focusChar.name}</span>
                <span className="adp-inspector-role">{focusChar.archetype}</span>
              </div>
            </div>
            <dl className="adp-inspector-facts">
              <div>
                <dt>外貌</dt>
                <dd title={focusChar.appearance}>{focusChar.appearance}</dd>
              </div>
              <div>
                <dt>动机</dt>
                <dd title={focusChar.motivation}>{focusChar.motivation}</dd>
              </div>
              <div>
                <dt>弧光</dt>
                <dd title={focusChar.arc}>{focusChar.arc}</dd>
              </div>
            </dl>
          </>
        ) : (
          <p className="adp-inspector-hint">点击人物或关系线查看详情，拖动卡片可以调整布局。</p>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Story tension curve
// ---------------------------------------------------------------------------

const CURVE_W = 960;
const CURVE_H = 172;
const CURVE_TOP = 38;
const CURVE_BASE = 128;

function StoryTensionCurve({
  shots,
  activeShotIdx,
  onSelectShot,
}: {
  shots: AdaptedShotSpec[];
  activeShotIdx: number | null;
  onSelectShot: (idx: number) => void;
}) {
  const uid = useId().replace(/:/g, '');
  const { points, lineD, areaD, columnW } = useMemo(() => {
    const padX = 48;
    const count = Math.max(1, shots.length);
    const pts = shots.map((shot, idx) => {
      const score = clamp(shot.tensionScore ?? 60, 20, 100);
      const x = count === 1 ? CURVE_W / 2 : padX + (idx * (CURVE_W - padX * 2)) / (count - 1);
      const y = CURVE_BASE - ((score - 15) / 85) * (CURVE_BASE - CURVE_TOP);
      return { x, y, shot, idx };
    });
    if (!pts.length) return { points: pts, lineD: '', areaD: '', columnW: 0 };
    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const mid = (pts[i].x + pts[i + 1].x) / 2;
      d += ` C ${mid} ${pts[i].y}, ${mid} ${pts[i + 1].y}, ${pts[i + 1].x} ${pts[i + 1].y}`;
    }
    return {
      points: pts,
      lineD: d,
      areaD: `${d} L ${pts[pts.length - 1].x} ${CURVE_BASE} L ${pts[0].x} ${CURVE_BASE} Z`,
      columnW: count === 1 ? CURVE_W - padX * 2 : (CURVE_W - padX * 2) / (count - 1),
    };
  }, [shots]);

  return (
    <svg className="adp-curve" viewBox={`0 0 ${CURVE_W} ${CURVE_H}`} role="group" aria-label="情绪张力曲线">
      <defs>
        <linearGradient id={`${uid}-wash`} x1="0" y1="0" x2="0" y2="1">
          <stop className="adp-curve-wash-top" offset="0%" />
          <stop className="adp-curve-wash-bottom" offset="100%" />
        </linearGradient>
      </defs>

      <line className="adp-curve-base" x1={0} y1={CURVE_BASE} x2={CURVE_W} y2={CURVE_BASE} />
      {areaD && <path d={areaD} fill={`url(#${uid}-wash)`} />}
      {lineD && <path className="adp-curve-line" d={lineD} />}

      {points.map((pt) => {
        const active = activeShotIdx === pt.idx;
        const label = `S${String(pt.shot.index).padStart(2, '0')}`;
        return (
          <g
            key={pt.shot.index}
            className="adp-curve-point"
            data-active={active}
            role="button"
            tabIndex={0}
            aria-label={`${label} ${pt.shot.title}`}
            aria-pressed={active}
            onClick={() => onSelectShot(pt.idx)}
            onKeyDown={activateOnKey(() => onSelectShot(pt.idx))}
          >
            <rect
              className="adp-curve-hit"
              x={pt.x - columnW / 2}
              y={0}
              width={columnW}
              height={CURVE_H}
            />
            <line className="adp-curve-stem" x1={pt.x} y1={pt.y} x2={pt.x} y2={CURVE_BASE} />
            {active && <circle className="adp-curve-halo" cx={pt.x} cy={pt.y} r={11} />}
            <circle className="adp-curve-dot" cx={pt.x} cy={pt.y} r={active ? 5 : 3.5} />
            {pt.shot.stage && (
              <text className="adp-curve-stage" x={pt.x} y={pt.y - 14} textAnchor="middle">
                {STAGE_LABEL[pt.shot.stage]}
              </text>
            )}
            <text className="adp-curve-index" x={pt.x} y={CURVE_BASE + 22} textAnchor="middle">
              {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function BreakdownPanel({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="adp-breakdown">
      <div className="adp-stage" role="region" aria-label={label} tabIndex={0}>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Studio
// ---------------------------------------------------------------------------

export function AdaptStudio() {
  const navigate = useNavigate();
  const { app, home, cloud, remake: { studio: t } } = useI18n();
  const locale = useAppStore(s => s.locale);
  const isZh = locale === 'zh-CN';
  const steps = [t.breakdown, t.cast, t.shoot];
  const videoUrlRef = useRef<HTMLTextAreaElement>(null);
  const storyRef = useRef<HTMLTextAreaElement>(null);
  const historyRequest = useRef(0);
  const catalog = useProductionModels();
  const pushToast = useAppStore((s) => s.pushToast);
  const refreshProjects = useAppStore((s) => s.refreshProjects);

  const rootRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const [boot] = useState<BootTarget | null>(readBootTarget);
  const [restoring, setRestoring] = useState(Boolean(boot));

  const account = useAppStore(s => s.accountStatus);
  const storage = useAppStore(s => s.preferences);
  const draftStore = sourceDraftStore(storage, cloudScope()?.generation.toString() ?? agentDraftScope(account), !isCloud() && Boolean(homeDraftKey(account)));
  const sourceDraft = useStore(draftStore);
  const { sourceTab, storyTitle, storyText, videoUrl } = sourceDraft;
  const [confirmClear, setConfirmClear] = useState<typeof sourceDraft | null>(null);
  const [libraryChars, setLibraryChars] = useState<RemakeLibraryItem[]>([]);
  const [videos, setVideos] = useState<{ id: string; file: File }[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const videoFile = videos.find(video => video.id === selectedVideoId)?.file;
  const [videoHash, setVideoHash] = useState<string | null>(null);
  const [lookup, setLookup] = useState<{ key: string; match: AdaptSessionSummary | null } | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeStatus, setAnalyzeStatus] = useState('');
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<AdaptAnalysis | null>(null);
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);

  const [selectedSugId, setSelectedSugId] = useState<string>('');
  const [useCustomOnly, setUseCustomOnly] = useState(false);
  const [preferenceHint, setPreferenceHint] = useState('');
  const [seenSuggestionTitles, setSeenSuggestionTitles] = useState<string[]>([]);
  const [regeneratingSuggestions, setRegeneratingSuggestions] = useState(false);
  const [customDirection, setCustomDirection] = useState('');
  const [liveAction, setLiveAction] = useState(true);
  const [shotCount, setShotCount] = useState<number | 'auto'>('auto');
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9'>('9:16');

  const [submittingDraft, setDrafting] = useState(false);
  const [recoveringDraft, setRecoveringDraft] = useState<string>();
  const drafting = submittingDraft || (!!recoveringDraft && recoveringDraft === analysis?.id);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draft, setDraft] = useState<AdaptDraft | null>(null);
  const [runs, setRuns] = useState<AdaptRunSummary[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [loadingRunId, setLoadingRunId] = useState<string | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [activeShotIdx, setActiveShotIdx] = useState<number | null>(0);
  const portraitLock = useRef<AbortController | null>(null);
  const [activePortrait, setActivePortrait] = useState<{ id: string; progress?: string }>();
  const [portraitErrors, setPortraitErrors] = useState(new Map<string, {
    name: string; model: string; message: string; remaining: number;
  }>());
  const [uploadingCharIds, setUploadingCharIds] = useState<Record<string, boolean>>({});
  const [openLibForCharId, setOpenLibForCharId] = useState<string | null>(null);
  const castFileRef = useRef<HTMLInputElement>(null);
  const castUploadTargetRef = useRef<string | null>(null);
  const shotRefs = useRef(new Map<number, HTMLElement>());

  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [workflow, setWorkflow] = useState<AdaptWorkflowResult | null>(null);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [activeStep, setActiveStep] = useState<WorkspaceStep>(1);

  const [preferences, setPreferences] = useState<AdaptProductionSettings | null>(null);
  // A new script on the same source must never change the open production's settings.
  const [scriptModelId, setScriptModelId] = useState<string>();
  const [directorChoice, setDirectorChoice] = useState<{ source: string; enabled: boolean }>();
  const showDirector = isCloud() && analysis?.directorAvailable === true;
  const directorPass = directorChoice && directorChoice.source === analysis?.id
    ? directorChoice.enabled : false;

  const [historySessions, setHistorySessions] = useState<AdaptSessionSummary[]>([]);
  const [historyState, setHistoryState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingHistoryId, setLoadingHistoryId] = useState<string | null>(null);

  const saverRef = useRef<ReturnType<typeof draftSaver> | null>(null);
  const latestDraftRef = useRef<AdaptDraft | null>(null);
  latestDraftRef.current = draft;
  const analysisIdRef = useRef<string | null>(null);
  analysisIdRef.current = analysis?.id ?? null;
  const sessionRequestRef = useRef(0);
  const nextVideoId = useRef(0);
  const hashRequestRef = useRef(0);

  useEffect(() => () => portraitLock.current?.abort(), [activeStep]);

  const adoptDraft = (next: AdaptDraft | null) => {
    portraitLock.current?.abort();
    setPortraitErrors(new Map());
    saverRef.current = next ? draftSaver(next, remakeApi.saveAdaptDraft) : null;
    latestDraftRef.current = next;
    setDraft(next);
  };

  const flushPendingSave = async () => {
    const saver = saverRef.current;
    if (!saver) return null;
    return saver.flush(() => saverRef.current === saver ? latestDraftRef.current : null);
  };
  const reportSaveFailure = () => pushToast(cloud.film.saveFailed, 'error');

  const syncSessionUrl = (id: string | null, runId: string | null) => {
    try {
      if (!isCloud() && id) localStorage.setItem(ACTIVE_SESSION_KEY, id);
      else if (!isCloud()) localStorage.removeItem(ACTIVE_SESSION_KEY);
      const url = new URL(window.location.href);
      url.searchParams.delete('adapt');
      if (id) url.searchParams.set('session', id);
      else url.searchParams.delete('session');
      if (id && runId) url.searchParams.set('run', runId);
      else url.searchParams.delete('run');
      const hub = isStudioEmbed() && !isStudioPaneEmbed() && window.parent !== window;
      window.history.replaceState(hub ? window.history.state : null, '', url.pathname + url.search);
      if (hub) {
        const path = tvRoute('/remake', url.searchParams).path;
        window.parent.postMessage({ type: 'opentv:route', path }, window.location.origin);
      }
    } catch {
      // ignore storage errors
    }
  };

  const refreshHistory = async () => {
    const request = ++historyRequest.current;
    setHistoryState('loading');
    try {
      const list = await remakeApi.listAdaptSessions();
      if (request !== historyRequest.current) return;
      setHistorySessions(list);
      setHistoryState('ready');
    } catch {
      if (request === historyRequest.current) setHistoryState('error');
    }
  };

  const refreshRuns = (analysisId: string) => {
    void remakeApi
      .getAdaptSession(analysisId)
      .then((state) => {
        if (analysisIdRef.current === analysisId) setRuns(state.runs);
      })
      .catch(() => {});
  };

  const applySession = (state: AdaptSessionDetail, landing: Landing) => {
    const wf = state.workflow;
    setAnalysis(state.analysis);
    adoptDraft(state.draft);
    setRuns(state.runs);
    setActiveRunId(state.activeRunId ?? state.draft?.runId ?? null);
    if (analysis?.id !== state.analysis.id) {
      setLiveAction(true);
      setShotCount('auto');
      setScriptModelId(undefined);
    }
    if (state.draft || wf) {
      const mode = wf?.videoModelMode ?? state.draft?.videoModelMode;
      setScriptModelId(mode === 'fixed' ? wf?.videoModel ?? state.draft?.recommendedVideoModel : undefined);
    }
    setWorkflow(wf);
    setSelectedCharId(null);
    setSelectedSugId(state.draft?.suggestionId || state.analysis.suggestions[0]?.id || '');
    setUseCustomOnly(false);
    setSeenSuggestionTitles(state.analysis.suggestions.map((s) => `${s.genreTag}：${s.title}`));
    if (state.analysis.aspectRatio === '16:9' || state.analysis.aspectRatio === '9:16') {
      setAspectRatio(state.analysis.aspectRatio);
    }
    setPreferences(wf?.videoModel && wf.imageModel && wf.audioModel ? {
      videoModelMode: wf.videoModelMode, imageModel: wf.imageModel, videoModel: wf.videoModel, audioModel: wf.audioModel,
      audioSyncMode: wf.audioSyncMode ?? 'tts', burnSubtitles: wf.burnSubtitles ?? false,
      directVideo: wf.directVideo, autoFilmReview: wf.autoFilmReview, autoRetake: wf.autoRetake,
    } : null);
    setActiveShotIdx(0);
    setOpenLibForCharId(null);
    const toSource = landing === 'source' || (landing === 'auto' && state.runs.length >= 2);
    setActiveStep(toSource ? 1 : wf ? 3 : state.draft ? 2 : 1);
  };

  const openSession = async (
    id: string,
    opts: { runId?: string; landing: Landing; silent?: boolean },
  ): Promise<OpenOutcome> => {
    const request = ++sessionRequestRef.current;
    setLoadingHistoryId(id);
    setAnalyzeError(null);
    setDraftError(null);
    setBuildError(null);
    try {
      await flushPendingSave();
      const state = await remakeApi.getAdaptSession(id, opts.runId);
      if (request !== sessionRequestRef.current) return 'superseded';
      applySession(state, opts.landing);
      return 'opened';
    } catch (err) {
      if (request !== sessionRequestRef.current) return 'superseded';
      if (!opts.silent) pushToast(remakeErrorMessage(err, t.openFailed), 'error');
      return 'failed';
    } finally {
      if (request === sessionRequestRef.current) setLoadingHistoryId(null);
    }
  };

  const openSource = (item: AdaptSessionSummary) =>
    openSession(item.analysisId, {
      runId: item.runCount === 1 ? item.latestRunId : undefined,
      landing: item.runCount >= 2 ? 'source' : 'latest',
    });

  const openRun = async (run: AdaptRunSummary) => {
    if (!analysis || loadingRunId) return;
    if (run.runId === activeRunId && draft) {
      setActiveStep(workflow ? 3 : 2);
      return;
    }
    setLoadingRunId(run.runId);
    try {
      await openSession(analysis.id, { runId: run.runId, landing: 'latest' });
    } finally {
      setLoadingRunId(null);
    }
  };

  const handleBackToHub = async () => {
    const request = ++sessionRequestRef.current;
    setLoadingHistoryId(null);
    try {
      await flushPendingSave();
    } catch {
      reportSaveFailure();
      return;
    }
    if (request !== sessionRequestRef.current) return;
    setAnalysis(null);
    setCustomDirection('');
    adoptDraft(null);
    setWorkflow(null);
    setRuns([]);
    setActiveRunId(null);
    setActiveStep(1);
    setAnalyzeError(null);
    setDraftError(null);
    setBuildError(null);
    setOpenLibForCharId(null);
    syncSessionUrl(null, null);
    refreshHistory();
  };

  const refreshLibrary = () => {
    void remakeApi
      .listLibrary({ kind: 'character' })
      .then((res) => setLibraryChars(res.items.filter((i) => Boolean(i.imageUrl))))
      .catch(() => {});
  };

  useEffect(() => {
    refreshLibrary();
    refreshHistory();
    let disposed = false;
    if (boot) {
      void (async () => {
        const landing: Landing = !boot.fromUrl ? 'auto' : boot.runId ? 'latest' : 'source';
        let outcome = await openSession(boot.id, { runId: boot.runId ?? undefined, landing, silent: true });
        // The adaptation named in the address may be gone while its source is still there.
        if (outcome === 'failed' && boot.runId) {
          outcome = await openSession(boot.id, { landing: 'source', silent: true });
        }
        if (disposed || outcome === 'superseded') return;
        if (outcome === 'failed') syncSessionUrl(null, null);
        setRestoring(false);
        if (outcome !== 'opened' || !boot.fromUrl || disposed) return;
        const direction = location.state?.adaptationDirection;
        if (typeof direction === 'string' && direction.trim()) {
          setCustomDirection(direction);
          setUseCustomOnly(true);
        }
        const pending = remakeApi.resumeDraft(boot.id, boot.runId);
        if (!pending) return;
        const request = sessionRequestRef.current;
        setRecoveringDraft(boot.id);
        try {
          const runId = await pending;
          if (!disposed && request === sessionRequestRef.current) {
            await openSession(boot.id, { runId, landing: 'latest' });
          }
        } catch (err) {
          if (!disposed && request === sessionRequestRef.current) setDraftError(remakeErrorMessage(err, t.openFailed, t.linkErrors));
        } finally {
          if (!disposed) setRecoveringDraft(undefined);
        }
      })();
    }
    return () => {
      disposed = true;
      void flushPendingSave().catch(reportSaveFailure);
    };
  }, []);

  useEffect(() => {
    if (!analysis?.id) return;
    syncSessionUrl(analysis.id, activeRunId);
    refreshHistory();
  }, [analysis?.id, activeRunId, draft?.adaptedTitle, workflow?.projectId]);

  useEffect(() => {
    const saver = saverRef.current;
    if (!draft?.analysisId || !saver?.dirty(draft)) return;
    const timer = window.setTimeout(() => {
      if (saverRef.current === saver) void flushPendingSave().catch(reportSaveFailure);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const scrape = cloudEnabled('YtDlpScrape');
  const scope = cloudScope();
  const capabilityState = useRemakeCapabilities(scrape);
  const capabilitiesLoading = capabilityState.loading;
  const platform = capabilityState.platform;
  const mode = capabilityState.validationMode;
  const { link, issue: linkIssue } = useMemo(
    () => (capabilitiesLoading ? { link: null, issue: null } as const : classifyVideoLink(videoUrl, mode)),
    [capabilitiesLoading, videoUrl, mode],
  );
  const linkLabel = capabilityState.directOnlyConfirmed ? cloud.directTab : t.kind.url;
  const allowPreview = !isApiMounted() && scrape;
  const videoLink = useLinkPreview(allowPreview && !analysis && sourceTab === 'link' ? link : null);
  const needsPreview = allowPreview && sourceTab === 'link' && !videoLink.preview;
  const lookupTarget = useMemo(() => {
    if (sourceTab === 'link') {
      // Never start a platform lookup or a download from a paste.
      if (platform) return null;
      return link ? { key: `link:${link}`, body: { videoUrl: link } } : null;
    }
    if (sourceTab === 'upload') {
      return videoHash ? { key: `upload:${videoHash}`, body: { fileHash: videoHash } } : null;
    }
    return null;
  }, [sourceTab, link, videoHash, platform]);
  const lookupKey = lookupTarget?.key ?? (platform && sourceTab === 'link' && link ? `link:${link}` : null);
  const inHub = !analysis;
  // The source text outlives this page in memory. Selected videos do not.
  const hasSourceText = Boolean(videoUrl.trim() || storyTitle.trim() || storyText.trim());
  useHostDraft('adapt', hasSourceText || (inHub && videos.length > 0), hasSourceText);

  // Quietly asks whether this exact source was broken down before. A hit only shows a hint;
  // reusing it stays the user's call.
  useEffect(() => {
    if (!lookupTarget || !inHub) return;
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        void remakeApi
          .lookupAdaptSource(lookupTarget.body, controller.signal)
          .then((res) => {
            if (controller.signal.aborted) return;
            setLookup({ key: lookupTarget.key, match: res.match });
          })
          .catch(() => {
            // Lookup is optional. Only a user action can start a download.
          });
      },
      sourceTab === 'link' ? LOOKUP_DEBOUNCE_MS : 0,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [lookupTarget, inHub, sourceTab]);

  const maxUnlockedStep: WorkspaceStep = workflow ? 3 : draft ? 2 : 1;
  const effectiveStep: WorkspaceStep = activeStep <= maxUnlockedStep ? activeStep : maxUnlockedStep;
  const view: 'hub' | 'workspace' | 'restoring' = analysis ? 'workspace' : restoring ? 'restoring' : 'hub';

  useEffect(() => {
    rootRef.current?.scrollIntoView({ block: 'start' });
  }, [view, effectiveStep]);

  // Step 1 人物关系图头像只使用明确对应该角色的抽帧；匹配不到时宁可显示首字头像，绝不按数组下标张冠李戴。
  const characterPortraits = useMemo(() => {
    const map = new Map<string, string>();
    if (!analysis) return map;
    const characters = Array.isArray(analysis.characters) ? analysis.characters : [];
    const beats = Array.isArray(analysis.beats) ? analysis.beats : [];
    const usedFrames = new Set<string>();
    for (const c of characters) {
      if (typeof c.portraitFrameIndex === 'number' && c.portraitFrameIndex >= 1) {
        const frameUrl = beats[c.portraitFrameIndex - 1]?.frameUrl;
        if (frameUrl) {
          map.set(c.id, frameUrl);
          usedFrames.add(frameUrl);
          continue;
        }
      }
      const name = c.name.trim();
      if (name.length >= 2) {
        const matchedBeat = beats.find(
          (b) => b.frameUrl && !usedFrames.has(b.frameUrl) && b.summary.includes(name),
        );
        if (matchedBeat?.frameUrl) {
          map.set(c.id, matchedBeat.frameUrl);
          usedFrames.add(matchedBeat.frameUrl);
        }
      }
    }
    return map;
  }, [analysis]);

  const lockedCastCount = useMemo(
    () => (draft ? draft.characters.filter((c) => Boolean(c.photoUrl || c.libraryItemId)).length : 0),
    [draft],
  );

  const selectedSug = useCustomOnly ? undefined : analysis?.suggestions.find(s => s.id === selectedSugId);
  // The cloud director resolves its own profile from the account and aspect ratio.
  const cloudAuto = !!scope && !scriptModelId;
  const defaultId = scope ? '' : recommendScriptVideo(catalog.videoModel, liveAction, liveAction ? undefined : selectedSug?.recommendedVideoModel)?.id ?? '';
  const liveCast = hasLiveCast(draft);
  const scriptVideo = catalog.videoModel.find(m => m.id === (scriptModelId ?? defaultId));
  const canDraftVideo = cloudAuto || !!scriptVideo;

  const sceneDurations = draft?.shots.some(s => s.lines !== undefined)
    ? draft.shots.map(s => s.durationSec) : undefined;
  const defaults = productionDefaults(catalog, draft?.recommendedVideoModel);
  // Defaults are applied when creating a new draft. Older sessions didn't opt into video review.
  const chosen = preferences ?? {
    ...defaults, videoModelMode: draft?.videoModelMode, videoModel: draft?.recommendedVideoModel || defaults.videoModel,
    autoFilmReview: workflow ? workflow.autoFilmReview === true : Boolean(draft?.videoModelMode),
    autoRetake: workflow?.autoFilmReview === true && workflow.autoRetake === true,
  };
  const effectiveDirect = !lockedCastCount && (chosen.directVideo ?? preferDirectScene(
    draft?.shots ?? [], catalog.videoModel.find(v => v.id === chosen.videoModel), !!chosen.imageModel,
  ));
  const effectiveAudioSyncMode = sceneDurations ? 'native' : chosen.audioSyncMode;
  const resolvedAutoVideo = !scope && chosen.videoModelMode === 'auto'
    ? recommendProductionVideo(catalog.videoModel, {
        durations: sceneDurations,
        direct: effectiveDirect,
        requireFrames: !effectiveDirect, liveCast,
        requireAudio: effectiveAudioSyncMode === 'native',
        preferredId: chosen.videoModel,
      })
    : undefined;
  const production: AdaptProductionSettings = {
    ...chosen, videoModel: resolvedAutoVideo?.id ?? chosen.videoModel,
    audioSyncMode: effectiveAudioSyncMode, directVideo: effectiveDirect,
  };

  const reuseMatch = !analyzing && lookup && lookup.key === lookupKey ? lookup.match : null;

  const busy = analyzing || loadingHistoryId !== null;
  const storyLength = storyText.trim().length;
  const { min, max } = storyLimits;
  const invalidLink = sourceTab === 'link' && linkIssue !== null;
  const offerUpload = invalidLink && linkIssue !== 'invalid';
  const canPickFile = sourceTab === 'upload' || offerUpload ||
    (sourceTab === 'link' && Boolean(videoLink.error || analyzeError));
  const storyHint = storyLength === 0 ? formatCopy(t.minLength, { min })
    : storyLength < min ? formatCopy(t.remaining, { count: storyLength, remaining: min - storyLength })
    : storyLength > max ? formatCopy(t.over, { count: storyLength - max, max })
    : formatCopy(t.count, { count: storyLength, max });
  const canAnalyze = !busy && !videoLink.loading && (
    sourceTab === 'link' ? !capabilitiesLoading && Boolean(link) :
    sourceTab === 'story' ? storyLength >= min && storyLength <= max :
    Boolean(videoFile)
  );
  const editSource = (change: Partial<typeof sourceDraft>) => {
    draftStore.setState(change);
    setAnalyzeError(null);
  };
  const example = useExampleReplacement(draftStore, { title: storyTitle, text: storyText },
    next => editSource({ storyTitle: next.title, storyText: next.text }));
  const changeSource = (tab: SourceTab) => {
    editSource({ sourceTab: tab });
    setDropActive(false);
  };

  const handleAnalyze = async ({ force = false }: { force?: boolean } = {}) => {
    if (!canAnalyze) return;
    if (needsPreview && !force) {
      setAnalyzeError(null);
      await videoLink.prepare();
      return;
    }
    setAnalyzing(true);
    setAnalyzeError(null);
    setLiveAction(true);
    setShotCount('auto');
    setScriptModelId(undefined);
    setDraftError(null);
    setBuildError(null);
    try {
      trackUiClick('remake', 'analyze_reference', { option_value: sourceTab });
      let result: { analysis: AdaptAnalysis; reused: boolean };
      if (sourceTab === 'link') {
        if (!link) return;
        setAnalyzeStatus(t.readingVideo);
        result = await remakeApi.analyzeReference({ videoUrl: link, previewId: videoLink.consume(), force }, { locale });
      } else if (sourceTab === 'story') {
        setAnalyzeStatus(t.readingStory);
        result = await remakeApi.analyzeReference({
          storyText: storyText.trim(),
          title: storyTitle.trim() || undefined,
          aspectRatio,
          force,
        });
      } else if (sourceTab === 'upload' && videoFile) {
        setAnalyzeStatus(t.readingVideo);
        result = await remakeApi.analyzeReference({ videoFile, fileHash: videoHash ?? undefined, force }, { locale });
      } else {
        return;
      }
      const res = result.analysis;
      if (result.reused) {
        // Hosted links skip lookup on paste. Offer the same reuse or fresh
        // analysis choice only after the explicit submission hits the cache.
        const legacy = isCloud() && res.sourceKind !== 'story' && (res.evidence?.version ?? 0) < 2;
        if ((platform || legacy) && lookupKey && !force) {
          const target = lookupTarget?.body ?? (link ? { videoUrl: link } : null);
          const hit = target && await remakeApi.lookupAdaptSource(target).catch(() => null);
          if (hit?.match?.analysisId === res.id) {
            setLookup({ key: lookupKey, match: hit.match });
            return;
          }
        }
        pushToast(t.reusedToast, 'info');
        // A reused source may already have adaptations; the full record brings them along.
        const outcome = await openSession(res.id, { landing: 'source', silent: true });
        if (outcome === 'opened') clearSourceDraft(draftStore, sourceDraft);
        if (outcome !== 'failed') return;
      }
      sessionRequestRef.current += 1;
      setAnalysis(res);
      adoptDraft(null);
      setWorkflow(null);
      setRuns([]);
      setActiveRunId(null);
      setPreferences(null);
      setSelectedCharId(null);
      setSelectedSugId(res.suggestions[0]?.id ?? '');
      setUseCustomOnly(false);
      setSeenSuggestionTitles(res.suggestions.map((s) => `${s.genreTag}：${s.title}`));
      if (res.aspectRatio === '16:9' || res.aspectRatio === '9:16') setAspectRatio(res.aspectRatio);
      setActiveStep(1);
      clearSourceDraft(draftStore, sourceDraft);
      if (!result.reused) {
        pushToast(formatCopy(t.success, { people: res.characters.length, ideas: res.suggestions.length }), 'success');
      }
    } catch (err) {
      const fallback = isCloud() ? t.linkErrors.ADAPT_ANALYSIS_FAILED : sourceTab === 'link' ? t.linkErrors.DOWNLOAD_FAILED : t.failed;
      setAnalyzeError(remakeErrorMessage(err, fallback, t.linkErrors));
    } finally {
      setAnalyzing(false);
      setAnalyzeStatus('');
    }
  };

  const handleRegenerateSuggestions = async () => {
    if (!analysis || regeneratingSuggestions) return;
    setRegeneratingSuggestions(true);
    setDraftError(null);
    try {
      const { suggestions } = await remakeApi.regenerateAdaptSuggestions(analysis.id, {
        excludeTitles: seenSuggestionTitles,
        preferenceHint: preferenceHint.trim() || undefined,
      });
      setAnalysis((prev) => (prev ? { ...prev, suggestions } : prev));
      setSeenSuggestionTitles((prev) => [
        ...prev,
        ...suggestions.map((s) => `${s.genreTag}：${s.title}`),
      ]);
      setUseCustomOnly(false);
      setSelectedSugId(suggestions[0]?.id ?? '');
      pushToast('已为你换上一批全新的 3 套改编方向', 'success');
    } catch (err) {
      setDraftError(remakeErrorMessage(err, '换一批建议失败，请稍后重试。', t.linkErrors));
    } finally {
      setRegeneratingSuggestions(false);
    }
  };

  const handleDraftScript = async () => {
    if (!analysis || drafting || !canDraftVideo) return;
    if (useCustomOnly && !customDirection.trim()) {
      setDraftError('你选择了「自己写改编方向」，请先写下你的改编故事或题材方向。');
      return;
    }
    setDrafting(true);
    setDraftError(null);
    setBuildError(null);
    try {
      trackUiClick('remake', 'draft_script', { aspect_ratio: aspectRatio });
      // Every script is a new adaptation, so the one open now is saved first and left as it is.
      await flushPendingSave();
      const result = await remakeApi.draftAdaptScript({
        analysisId: analysis.id,
        videoModel: scriptVideo?.id,
        videoModelMode: scriptModelId ? 'fixed' : 'auto',
        suggestionId: selectedSug?.id,
        useCustomOnly,
        customDirection: customDirection.trim() || undefined,
        targetStyle: liveAction ? LIVE_ACTION_STYLE : selectedSug?.visualStyle,
        shotCount,
        ...(showDirector && { directorPass }),
        aspectRatio,
      });
      adoptDraft(result);
      setDirectorChoice(undefined);
      setActiveRunId(result.runId ?? null);
      setWorkflow(null);
      setPreferences({ ...productionDefaults(catalog, result.recommendedVideoModel),
        videoModel: result.recommendedVideoModel, videoModelMode: result.videoModelMode });
      setActiveShotIdx(0);
      setActiveStep(2);
      refreshLibrary();
      refreshRuns(analysis.id);
      pushToast(
        runs.length > 0
          ? `已另存为新的改编版「${result.adaptedTitle}」，之前的 ${runs.length} 个改编版原样保留`
          : `已生成 ${result.characters.length} 个角色槽位与 ${result.shots.length} 镜改编剧本，可先定妆再开拍`,
        'success',
      );
    } catch (err) {
      setDraftError(remakeErrorMessage(err, '生成改编剧本草案失败，请重试。', t.linkErrors));
    } finally {
      setDrafting(false);
    }
  };

  const updateDraftChar = (charId: string, patch: Partial<AdaptedCharacterSpec>) => {
    if (patch.photoUrl || patch.libraryItemId) setPortraitErrors(prev => {
      if (!prev.has(charId)) return prev;
      const next = new Map(prev);
      next.delete(charId);
      return next;
    });
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            characters: prev.characters.map((c) => (c.id === charId ? { ...c, ...patch } : c)),
          }
        : prev,
    );
  };

  const handleAddCharacter = () => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextNum = prev.characters.length + 1;
      const newChar: AdaptedCharacterSpec = {
        id: `c${Date.now().toString(36).slice(-4)}`,
        name: `新增角色 ${nextNum}`,
        role: '关键配角',
        sourceCharacterName: '新增角色',
        description: '推动关键反转的新人物',
        visualPrompt: `Cinematic portrait of a charismatic drama supporting character, ${prev.visualStyle}, studio lighting, high detail, no text`,
        voiceStyle: '自然有辨识度',
      };
      return { ...prev, characters: [...prev.characters, newChar] };
    });
  };

  const handleRemoveCharacter = (charId: string) => {
    setDraft((prev) => {
      if (!prev || prev.characters.length <= 1) return prev;
      const remaining = prev.characters.filter((c) => c.id !== charId);
      const fallbackId = remaining[0].id;
      return {
        ...prev,
        characters: remaining,
        shots: prev.shots.map((s, i) => {
          const affectsCut = s.characterIds.includes(charId) || prev.shots[i + 1]?.characterIds.includes(charId);
          const filtered = s.characterIds.filter((id) => id !== charId);
          return { ...s, characterIds: filtered.length ? filtered : [fallbackId],
            cutToNext: affectsCut ? undefined : s.cutToNext };
        }),
      };
    });
  };

  const castModels = catalog.imageModel.filter(m => supportsCastPortrait(m, '3:4'));
  const castModel = castModels.find(m => m.id === production.imageModel);
  const scriptLocked = building || Boolean(isCloud() && workflow);
  const castBusy = Boolean(activePortrait || building || duplicating || Object.values(uploadingCharIds).some(Boolean));
  const generatePortraits = async (single?: AdaptedCharacterSpec) => {
    if (!draft || castBusy || !castModel) return;
    const missing = single ? [single] : draft.characters.filter(c => !c.photoUrl && !c.libraryItemId);
    const failed = await runPortraitQueue(portraitLock, missing, async (char, index) => {
      setActivePortrait({ id: char.id, progress: single ? undefined : `${index + 1}/${missing.length}` });
      const { item } = await remakeApi.generateCast({
        name: char.name, description: char.visualPrompt || char.description,
        styleHint: draft.visualStyle, imageModel: castModel.id, aspectRatio: '3:4',
      });
      if (!item?.id || !item.imageUrl) throw new Error('Missing portrait');
      return item;
    }, (char, item) => updateDraftChar(char.id, { libraryItemId: item.id, photoUrl: item.imageUrl ?? undefined }));
    if (failed === undefined) return;
    setActivePortrait(undefined);
    if (!failed || failed.remaining + 1 < missing.length) refreshLibrary();
    if (failed) {
      const { item: char, error, remaining } = failed;
      setPortraitErrors(prev => new Map(prev).set(char.id, {
        name: char.name, model: castModel.displayName, remaining,
        message: error instanceof AdaptJobError
          ? remakeErrorMessage(error, t.linkErrors.GENERATION_FAILED, t.linkErrors)
          : portraitError(error),
      }));
      requestAnimationFrame(() => document.getElementById('adapt-cast-error-' + char.id)?.scrollIntoView({ block: 'center' }));
    }
  };

  const handleUploadCharPortrait = async (charId: string, file: File) => {
    if (!analysis || castBusy || portraitLock.current) return;
    setUploadingCharIds((prev) => ({ ...prev, [charId]: true }));
    try {
      const { photoUrl } = await remakeApi.uploadAdaptCastImage(analysis.id, file);
      updateDraftChar(charId, { photoUrl, libraryItemId: undefined });
      pushToast('已上传角色参考图', 'success');
    } catch (err) {
      pushToast(remakeErrorMessage(err, '上传角色图片失败'), 'error');
    } finally {
      setUploadingCharIds((prev) => ({ ...prev, [charId]: false }));
    }
  };

  const bindLibraryActor = (char: AdaptedCharacterSpec, item: RemakeLibraryItem) => {
    updateDraftChar(char.id, {
      libraryItemId: item.id,
      photoUrl: item.imageUrl ?? undefined,
    });
    setOpenLibForCharId(null);
    pushToast(`已为「${char.name}」绑定角色库演员「${item.name}」`, 'success');
  };

  const updateDraftShot = (shotIndex: number, patch: Partial<AdaptedShotSpec>) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            shots: prev.shots.map((s) => (s.index === shotIndex ? { ...s, ...patch } : s)),
          }
        : prev,
    );
  };

  const removeDraftShot = (shotIndex: number) => {
    setDraft((prev) => {
      if (!prev || prev.shots.length <= 2) return prev;
      const nextShots = prev.shots
        .filter((s) => s.index !== shotIndex)
        .map((s, i) => ({
          ...s, index: i + 1,
          cutToNext: s.index === shotIndex - 1 ? undefined : s.cutToNext,
        }));
      return { ...prev, shots: nextShots };
    });
  };

  const focusShot = (idx: number) => {
    setActiveShotIdx(idx);
    shotRefs.current.get(idx)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleReplan = async () => {
    if (!analysis || !draft?.runId || building) return;
    setBuilding(true);
    setBuildError(null);
    try {
      const saved = await flushPendingSave();
      if (!saved) return;
      const submitted = latestDraftRef.current;
      const next = await remakeApi.replanAdaptDraft({
        analysisId: analysis.id, runId: draft.runId, videoModel: production.videoModel,
        draft: { ...saved, videoModelMode: production.videoModelMode },
      });
      refreshRuns(analysis.id);
      if (latestDraftRef.current !== submitted) {
        pushToast('已另存重排版，可在原片下查看。当前编辑已保留。', 'info');
        return;
      }
      adoptDraft(next);
      setActiveRunId(next.runId ?? null);
      setWorkflow(null);
      setActiveShotIdx(0);
      pushToast('已按新模型重排，原版已保留。请核对分镜后再开拍。', 'success');
    } catch (err) {
      setBuildError(remakeErrorMessage(err, '重排失败，已保留原稿。请重试或换用其他模型。', t.linkErrors));
    } finally {
      setBuilding(false);
    }
  };

  const handleBuildWorkflow = async () => {
    if (!analysis || !draft || building) return;
    trackUiClick('remake', 'build_workflow', {
      aspect_ratio: draft.aspectRatio,
      shot_count: draft.shots.length,
    });
    setBuilding(true);
    setBuildError(null);
    try {
      const saved = await flushPendingSave();
      if (!saved) return;
      const result = await remakeApi.buildAdaptWorkflow({
        analysisId: analysis.id,
        runId: saved.runId,
        suggestionId: saved.suggestionId,
        customDirection: customDirection.trim() || undefined,
        targetStyle: saved.visualStyle,
        shotCount: saved.shots.length,
        aspectRatio: saved.aspectRatio,
        directVideo: production.directVideo,
        autoFilmReview: Boolean(production.autoFilmReview),
        autoRetake: Boolean(production.autoFilmReview && production.autoRetake),
        audioSyncMode: production.audioSyncMode,
        burnSubtitles: production.burnSubtitles,
        imageModel: production.imageModel || undefined,
        audioModel: production.audioModel || undefined,
        videoModel: production.videoModel || undefined,
        videoModelMode: production.videoModelMode,
        draft: saved,
      });
      setWorkflow(result);
      setActiveStep(3);
      void refreshProjects();
      refreshRuns(analysis.id);
      pushToast(
        isCloud() ? cloud.film.next : production.directVideo ? '剧本已就绪，可直接按段落生成视频' :
          `已带图搭建 ${result.nodeCount} 节点工作流（${result.lockedCastCount}/${result.characters.length} 角色已定妆锁定）`,
        'success',
      );
    } catch (err) {
      setBuildError(remakeErrorMessage(err, '生成改编工作流失败，请重试。', { PORTRAIT_INPUT_REVIEW: t.editedPortraitAuto }));
    } finally {
      setBuilding(false);
    }
  };

  const handleDuplicateRun = async () => {
    if (!analysis || !draft?.runId || duplicating) return;
    setDuplicating(true);
    setBuildError(null);
    try {
      await flushPendingSave();
      const copy = await remakeApi.duplicateAdaptRun(analysis.id, draft.runId);
      adoptDraft(copy);
      setActiveRunId(copy.runId ?? null);
      setWorkflow(null);
      setPreferences({ ...productionDefaults(catalog, copy.recommendedVideoModel),
        videoModel: copy.recommendedVideoModel, videoModelMode: copy.videoModelMode });
      setActiveShotIdx(0);
      setActiveStep(2);
      refreshRuns(analysis.id);
      pushToast('已复制为新的改编版，定妆照和剧本都带过来了，已开拍的那一版不受影响', 'success');
    } catch (err) {
      pushToast(remakeErrorMessage(err, '复制改编版失败，请重试。'), 'error');
    } finally {
      setDuplicating(false);
    }
  };

  const handleCopyBrief = async () => {
    if (!workflow) return;
    try {
      await navigator.clipboard.writeText(workflow.agentBrief);
      setCopiedBrief(true);
      pushToast('已复制 Agent 导演指令，进画布发给右侧 Agent 即可接管跑片', 'success');
      window.setTimeout(() => setCopiedBrief(false), 2000);
    } catch {
      pushToast('复制失败，请手动复制', 'warning');
    }
  };

  // Only the checked file is hashed, looked up and sent for analysis.
  const selectVideo = (video?: (typeof videos)[number]) => {
    setAnalyzeError(null);
    if (video?.id === selectedVideoId) return;
    setSelectedVideoId(video?.id ?? null);
    setVideoHash(null);
    const request = ++hashRequestRef.current;
    if (video && !isCloud()) void sha256Hex(video.file).then(hash => {
      if (request === hashRequestRef.current) setVideoHash(hash);
    }).catch(() => {});
  };

  const addVideos = (files: FileList | null) => {
    if (busy || !files?.length) return;
    const added = Array.from(files);
    for (const file of added) {
      const error = validateVideo(file);
      if (error) {
        setAnalyzeError(t[error]);
        return;
      }
    }
    const entries = added.map(file => ({ id: String(++nextVideoId.current), file }));
    setVideos([...videos, ...entries]);
    selectVideo(entries[0]);
  };

  const removeVideo = (id: string) => {
    const remaining = videos.filter(video => video.id !== id);
    setVideos(remaining);
    if (id === selectedVideoId) selectVideo(remaining[0]);
  };

  const handleVideoDrop = (e: ReactDragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDropActive(false);
    addVideos(e.dataTransfer.files);
  };

  // ---------- Restoring the last open project ----------

  if (view === 'restoring') {
    return (
      <div ref={rootRef} className="adp-root" data-view="restoring">
        <div className="adp-boot" role="status">
          <Loader2 size={18} className="adp-spin" aria-hidden="true" />
          <span>{t.opening}</span>
        </div>
      </div>
    );
  }

  // ---------- View 1 · Hub ----------

  if (!analysis) {
    const hasHistory = historySessions.length > 0;
    const hasDraft = sourceTab === 'story' ? Boolean(storyTitle || storyText)
      : sourceTab === 'link' && Boolean(videoUrl);
    const clearDraftButton = hasDraft && (
      <Button type="button" size="sm" variant="ghost" disabled={busy}
        data-testid="adapt-clear-draft" onClick={() => setConfirmClear(sourceDraft)}>
        {t.clearDraft}
      </Button>
    );
    const reuseSource = async () => {
      if (reuseMatch && await openSession(reuseMatch.analysisId, { landing: 'source' }) === 'opened') {
        clearSourceDraft(draftStore, sourceDraft);
      }
    };
    return (
      <div ref={rootRef} className="adp-root" data-view="hub" data-testid="adapt-hub">
        <ConfirmDialog
          open={confirmClear === sourceDraft}
          title={t.clearDraft}
          description={t.clearDraftHint}
          confirmLabel={t.clearDraft}
          cancelLabel={app.cancel}
          closeLabel={app.close}
          testId="adapt-clear-dialog"
          onCancel={() => setConfirmClear(null)}
          onConfirm={() => {
            clearSourceDraft(draftStore, sourceDraft);
            setAnalyzeError(null);
            setConfirmClear(null);
          }}
        />
        <section className="adp-hub-hero" aria-labelledby="adp-hub-title">
          <div className="adp-poster-strip" aria-hidden="true">
            <div className="adp-poster-track" style={{ '--poster-count': POSTER_STILLS.length } as React.CSSProperties}>
              {[0, 1].map(copy => (
                <div className="adp-poster-set" key={copy}>
                  {POSTER_STILLS.map(({ name, focus }) => (
                    <img
                      key={name}
                      src={productMediaUrl(`/stills/${name}.webp`)}
                      style={{ objectPosition: focus }}
                      alt=""
                      decoding="async"
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div className="adp-hub-intro">
            <h1 id="adp-hub-title" className="adp-hub-title">
              {t.title}
            </h1>
            <p className="adp-hub-sub">{capabilityState.directOnlyConfirmed ? cloud.adaptIntro : t.subtitle}</p>
          </div>

          <div className="adp-composer">
            <Tabs
              variant="pill"
              size="sm"
              className="adp-tabs otv-od-tabs-scroll"
              value={sourceTab}
              onValueChange={(v) => changeSource(v as SourceTab)}
            >
              <TabsList aria-label={t.sources}>
                <TabsIndicator />
                <TabsTrigger disabled={busy} value="link" icon={<Link2 size={14} />}>{linkLabel}</TabsTrigger>
                <TabsTrigger disabled={busy} value="upload" icon={<Upload size={14} />}>{t.kind.upload}</TabsTrigger>
                <TabsTrigger disabled={busy} value="story" icon={<FileText size={14} />}>{t.kind.story}</TabsTrigger>
              </TabsList>
            </Tabs>

            {sourceTab === 'story' && (
              <label className="otv-composer-card adp-story-title-field">
                <Input
                  className="adp-story-title-wrap"
                  inputClassName="adp-story-title"
                  type="text"
                  onKeyDown={example.onKeyDown}
                  value={storyTitle}
                  disabled={busy}
                  maxLength={256}
                  onChange={(e) => {
                    example.recordEdit({ title: e.target.value, text: storyText });
                    editSource({ storyTitle: e.target.value });
                  }}
                  placeholder={t.optionalTitle}
                  aria-label={t.storyTitle}
                />
              </label>
            )}

            <div className="otv-composer-card adp-composer-card" data-dragging={dropActive || undefined}>
              {sourceTab === 'link' && (
                <div className="adp-field">
                  <Link2 size={16} aria-hidden="true" />
                  <textarea
                    ref={videoUrlRef}
                    rows={1}
                    inputMode="url"
                    disabled={busy}
                    value={videoUrl}
                    onChange={e => editSource({ videoUrl: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' || e.nativeEvent.isComposing || busy) return;
                      e.preventDefault();
                      if (reuseMatch) void reuseSource();
                      else void handleAnalyze();
                    }}
                    placeholder={scrape ? t.urlHint : capabilityState.directOnlyConfirmed ? cloud.direct : cloud.platformHint}
                    aria-label={linkLabel}
                    aria-invalid={invalidLink}
                    aria-describedby={reuseMatch ? undefined : 'adp-source-status'}
                    data-testid="adapt-link-input"
                  />
                  {videoUrl && (
                    <Button type="button" variant="ghost" size="sm" icon={<Close size={15} />}
                      aria-label={t.clearUrl} disabled={busy} onClick={() => {
                        editSource({ videoUrl: '' });
                        videoUrlRef.current?.focus();
                      }} />
                  )}
                </div>
              )}

              {sourceTab === 'story' && (
                <textarea
                  ref={storyRef}
                  className="adp-story-text"
                  onKeyDown={example.onKeyDown}
                  value={storyText}
                  disabled={busy}
                  onChange={(e) => {
                    example.recordEdit({ title: storyTitle, text: e.target.value });
                    editSource({ storyText: e.target.value });
                  }}
                  placeholder={t.storyHint}
                  aria-label={t.storyBody}
                  aria-describedby="adp-source-status"
                  aria-invalid={storyLength > max}
                  data-testid="adapt-story-input"
                />
              )}

              {canPickFile && (
                <input
                  ref={fileInputRef}
                  type="file"
                  hidden
                  multiple
                  accept=".mp4,.mov,.webm,.m4v,.mkv"
                  onChange={(e) => {
                    if (e.target.files?.length && sourceTab === 'link') changeSource('upload');
                    addVideos(e.target.files);
                    e.target.value = '';
                  }}
                />
              )}
              {sourceTab === 'upload' && (
                <>
                  <div
                    className="adp-drop-wrap"
                    data-dragging={dropActive}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (!busy) setDropActive(true);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropActive(false);
                    }}
                    onDrop={handleVideoDrop}
                  >
                    <ComposerAttachmentTray
                      items={videos.map(({ id, file }) => ({ id, name: file.name, sizeBytes: file.size, kind: 'video' }))}
                      isZh={isZh}
                      selection={{
                        id: selectedVideoId ?? '',
                        onSelect: id => selectVideo(videos.find(video => video.id === id)),
                        disabled: busy,
                      }}
                      onRemove={busy ? undefined : removeVideo}
                      onClear={busy ? undefined : () => { setVideos([]); selectVideo(); }}
                    />
                    <Button
                      type="button"
                      variant="plain"
                      disabled={busy}
                      className="adp-drop"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <span className="adp-drop-icon"><Upload size={16} aria-hidden="true" /></span>
                      <span className="adp-drop-title">
                        {dropActive ? t.dropHere : videos.length ? t.addVideo : t.drop}
                      </span>
                    </Button>
                    <span className="adp-note">{videos.length ? t.selectVideo : t.fileHint}</span>
                  </div>
                </>
              )}

              {reuseMatch && (
                <Alert
                  variant="neutral"
                  data-testid="adapt-reuse-hint"
                  description={formatCopy(t.reused, { title: reuseMatch.adaptedTitle || reuseMatch.sourceTitle })}
                  action={
                    <span className="adp-row">
                      {clearDraftButton}
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        loading={loadingHistoryId === reuseMatch.analysisId}
                        disabled={loadingHistoryId !== null}
                        onClick={() => void reuseSource()}
                        data-testid="adapt-reuse-btn"
                      >
                        {t.reuse}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={loadingHistoryId !== null}
                        onClick={() => void handleAnalyze({ force: true })}
                        data-testid="adapt-reanalyze-btn"
                      >
                        {t.again}
                      </Button>
                    </span>
                  }
                />
              )}

              {videoLink.preview && !reuseMatch && (
                <div className="adp-video-preview" role="status" data-testid="adapt-link-preview">
                  {videoLink.preview.cover && <img src={videoLink.preview.cover} alt="" />}
                  <strong>{videoLink.preview.title}</strong>
                  <span>{sourceClock(videoLink.preview.durationSec)}</span>
                </div>
              )}
              {videoLink.error && !reuseMatch && !videoLink.loading && !analyzing && (
                <Alert variant="error"
                  description={t.linkErrors[videoLink.error as keyof typeof t.linkErrors] ?? t.linkErrors.DOWNLOAD_FAILED}
                  action={<Button type="button" variant="secondary" size="sm" disabled={busy}
                    onClick={() => fileInputRef.current?.click()}>{cloud.chooseLocal}</Button>} />
              )}
              {analyzeError && (
                <Alert
                  variant="error"
                  description={analyzeError}
                  action={
                    sourceTab === 'link' ? (
                      <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => fileInputRef.current?.click()}>
                        {cloud.chooseLocal}
                      </Button>
                    ) : undefined
                  }
                />
              )}

              {!reuseMatch && (
                <div className="adp-composer-foot">
                  <div className="adp-row">
                    <span className="adp-note" id="adp-source-status" role="status"
                      data-error={invalidLink || (sourceTab === 'story' && storyLength > max)}>
                      {analyzing ? <>{analyzeStatus} <ElapsedTime /></>
                        : videoLink.loading ? <>{t.previewBusy} <ElapsedTime /></>
                        : offerUpload && linkIssue === 'unsupported' ? cloud.unsupportedPage
                        : offerUpload ? (linkIssue === 'bilibili' ? cloud.bilibiliPage : cloud.directOnly)
                        : invalidLink ? t.invalidUrl
                        : needsPreview && link ? t.previewHint
                        : sourceTab === 'story' ? storyHint
                        : formatCopy(t.limit, { seconds: MAX_EPISODE_SEC })}
                    </span>
                    {clearDraftButton}
                  </div>
                  {offerUpload ? (
                    <Button type="button" variant="primary" size="md" icon={<Upload size={15} />}
                      disabled={busy} onClick={() => fileInputRef.current?.click()} data-testid="adapt-switch-upload">
                      {cloud.chooseLocal}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="primary"
                      size="md"
                      disabled={!canAnalyze}
                      loading={analyzing || videoLink.loading || (sourceTab === 'link' && capabilitiesLoading && Boolean(videoUrl.trim()))}
                      onClick={() => void handleAnalyze()}
                      data-testid="adapt-analyze-btn"
                    >
                      {analyzing ? t.analyzing : needsPreview ? t.previewLink : t.submit}
                    </Button>
                  )}
                </div>
              )}
            </div>

            {sourceTab === 'story' && (
              <StoryExamples draft={sourceDraft} storyRef={storyRef} example={example} busy={busy} />
            )}
          </div>
        </section>

        {(hasHistory || historyState !== 'ready') && (
          <section className="adp-gallery" aria-labelledby="adp-gallery-title">
            <h2 id="adp-gallery-title" className="adp-section-title">{home.recentProjects}</h2>
            {historyState === 'error' && (
              <Alert variant="error" description={t.historyError}
                action={<Button variant="secondary" size="sm" onClick={refreshHistory}>{t.retry}</Button>} />
            )}
            {historyState === 'loading' && !hasHistory && (
              <div className="otv-recent-track" aria-busy="true">
                {[0, 1, 2, 3].map(idx => <div key={idx} className="adp-proj-skeleton" />)}
              </div>
            )}
            {hasHistory && (
              <RecentProjectTrack items={historySessions.map((item, index) => {
                const versions = item.runCount > 0 ? formatCopy(t.versions, { count: item.runCount }) : t.none;
                const latest = item.runCount > 0
                  ? `${t.recent} · ${item.adaptedTitle || t.untitledRun} · ${item.stage === 'ready' ? t.ready : t.draft}`
                  : t.choose;
                const fallback = defaultProjectCover(index);
                return {
                  id: item.analysisId,
                  name: item.adaptedTitle || (item.sourceTitle === 'AdaptStudio' ? t.kind[item.sourceKind] : item.sourceTitle) || t.untitled,
                  updatedAt: item.updatedAt,
                  sources: item.coverUrl ? [item.coverUrl, fallback] : [fallback],
                  details: [t.kind[item.sourceKind], item.aspectRatio, versions, latest].filter(Boolean).join(' · '),
                  testId: `adapt-project-card-${item.analysisId}`,
                  loading: loadingHistoryId === item.analysisId,
                  disabled: busy,
                  onOpen: () => void openSource(item),
                };
              })} />
            )}
          </section>
        )}

        {!hasHistory && historyState === 'ready' && (
          <div className="adp-empty">
            <span className="adp-empty-title">{t.empty}</span>
            <span className="adp-note">{t.emptyHint}</span>
          </div>
        )}
      </div>
    );
  }

  // ---------- View 2 · Workspace ----------

  // The breakdown page belongs to the source; the later steps belong to one adaptation of it.
  const projectTitle =
    effectiveStep === 1
      ? analysis.sourceTitle
      : draft?.adaptedTitle || workflow?.adaptedTitle || analysis.sourceTitle;
  const draftVideo = catalog.videoModel.find(m => m.id === production.videoModel);
  const replan = !isCloud() && !!draft?.runId && !!sceneDurations && supportsTimedTakes(draftVideo) &&
    !fitsScene(draftVideo, sceneDurations) && (production.directVideo || !requiresDirect(draftVideo));
  const timings = draft?.shots.map(shot => planShotTiming(shot, replan ? undefined : draftVideo)) ?? [];
  const draftRuntime = runtimeSec(timings);
  const portraitRisk = !isCloud() && editedPortraitRisk(production.videoModel, liveCast, production.directVideo);
  const badTiming = isCloud() && draft?.shots.find(s => {
    const sections = dialogueSections(s);
    return sections && s.lines && !prepareSceneDialogue(s.dialogue, s.lines, s.durationSec, sections).ok;
  });
  const limitWarning = isCloud() ? (badTiming ? cloud.film.dialogueTiming(badTiming.index) :
    draft && draft.shots.length > 60 ? cloud.film.limit : '') : portraitRisk && production.videoModelMode === 'auto' ? t.editedPortraitAuto : !draftVideo ? '原视频模型当前不可用，请在「模型与声音设置」更换模型。' :
    !production.directVideo && requiresDirect(draftVideo) ? '定妆后需首帧生视频，请更换支持首帧的视频模型。' :
    sceneDurations && !fitsScene(draftVideo, sceneDurations)
      ? (replan ? '' : '请在「模型与声音设置」选择支持原声及本剧本时长的视频模型。')
      : episodeLimitWarning(draftRuntime);
  const evidence = analysis.evidence;
  const portraitModelPicker = (char?: AdaptedCharacterSpec) => (
    <SelectDropdown size="sm" className="adp-cast-model"
      searchableModel={{ defaultId: defaults.imageModel, historyKey: 'adapt-imageModel' }}
      ariaLabel={char ? `为${char.name}更换生图模型` : '定妆模型'}
      testId={char ? 'adapt-cast-change-' + char.id : 'adapt-cast-model'}
      value={production.imageModel} disabled={castBusy || !castModels.length}
      placeholder={castModels.length ? '请选择生图模型' : '暂无可用生图模型'}
      options={castModels.map(m => char ? { ...modelOption(m), shortLabel: '换模型' } : modelOption(m))}
      onValueChange={imageModel => {
        setPreferences({ ...chosen, imageModel });
        setBuildError(null);
      }} />
  );

  return (
    <div ref={rootRef} className="adp-root" data-view="workspace" data-testid="adapt-workspace">
      <header className="adp-bar">
        <div className="adp-bar-left">
          <Button
            type="button"
            variant="ghost"
            size="md"
            className="adp-bar-back"
            icon={<ArrowLeft size={14} aria-hidden="true" />}
            onClick={handleBackToHub}
            data-testid="adapt-back-to-hub"
          >
            {t.back}
          </Button>
          <span className="adp-bar-rule" aria-hidden="true" />
          <span className="adp-bar-title" title={projectTitle}>
            《{projectTitle}》
          </span>
        </div>

        <Tabs
          variant="pill"
          size="sm"
          className="adp-tabs otv-od-tabs-scroll"
          value={String(effectiveStep)}
          onValueChange={(v) => setActiveStep(Number(v) as WorkspaceStep)}
        >
          <TabsList aria-label={t.steps}>
            <TabsIndicator />
            {steps.map((title, index) => {
              const step = index + 1;
              const done = step < maxUnlockedStep && step !== effectiveStep;
              return (
                <TabsTrigger
                  key={step}
                  value={String(step)}
                  disabled={step > maxUnlockedStep}
                  data-testid={`adapt-step-${step}`}
                >
                  <span className="adp-step-num" data-done={done}>
                    {done ? <Check size={10} aria-hidden="true" /> : step}
                  </span>
                  <span>{title}</span>
                </TabsTrigger>
              );
            })}
          </TabsList>
        </Tabs>

        <div className="adp-bar-right">
          <Button
            type="button"
            variant="secondary"
            size="md"
            icon={<Plus size={14} aria-hidden="true" />}
            onClick={handleBackToHub}
          >
            {t.newSource}
          </Button>
        </div>
      </header>

      {/* Step 1 · Breakdown & adaptation direction */}
      {effectiveStep === 1 && (
        <BreakdownPanel label={t.breakdown}>
          <section className="adp-block">
            <div className="adp-lead">
              <span className="adp-kicker">
                原片拆解 · {t.kind[analysis.sourceKind]} · {analysis.aspectRatio}
              </span>
              <h1 className="adp-lead-title">{analysis.sourceTitle}</h1>
              <p className="adp-lead-text">{analysis.logline}</p>
              {evidence && (
                <div className="adp-note" data-testid="adapt-selection">
                  {cloud.film.source} {sourceClock(evidence.sourceDurationSec)} · {cloud.film.range}{' '}
                  {evidence.ranges.map(r => sourceClock(r.startSec) + '–' + sourceClock(r.endSec)).join(', ')}
                  {' · '}{evidence.audioSent ? cloud.film.withAudio : cloud.film.withoutAudio}
                  {evidence.coverageMode === 'frames' && evidence.frameCount > 0 && ' · ' + cloud.film.frames(evidence.frameCount)}
                  {evidence.captionCount > 0 && ' · ' + cloud.film.captions}
                  {!evidence.audioSent && <div>{cloud.film.visualOnly}</div>}
                  {isCloud() && evidence.version < 2 && <div>{cloud.film.legacyCoverage}</div>}
                  {evidence.adaptationFocus && <div>改编建议 · {evidence.adaptationFocus}</div>}
                  {evidence.selectionReason && <div>{evidence.selectionReason}</div>}
                </div>
              )}
              {!evidence && analysis.sourceKind !== 'story' && (
                <p className="adp-note">{cloud.film.legacyCoverage}</p>
              )}
            </div>

            <dl className="adp-formula">
              {(
                [
                  { label: '开场钩子', value: analysis.viralFormula?.openingHook ?? '' },
                  { label: '核心冲突', value: analysis.viralFormula?.coreConflict ?? '' },
                  { label: '反转高潮', value: analysis.viralFormula?.turningPoint ?? '' },
                  { label: '节奏密度', value: analysis.viralFormula?.pacingNote ?? '' },
                ] as const
              ).map((item, idx) => (
                <div key={item.label} className="adp-formula-item">
                  <dt>
                    <span className="adp-formula-num">{String(idx + 1).padStart(2, '0')}</span>
                    {item.label}
                  </dt>
                  <dd>{item.value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="adp-block">
            <div className="adp-block-head">
              <div className="adp-heading">
                <h2 className="adp-section-title">人物关系</h2>
                <span className="adp-note">
                  {(analysis.characters ?? []).length} 位人物 · {(analysis.relationships ?? []).length} 组关系
                </span>
              </div>
            </div>
            <RelationshipGraph
              key={analysis.id}
              characters={analysis.characters ?? []}
              relationships={analysis.relationships ?? []}
              selectedCharId={selectedCharId}
              onSelectChar={setSelectedCharId}
              characterPortraits={characterPortraits}
            />
          </section>

          {(analysis.beats ?? []).length > 0 && (
            <section className="adp-block">
              <div className="adp-block-head">
                <div className="adp-heading">
                  <h2 className="adp-section-title">{evidence ? '剧情节奏' : '原片节奏'}</h2>
                  <span className="adp-note">{(analysis.beats ?? []).length} 拍{evidence && ' · 时间从分析区间起点计算'}</span>
                </div>
              </div>
              <div className="adp-beats">
                {(analysis.beats ?? []).map((b) => (
                  <article key={b.index} className="adp-beat" data-frameless={!b.frameUrl}>
                    {b.frameUrl && (
                      <img className="adp-beat-frame" src={b.frameUrl} alt={`第 ${b.index} 拍画面`} loading="lazy" />
                    )}
                    <div className="adp-beat-head">
                      <span className="adp-beat-index">{String(b.index).padStart(2, '0')}</span>
                      <span>{b.timeRange}</span>
                      <span className="adp-beat-stage">{STAGE_LABEL[b.stage]}</span>
                    </div>
                    <p className="adp-beat-summary" title={b.summary}>
                      {b.summary}
                    </p>
                  </article>
                ))}
              </div>
            </section>
          )}

          {runs.length > 0 && (
            <section className="adp-block" data-testid="adapt-runs">
              <div className="adp-block-head">
                <div className="adp-heading">
                  <h2 className="adp-section-title">本片的改编版（{runs.length}）</h2>
                  <span className="adp-note">点开任意一版继续；再改一版不会覆盖它们</span>
                </div>
              </div>
              <div className="adp-runs">
                {runs.map((run) => {
                  const current = run.runId === activeRunId;
                  const title = (current && draft?.adaptedTitle) || run.adaptedTitle || '未命名改编版';
                  const opening = loadingRunId === run.runId;
                  return (
                    <Button
                      key={run.runId}
                      type="button"
                      variant="plain"
                      className="adp-run"
                      data-selected={current}
                      data-loading={opening}
                      aria-pressed={current}
                      disabled={loadingRunId !== null}
                      onClick={() => void openRun(run)}
                      data-testid={`adapt-run-${run.runId}`}
                    >
                      <span className="adp-run-head">
                        <span className="adp-run-title" title={title}>
                          {title}
                        </span>
                        <span className="adp-run-stage" data-stage={run.stage}>
                          {opening && <Loader2 size={10} className="adp-spin" aria-hidden="true" />}
                          {RUN_STAGE_LABEL[run.stage]}
                        </span>
                      </span>
                      <span className="adp-run-meta">
                        {[run.genreTag, `${run.shotCount} 镜`, formatRelativeTime(run.updatedAt, locale)]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </Button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="adp-block">
            <div className="adp-block-head">
              <div className="adp-heading">
                <h2 className="adp-section-title">选择改编方向</h2>
                <span className="adp-note">挑一个灵感，或者完全按自己的想法写</span>
              </div>
              <div className="adp-refresh">
                <Input
                  size="small"
                  className="adp-refresh-input"
                  type="text"
                  value={preferenceHint}
                  onChange={(e) => setPreferenceHint(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) void handleRegenerateSuggestions();
                  }}
                  placeholder="偏好题材（可选）"
                  aria-label="偏好题材"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="md"
                  icon={<RefreshCw size={13} aria-hidden="true" />}
                  loading={regeneratingSuggestions}
                  disabled={regeneratingSuggestions}
                  onClick={() => void handleRegenerateSuggestions()}
                  data-testid="adapt-regenerate-btn"
                >
                  {regeneratingSuggestions ? '换批中…' : '换一批建议'}
                </Button>
              </div>
            </div>

            <div className="adp-sugs">
              {analysis.suggestions.map((sug) => {
                const isSelected = !useCustomOnly && selectedSugId === sug.id;
                const choose = () => {
                  setUseCustomOnly(false);
                  setSelectedSugId(sug.id);
                };
                return (
                  <div
                    key={sug.id}
                    className="adp-sug"
                    data-selected={isSelected}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    onClick={choose}
                    onKeyDown={activateOnKey(choose)}
                  >
                    <span className="adp-sug-kicker">{liveAction ? liveGenre(sug.genreTag) : sug.genreTag}</span>
                    <h3 className="adp-sug-title">{sug.title}</h3>
                    <p className="adp-sug-hook">{sug.hookPitch}</p>
                    {sug.characterShifts.length > 0 && (
                      <ul className="adp-sug-shifts">
                        {sug.characterShifts.map((shift, idx) => (
                          <li key={idx}>{shift}</li>
                        ))}
                      </ul>
                    )}
                    <span className="adp-sug-style">画风 · {liveAction ? '真人实拍' : sug.visualStyle}</span>
                    {isSelected && (
                      <span className="adp-check adp-sug-check">
                        <Check size={12} aria-hidden="true" />
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="adp-own" data-selected={useCustomOnly}>
              <Button
                type="button"
                variant="plain"
                className="adp-own-toggle"
                aria-pressed={useCustomOnly}
                onClick={() => setUseCustomOnly((prev) => !prev)}
                data-testid="adapt-custom-toggle"
              >
                <span className="adp-own-radio">
                  <Check size={12} aria-hidden="true" />
                </span>
                <span className="adp-own-text">
                  <span className="adp-own-title">自己写改编方向</span>
                  <span className="adp-note">
                    {useCustomOnly
                      ? '不采用上面的建议，只保留原片节奏骨架，完全按你写的方向生成'
                      : '不想用上面的建议？切换到完全自定义；也可以直接在下方为已选建议补充要求'}
                  </span>
                </span>
              </Button>
              <div className="adp-direction">
                <textarea
                  value={customDirection}
                  onChange={(e) => setCustomDirection(e.target.value)}
                  aria-label={useCustomOnly ? '你的改编方向' : '补充要求'}
                  placeholder={
                    useCustomOnly
                      ? '写下新故事、新身份、人物关系反转和画风要求…'
                      : '补充要求（可选）：例如把反派改成前男友、结局留第 2 集悬念…'
                  }
                  data-testid="adapt-direction-input"
                />
                {useCustomOnly && (
                  <div className="adp-chip-row">
                    {DIRECTION_TAGS.map((tag) => (
                      <Button
                        key={tag}
                        type="button"
                        variant="plain"
                        className="adp-chip"
                        onClick={() =>
                          setCustomDirection((prev) =>
                            prev.trim()
                              ? `${prev.trim()}，融入「${tag}」元素`
                              : `改编成「${tag}」题材，按新故事安排节奏。`,
                          )
                        }
                      >
                        {tag}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="adp-row adp-script-model">
              <span className="adp-option-label">视频模型</span>
              {scope ? <SelectDropdown size="sm" placement="top-start" ariaLabel={cloud.film.model}
                testId="adapt-source-video-model" value={scriptModelId ?? 'auto'} disabled={drafting}
                searchableModel={{ defaultId: 'auto', historyKey: 'adapt-videoModel' }}
                options={[{ value: 'auto', label: home.defaultModel },
                  ...catalog.videoModel.map(m => ({ value: m.id, label: m.name || m.displayName }))]}
                onValueChange={id => setScriptModelId(id === 'auto' ? undefined : id)} />
                : <ScriptVideoModel models={catalog.videoModel} value={scriptModelId}
                    defaultId={defaultId} busy={drafting} onChange={setScriptModelId} />}
              {!cloudAuto && <span className="adp-note">
                {!scriptVideo ? (catalog.videoModel.length ? '所选模型不可用，请重新选择' : '请先登录或在设置中启用视频模型') :
                  editedPortraitRisk(scriptVideo, liveAction, requiresDirect(scriptVideo)) ? t.editedPortraitFixed :
                  scriptModelId ? '全剧使用所选模型，按其支持的时长分镜' :
                    '推荐 ' + scriptVideo.displayName + '，全剧使用同一视频模型'}
              </span>}
            </div>
            {showDirector && <div className="adp-row">
              <Button type="button" variant={directorPass ? 'primary' : 'ghost'} size="sm" disabled={drafting}
                aria-pressed={directorPass} data-testid="adapt-director-pass" icon={directorPass ? <Check size={15} /> : undefined}
                onClick={() => setDirectorChoice({ source: analysis.id, enabled: !directorPass })}>
                {cloud.film.direct}
              </Button>
              <span className="adp-note">{cloud.film.directCost}</span>
            </div>}
          </section>
        </BreakdownPanel>
      )}

      {effectiveStep === 1 && (
        <>
          {draftError && <Alert variant="error" description={draftError} />}

          <footer className="adp-dock">
            <div className="adp-dock-options">
              <div className="adp-option">
                <span className="adp-option-label">画风</span>
                <Tabs variant="pill" size="sm" className="adp-tabs"
                  value={liveAction ? 'live' : 'suggested'} onValueChange={v => setLiveAction(v === 'live')}>
                  <TabsList aria-label="改编画风">
                    <TabsIndicator />
                    <TabsTrigger value="live">真人实拍</TabsTrigger>
                    <TabsTrigger value="suggested">{useCustomOnly ? '按描述' : '按方案'}</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
              <div className="adp-option">
                <span className="adp-option-label" title="自动按剧情、对白和视频模型分配每镜时长">分镜 · 最多 {MAX_EPISODE_SEC} 秒</span>
                <Tabs
                  variant="pill"
                  size="sm"
                  className="adp-tabs"
                  value={String(shotCount)}
                  onValueChange={(v) => setShotCount(v === 'auto' ? v : Number(v))}
                >
                  <TabsList aria-label="改编分镜数">
                    <TabsIndicator />
                    <TabsTrigger value="auto">自动</TabsTrigger>
                    {[6, 8, 10].map((n) => (
                      <TabsTrigger key={n} value={String(n)}>
                        {n} 镜
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
              </div>
              <div className="adp-option">
                <span className="adp-option-label">画幅</span>
                <Tabs
                  variant="pill"
                  size="sm"
                  className="adp-tabs"
                  value={aspectRatio}
                  onValueChange={(v) => setAspectRatio(v as '9:16' | '16:9')}
                >
                  <TabsList aria-label="画幅">
                    <TabsIndicator />
                    <TabsTrigger value="9:16">9:16 竖屏</TabsTrigger>
                    <TabsTrigger value="16:9">16:9 横屏</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
            </div>
            <div className="adp-dock-actions">
              {draft && (
                <Button type="button" variant="ghost" size="lg" onClick={() => setActiveStep(workflow ? 3 : 2)}>
                  {workflow ? '回到当前改编版' : '继续选角'}
                  <ArrowRight size={14} aria-hidden="true" />
                </Button>
              )}
              <Button
                type="button"
                variant="primary"
                size="md"
                loading={drafting}
                disabled={drafting || !canDraftVideo || (useCustomOnly && !customDirection.trim())}
                onClick={() => void handleDraftScript()}
                data-testid="adapt-draft-btn"
              >
                {drafting
                  ? <>编剧与导演正在处理分镜<ElapsedTime /></>
                  : runs.length > 0
                    ? '基于此原片再改一版'
                    : useCustomOnly
                      ? '按我的方向生成剧本与角色'
                      : '生成剧本与角色'}
              </Button>
            </div>
          </footer>
        </>
      )}

      {/* Step 2 · Casting & script */}
      {effectiveStep === 2 && draft && (
        <div className="adp-stage">
          {!workflow && (draft.directorStatus === 'unavailable' || draft.directorStatus === 'rejected') &&
            <Alert variant="neutral" description={cloud.film.directFallback} />}
          {!workflow && (draft.initialReview === 'invalid' || draft.initialReview === 'unavailable') && (
            <Alert variant="neutral" description={cloud.film.checkDraft(
              draft.initialReviewReason && cloud.film.scriptFailure[draft.initialReviewReason], draft.initialReviewShot,
            )} />
          )}
          {workflow && draft.runId && (
            <Alert
              variant="neutral"
              data-testid="adapt-started-hint"
              description="这一版已经开拍。想大改剧本或换角色，可以复制一版再改：定妆照和剧本都会带过去，已开拍的这一版不受影响。"
              action={
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  icon={<DuplicateIcon size={12} aria-hidden="true" />}
                  loading={duplicating}
                  disabled={castBusy}
                  onClick={() => void handleDuplicateRun()}
                  data-testid="adapt-duplicate-run-btn"
                >
                  复制一版再改
                </Button>
              }
            />
          )}

          <section className="adp-block">
            <div className="adp-lead">
              <span className="adp-kicker">
                {draft.genreTag} · {draft.aspectRatio} · {draft.shots.length} 镜 · 约 {draftRuntime}s
              </span>
              <Input
                className="adp-inline adp-inline-input adp-inline-title"
                inputClassName="adp-inline-field"
                type="text"
                value={draft.adaptedTitle}
                readOnly={scriptLocked}
                onChange={(e) => setDraft((prev) => (prev ? { ...prev, adaptedTitle: e.target.value } : prev))}
                placeholder="改编片名"
                aria-label="改编片名"
                data-testid="adapt-title-input"
              />
              <p className="adp-lead-text">{draft.logline}</p>
            </div>
          </section>

          <section className="adp-block">
            <div className="adp-block-head">
              <div className="adp-heading">
                <h2 className="adp-section-title">角色定妆</h2>
                <span className="adp-note">
                  {isCloud() ? cloud.film.cast : production.directVideo ? '文生视频可直接开拍，定妆后需用首帧生视频' :
                    `已定妆 ${lockedCastCount} / ${draft.characters.length}`}
                </span>
              </div>
              <div className="adp-row">
                <Button
                  type="button"
                  variant="ghost"
                  size="md"
                  icon={<Plus size={14} aria-hidden="true" />}
                  disabled={scriptLocked || castBusy}
                  onClick={handleAddCharacter}
                >
                  新增角色
                </Button>
                {portraitModelPicker()}
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  icon={<Sparkles size={13} aria-hidden="true" />}
                  loading={Boolean(activePortrait?.progress)}
                  disabled={scriptLocked || castBusy || !castModel || lockedCastCount === draft.characters.length}
                  onClick={() => void generatePortraits()}
                >
                  {activePortrait?.progress ? '正在定妆 ' + activePortrait.progress : '一键定妆'}
                </Button>
              </div>
            </div>

            {!castModel && (
              <p className="adp-note">当前生图模型不可用。可更换模型、从角色库选角或上传参考图。</p>
            )}
            <input
              ref={castFileRef}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                const targetId = castUploadTargetRef.current;
                if (file && targetId) void handleUploadCharPortrait(targetId, file);
                e.target.value = '';
              }}
            />

            <div className="adp-cast-grid">
              {draft.characters.map((char) => {
                const isLocked = Boolean(char.photoUrl || char.libraryItemId);
                const isGen = activePortrait?.id === char.id;
                const failure = isGen ? undefined : portraitErrors.get(char.id);
                const isUp = Boolean(uploadingCharIds[char.id]);
                const libOpen = openLibForCharId === char.id;
                return (
                  <article key={char.id} className="adp-cast" data-locked={isLocked}>
                    <div className="adp-cast-frame">
                      {char.photoUrl ? (
                        <img className="adp-cast-photo" src={char.photoUrl} alt={`${char.name} 定妆照`} />
                      ) : (
                        <div className="adp-cast-empty">
                          <span className="adp-cast-initial">{char.name.trim().slice(0, 1)}</span>
                          <span className="adp-note">待定妆</span>
                        </div>
                      )}
                      <span className="adp-cast-role">{char.role}</span>
                      {isLocked && (
                        <span className="adp-cast-lock">
                          <Check size={11} aria-hidden="true" />
                          已定妆
                        </span>
                      )}
                      {(isGen || isUp) && (
                        <span className="adp-cast-veil" role="status">
                          <Loader2 size={18} className="adp-spin" aria-hidden="true" />
                          {isGen ? '定妆中…' : '上传中…'}
                        </span>
                      )}
                      {draft.characters.length > 1 && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="adp-cast-remove"
                          icon={<Trash2 size={13} aria-hidden="true" />}
                          aria-label={`删除角色 ${char.name}`}
                          title="删除角色"
                          disabled={scriptLocked || castBusy}
                          onClick={() => handleRemoveCharacter(char.id)}
                        />
                      )}
                    </div>

                    <div className="adp-cast-body">
                      <Input
                        className="adp-inline adp-inline-input adp-cast-name"
                        inputClassName="adp-inline-field"
                        type="text"
                        value={char.name}
                        readOnly={scriptLocked || castBusy}
                        onChange={(e) => updateDraftChar(char.id, { name: e.target.value })}
                        aria-label="角色名"
                      />
                      <span className="adp-cast-meta" title={`${char.description} · 声线：${char.voiceStyle}`}>
                        {char.sourceCharacterName ? `改自 ${char.sourceCharacterName} · ` : ''}
                        {char.description}
                      </span>
                      <textarea
                        className="adp-inline adp-cast-prompt"
                        value={char.visualPrompt}
                        readOnly={scriptLocked || castBusy}
                        onChange={(e) => updateDraftChar(char.id, { visualPrompt: e.target.value })}
                        placeholder="外貌、服装与风格提示词，定妆时直接使用"
                        aria-label={`${char.name} 的定妆提示词`}
                        rows={3}
                      />
                    </div>

                    {failure && (
                      <div className="adp-cast-error" role="alert" id={'adapt-cast-error-' + char.id}>
                        <strong>「{failure.name}」定妆失败 · {failure.model}</strong>
                        <span>{failure.message}</span>
                        {isLocked && <span>已保留上次定妆照。</span>}
                        {failure.remaining > 0 && <span>本批已暂停，后续 {failure.remaining} 位角色未提交。</span>}
                        {castModel && castModel.displayName !== failure.model && <span>重试将使用 {castModel.displayName}。</span>}
                      </div>
                    )}
                    <div className="adp-cast-actions">
                      <Button
                        type="button"
                        variant={isLocked ? 'secondary' : 'primary'}
                        size="sm"
                        icon={
                          isLocked ? (
                            <RefreshCw size={12} aria-hidden="true" />
                          ) : (
                            <Sparkles size={12} aria-hidden="true" />
                          )
                        }
                        loading={isGen}
                        disabled={scriptLocked || castBusy || !castModel}
                        onClick={() => void generatePortraits(char)}
                      >
                        {failure ? '重试定妆' : isLocked ? '重新定妆' : 'AI 定妆'}
                      </Button>
                      {failure && portraitModelPicker(char)}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        icon={<FolderOpen size={12} aria-hidden="true" />}
                        aria-expanded={libOpen}
                        disabled={scriptLocked || castBusy}
                        onClick={() => setOpenLibForCharId((prev) => (prev === char.id ? null : char.id))}
                      >
                        角色库
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        icon={<Upload size={12} aria-hidden="true" />}
                        loading={isUp}
                        disabled={scriptLocked || castBusy}
                        onClick={() => {
                          castUploadTargetRef.current = char.id;
                          castFileRef.current?.click();
                        }}
                      >
                        上传
                      </Button>
                    </div>

                    {libOpen &&
                      (libraryChars.length === 0 ? (
                        <p className="adp-note adp-lib-empty">角色库里还没有角色，可以先用 AI 定妆。</p>
                      ) : (
                        <div className="adp-lib">
                          {libraryChars.map((item) => (
                            <Button
                              key={item.id}
                              type="button"
                              variant="plain"
                              className="adp-lib-tile"
                              data-selected={char.libraryItemId === item.id}
                              aria-pressed={char.libraryItemId === item.id}
                              disabled={scriptLocked || castBusy}
                              onClick={() => bindLibraryActor(char, item)}
                            >
                              {item.imageUrl && <img className="adp-lib-img" src={item.imageUrl} alt="" />}
                              <span className="adp-lib-name">{item.name}</span>
                            </Button>
                          ))}
                        </div>
                      ))}
                  </article>
                );
              })}
            </div>
          </section>

          <section className="adp-block">
            <div className="adp-block-head">
              <div className="adp-heading">
                <h2 className="adp-section-title">情绪曲线</h2>
                <span className="adp-note">点击任意波峰，定位到对应镜头</span>
              </div>
            </div>
            <StoryTensionCurve shots={draft.shots} activeShotIdx={activeShotIdx} onSelectShot={focusShot} />
          </section>

          <section className="adp-block">
            <div className="adp-block-head">
              <div className="adp-heading">
                <h2 className="adp-section-title">分镜剧本</h2>
                <span className="adp-note">
                  {draft.shots.length} 镜{!scriptLocked && (sceneDurations ? ' · 台词每行写「角色：台词」，无对白时留空' : ' · 标题与台词可直接点击修改')}
                </span>
              </div>
            </div>
            <div className="adp-shot-grid">
              {draft.shots.map((shot, idx) => {
                const sceneName = draft.scenes.find((s) => s.id === shot.sceneId)?.name || '主场景';
                const timing = timings[idx];
                const note = timingNote(timing);
                return (
                  <article
                    key={shot.index}
                    ref={(el) => {
                      if (el) shotRefs.current.set(idx, el);
                      else shotRefs.current.delete(idx);
                    }}
                    className="adp-shot"
                    data-active={activeShotIdx === idx}
                    onClick={() => setActiveShotIdx(idx)}
                    onFocusCapture={() => setActiveShotIdx(idx)}
                  >
                    <header className="adp-shot-head">
                      <span className="adp-shot-index">S{String(shot.index).padStart(2, '0')}</span>
                      <span>
                        {sceneName} · {timing.durationSec}s
                      </span>
                      {shot.stage && <span className="adp-shot-stage">{STAGE_LABEL[shot.stage]}</span>}
                      {!scriptLocked && draft.shots.length > 2 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="adp-shot-remove"
                          icon={<Trash2 size={12} aria-hidden="true" />}
                          aria-label={`删除第 ${shot.index} 镜`}
                          title="删除这一镜"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeDraftShot(shot.index);
                          }}
                        />
                      )}
                    </header>

                    <Input
                      className="adp-inline adp-inline-input adp-shot-title"
                      inputClassName="adp-inline-field"
                      type="text"
                      value={shot.title}
                      readOnly={scriptLocked}
                      onChange={(e) => updateDraftShot(shot.index, { title: e.target.value })}
                      aria-label={`第 ${shot.index} 镜标题`}
                    />
                    <textarea
                      className="adp-inline adp-shot-dialogue"
                      value={shot.dialogue}
                      readOnly={scriptLocked}
                      onChange={(e) => updateDraftShot(shot.index, { dialogue: e.target.value })}
                      placeholder="无对白 · 动作镜头"
                      aria-label={`第 ${shot.index} 镜台词`}
                      rows={Math.max(2, shot.dialogue.split('\n').length)}
                    />
                    {note && <span className="adp-note" data-testid="adapt-timing-note">{note}</span>}

                    <footer className="adp-shot-foot">
                      {shot.characterIds.map((cid) => {
                        const actor = draft.characters.find((c) => c.id === cid);
                        if (!actor) return null;
                        return (
                          <span key={cid} className="adp-shot-actor">
                            {actor.photoUrl ? (
                              <img className="adp-mini-avatar" src={actor.photoUrl} alt="" />
                            ) : (
                              <span className="adp-mini-avatar">{actor.name.trim().slice(0, 1)}</span>
                            )}
                            {actor.name}
                          </span>
                        );
                      })}
                      <span className="adp-shot-camera" title={shot.camera}>
                        {shot.camera}
                      </span>
                    </footer>
                  </article>
                );
              })}
            </div>
          </section>

          {isCloud() ? <p className="adp-note">{cloud.film.notice}</p> : replan ? (
            <Alert variant="neutral" description="所选模型无法按原时长拍摄。可另存一版重排分镜，原稿和已拍视频都会保留。" />
          ) : (production.directVideo || production.autoFilmReview) && (
            <p className="adp-note" data-testid="adapt-shooting-notice">
              {production.directVideo && directVideoNotice}{reviewNotice(production)}
            </p>
          )}
          {limitWarning ? <Alert variant="error" description={limitWarning} /> :
            portraitRisk && <Alert variant="neutral" description={t.editedPortraitFixed} />}
          {buildError && <Alert variant="error" description={buildError} />}

          <footer className="adp-dock">
            {!isCloud() && <ProductionSettings stage="draft" list={catalog} value={production} liveCast={liveCast}
              sourceLocked={lockedCastCount > 0} sceneDurations={sceneDurations} busy={castBusy}
              onChange={next => {
                setBuildError(null);
                setPreferences({ ...next, directVideo: next.directVideo === production.directVideo ? chosen.directVideo : next.directVideo });
              }} />}
            <div className="adp-dock-actions">
              {workflow && !isCloud() && (
                <Button type="button" variant="ghost" size="lg" onClick={() => setActiveStep(3)}>
                  回到出片台
                  <ArrowRight size={14} aria-hidden="true" />
                </Button>
              )}
              <Button
                type="button"
                variant="primary"
                size="lg"
                loading={building}
                disabled={castBusy || Boolean(limitWarning)}
                onClick={() => isCloud() && workflow ? setActiveStep(3) : void (replan ? handleReplan() : handleBuildWorkflow())}
                data-testid={replan ? 'adapt-replan-btn' : 'adapt-build-btn'}
              >
                {replan ? (building ? '正在重排分镜…' : '按新模型重排剧本') :
                  building ? '正在同步角色与分镜…' : isCloud() ? (workflow ? cloud.film.back : cloud.film.next) : workflow ? '按当前剧本重新开拍' : '确认并开拍'}
                {!building && <ArrowRight size={14} aria-hidden="true" />}
              </Button>
            </div>
          </footer>
        </div>
      )}

      {/* Step 3 · Production */}
      {effectiveStep === 3 && workflow && (
        <div className="adp-stage">
          {isCloud() && analysis && workflow.runId ? <CloudProduction
            key={workflow.projectId} source={analysis.id} run={workflow.runId} workflow={workflow} aspectRatio={draft?.aspectRatio ?? analysis.aspectRatio}
            openCanvas={() => navigate(cloudCanvasPath(workflow.projectId, 'canvas', workflow.canvasId))}
            openDraft={() => setActiveStep(2)}
          /> : <AdaptProductionStage
            key={workflow.projectId}
            analysisId={analysis?.id}
            workflow={workflow} liveCast={liveCast}
            onSettings={setPreferences}
            onOpenDraft={draft ? () => setActiveStep(2) : undefined}
            copiedBrief={copiedBrief}
            onOpenCanvas={() => navigate(workflow.workspacePath)}
            onOpenStoryboard={() => navigate(
              buildAdaptStoryboardPath(workflow, analysis?.id, activeRunId ?? draft?.runId),
            )}
            onCopyBrief={handleCopyBrief}
            onAdaptAgain={() => setActiveStep(1)}
          />}
        </div>
      )}
    </div>
  );
}
