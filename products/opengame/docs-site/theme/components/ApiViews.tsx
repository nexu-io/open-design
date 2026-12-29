import React from 'react';
import { openPlatformDrawer } from './DetailDrawer';
import { CellStatePill, MATRIX_PLATFORMS, SpriteIcon, copyToClipboard, ledger } from './shared';

export function ApiPromptCards({ moduleId }: { moduleId: string }) {
  const mod = ledger.modules.find((m) => m.id === moduleId);
  if (!mod?.prompts?.length) return null;
  return (
    <div className={`od-prompt-grid ${mod.prompts.length === 1 ? 'od-prompt-grid--single' : ''}`}>
      {mod.prompts.map((text, idx) => (
        <div key={idx} className="od-prompt-card">
          <p className="od-prompt-bubble">“{text}”</p>
          <div className="od-prompt-card__foot">
            <button
              type="button"
              className="od-btn od-btn--xs"
              onClick={() => copyToClipboard(text, '已复制指令')}
            >
              <SpriteIcon name="ri-file-copy-line" size={13} />
              <span>复制指令</span>
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ApiPlatformTable({ moduleId }: { moduleId: string }) {
  return (
    <div className="od-table-wrap">
      <table className="od-table">
        <thead>
          <tr>
            <th style={{ width: '24%' }}>平台</th>
            <th style={{ width: '18%' }}>支持状态</th>
            <th>说明</th>
          </tr>
        </thead>
        <tbody>
          {MATRIX_PLATFORMS.map((p) => {
            const cap = p.capabilities[moduleId];
            if (!cap) return null;
            return (
              <tr key={p.id}>
                <td>
                  <button
                    type="button"
                    className="od-plat-inline"
                    onClick={() => openPlatformDrawer(p.id)}
                  >
                    {p.shortName}
                    {p.tierBadge && (
                      <span className="od-plat-tag" style={{ marginLeft: 6 }}>
                        {p.tierBadge}
                      </span>
                    )}
                  </button>
                </td>
                <td>
                  <CellStatePill stateId={cap.state} />
                </td>
                <td>{cap.note}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
