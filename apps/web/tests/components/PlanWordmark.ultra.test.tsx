// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  PlanWordmark,
  planBadgeTierForLabel,
  planBadgeTierForWorkspace,
} from '../../src/components/PlanWordmark';
import { workspaceQuotaTier } from '../../src/collab/workspace-quota-view';

afterEach(cleanup);

describe('Ultra plan badge and quota tier', () => {
  it.each(['ultra', 'Ultra', 'ultra_yearly'])('maps %s to the ultra badge and quota tier', (label) => {
    expect(planBadgeTierForLabel(label)).toBe('ultra');
    expect(workspaceQuotaTier(label)).toBe('ultra');
  });

  it('keeps team ultra subscriptions on the team wordmark', () => {
    expect(planBadgeTierForLabel('team_ultra')).toBe('team');
    expect(planBadgeTierForWorkspace({ tier: 'ultra', workspaceType: 'team' })).toBe('team');
    expect(workspaceQuotaTier('team_ultra')).toBe('ultra');
  });

  it('renders a distinct SVG wordmark for ultra', () => {
    const ultra = render(<PlanWordmark tier="ultra" height={20} />);
    const ultraSvg = ultra.container.querySelector('svg.plan-wordmark');
    expect(ultraSvg?.getAttribute('viewBox')).toBe('0 0 124 49');
    expect(ultraSvg?.querySelectorAll('path').length).toBeGreaterThan(0);

    const max = render(<PlanWordmark tier="max" height={20} />);
    const maxSvg = max.container.querySelector('svg.plan-wordmark');
    expect(ultraSvg?.innerHTML).not.toBe(maxSvg?.innerHTML);
  });
});
