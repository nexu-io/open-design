import React from 'react';
import { ledger } from './shared';

export function ChangelogTimeline() {
  return (
    <div className="od-timeline">
      {ledger.changelog.map((c, idx) => (
        <div key={idx} className="od-tl-item">
          <div className="od-tl-item__date">{c.date}</div>
          <div>
            <div className="od-tl-item__head">
              <span className={`od-pill od-pill--${c.tone || 'accent'}`}>{c.tag}</span>
              <span className="od-tl-item__title">{c.title}</span>
            </div>
            <p className="od-tl-item__summary">{c.summary}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
