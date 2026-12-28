import React from 'react';
import { Link } from '@rspress/core/theme-original';
import { SpriteIcon, copyToClipboard, ledger } from './shared';

export function QuickstartPrompts() {
  return (
    <div className="od-prompt-grid">
      {ledger.quickstart.prompts.map((item) => {
        const mod = ledger.modules.find((m) => m.id === item.module);
        return (
          <div key={item.title} className="od-prompt-card">
            <div className="od-prompt-card__head">
              <span className="od-prompt-card__label">
                <SpriteIcon name="ri-chat-1-line" size={15} />
                <span>{item.title}</span>
              </span>
              <span className="od-prompt-card__tag">{item.tag}</span>
            </div>
            <p className="od-prompt-bubble">“{item.prompt}”</p>
            <div className="od-prompt-card__foot">
              <button
                type="button"
                className="od-btn od-btn--xs"
                onClick={() => copyToClipboard(item.prompt, '已复制指令')}
              >
                <SpriteIcon name="ri-file-copy-line" size={13} />
                <span>复制指令</span>
              </button>
              {mod && (
                <Link className="od-text-link" href={`/api/${mod.id}`}>
                  查看 {mod.zh} API →
                </Link>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function QuickstartSteps() {
  return (
    <div className="od-flow-grid">
      {ledger.quickstart.steps.map((s, idx) => (
        <div key={s.title} className="od-flow-step">
          <span className="od-flow-step__num">{idx + 1}</span>
          <div className="od-flow-step__title">{s.title}</div>
          <p className="od-flow-step__desc">{s.desc}</p>
        </div>
      ))}
    </div>
  );
}

export function QuickstartGuarantees() {
  return (
    <div className="od-card-grid od-card-grid--2">
      {ledger.quickstart.guarantees.map((g) => (
        <div key={g.title} className="od-card">
          <div className="od-card__title">{g.title}</div>
          <p className="od-card__desc">{g.desc}</p>
        </div>
      ))}
    </div>
  );
}
