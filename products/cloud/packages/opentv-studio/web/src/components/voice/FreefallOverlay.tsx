// Minimal screen overlay for OpenSkydive Guide & Dry-run annotations
// (bounding boxes, numbered step badges, pointer rings, and floating answer card).

import { Button } from 'open-design-ui/button';
import { useAppStore } from '../../store/useAppStore';
import type { GuideAnnotation } from './freefallClient';

interface FreefallOverlayProps {
  annotations: GuideAnnotation[];
  answer: string | null;
  onClear: () => void;
}

function renderAnswerLine(line: string, idx: number) {
  const trimmed = line.trim();
  if (!trimmed) return <div key={idx} className="otv-ff-ans-gap" />;
  if (trimmed.startsWith('## ')) {
    return (
      <div key={idx} className="otv-ff-ans-h2">
        {trimmed.slice(3)}
      </div>
    );
  }
  if (/^\d+\.\s/.test(trimmed)) {
    const dot = trimmed.indexOf('.');
    return (
      <div key={idx} className="otv-ff-ans-step">
        <span className="otv-ff-ans-num">{trimmed.slice(0, dot)}</span>
        <span>{trimmed.slice(dot + 1).trim()}</span>
      </div>
    );
  }
  if (trimmed.startsWith('- ')) {
    return (
      <div key={idx} className="otv-ff-ans-bullet">
        <span className="otv-ff-ans-dot" />
        <span>{trimmed.slice(2)}</span>
      </div>
    );
  }
  return (
    <div key={idx} className="otv-ff-ans-p">
      {trimmed}
    </div>
  );
}

export function FreefallOverlay({ annotations, answer, onClear }: FreefallOverlayProps) {
  const isZh = useAppStore((s) => s.locale === 'zh-CN');
  if (annotations.length === 0 && !answer) return null;

  return (
    <div className="otv-ff-overlay" data-testid="freefall-overlay">
      {annotations.map((ann) => {
        if (ann.kind === 'box') {
          return (
            <div
              key={ann.id}
              className="otv-ff-box"
              style={{
                left: Math.max(2, ann.x - 3),
                top: Math.max(2, ann.y - 3),
                width: Math.max(24, (ann.w ?? 60) + 6),
                height: Math.max(20, (ann.h ?? 32) + 6),
              }}
            >
              <span className="otv-ff-corner tl" />
              <span className="otv-ff-corner tr" />
              <span className="otv-ff-corner bl" />
              <span className="otv-ff-corner br" />
              {ann.label && <span className="otv-ff-tag">{ann.label}</span>}
            </div>
          );
        }
        if (ann.kind === 'step') {
          return (
            <div key={ann.id} className="otv-ff-step" style={{ left: ann.x, top: ann.y }}>
              <span className="otv-ff-step-badge">{ann.stepNum ?? 1}</span>
              {ann.label && <span className="otv-ff-step-label">{ann.label}</span>}
            </div>
          );
        }
        return (
          <div key={ann.id} className="otv-ff-point" style={{ left: ann.x, top: ann.y }}>
            <span className="otv-ff-point-ring" />
            <span className="otv-ff-point-core" />
            {ann.label && <span className="otv-ff-step-label">{ann.label}</span>}
          </div>
        );
      })}

      {answer && (
        <div className="otv-ff-answer-card">
          <div className="otv-ff-answer-head">
            <span className="otv-ff-answer-title">{isZh ? '操作指引' : 'Visual Guide'}</span>
            <Button type="button" variant="ghost" size="xs" onClick={onClear}>
              {isZh ? '清除' : 'Clear'}
            </Button>
          </div>
          <div className="otv-ff-answer-body">
            {answer.split('\n').map((line, i) => renderAnswerLine(line, i))}
          </div>
        </div>
      )}
    </div>
  );
}
