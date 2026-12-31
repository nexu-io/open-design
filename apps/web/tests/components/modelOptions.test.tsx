// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  disambiguateModelLabels,
  modelOptionTitle,
  CUSTOM_MODEL_SENTINEL,
  isCustomModel,
  modelVersionLabel,
  orderModelOptionsByAvailability,
  renderModelOptions,
  SearchableModelSelect,
} from '../../src/components/modelOptions';
import type { AgentModelOption } from '../../src/types';

function renderOptions(models: AgentModelOption[]): string {
  return renderToStaticMarkup(<select>{renderModelOptions(models)}</select>);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('modelVersionLabel', () => {
  it('drops the company token a brand mark already carries', () => {
    expect(modelVersionLabel('claude-fable-5', 'claude-fable-5')).toBe('fable-5');
    expect(modelVersionLabel('deepseek-v4-pro', 'deepseek-v4-pro')).toBe('v4-pro');
    expect(modelVersionLabel('claude-opus-4.6')).toBe('opus-4.6');
  });

  it('keeps ids whose leading token IS the model family', () => {
    // Stripping here would leave `5` / nothing — a name that identifies no
    // model at all, which is worse than repeating the company.
    expect(modelVersionLabel('gpt-5-mini', 'gpt-5-mini')).toBe('gpt-5-mini');
    expect(modelVersionLabel('grok-4.5', 'grok-4.5')).toBe('grok-4.5');
    expect(modelVersionLabel('o3', 'o3')).toBe('o3');
  });

  it('leaves BYOK provider/model ids and unknown vendors alone', () => {
    expect(modelVersionLabel('anthropic/claude-sonnet-4-5')).toBe(
      'anthropic/claude-sonnet-4-5',
    );
    expect(modelVersionLabel('acme-turbo-1', 'acme-turbo-1')).toBe('acme-turbo-1');
  });

  it('leaves a prose label that does not lead with the company token', () => {
    expect(modelVersionLabel('deepseek-v4-flash', 'DeepSeek V4 Flash')).toBe(
      'DeepSeek V4 Flash',
    );
  });
});

describe('disambiguateModelLabels', () => {
  it('appends the id only to labels that more than one model shares', () => {
    expect(
      disambiguateModelLabels([
        { id: 'upstream-a/qwen', label: 'Qwen 3' },
        { id: 'upstream-b/qwen', label: 'Qwen 3' },
        { id: 'gpt-4o', label: 'GPT-4o' },
        { id: 'o3', label: 'o3' },
      ]),
    ).toEqual([
      { id: 'upstream-a/qwen', label: 'Qwen 3 (upstream-a/qwen)' },
      { id: 'upstream-b/qwen', label: 'Qwen 3 (upstream-b/qwen)' },
      { id: 'gpt-4o', label: 'GPT-4o' },
      { id: 'o3', label: 'o3' },
    ]);
  });
});

describe('modelOptionTitle', () => {
  it('keeps the id visible on hover when a gateway returns a display name', () => {
    expect(modelOptionTitle({ id: 'upstream-a/qwen', label: 'Qwen 3' })).toBe(
      'Qwen 3 (upstream-a/qwen)',
    );
    expect(modelOptionTitle({ id: 'upstream-b/qwen', label: 'Qwen 3' })).toBe(
      'Qwen 3 (upstream-b/qwen)',
    );
  });

  it('shows the bare id when the label adds nothing', () => {
    expect(modelOptionTitle({ id: 'gpt-4o', label: 'gpt-4o' })).toBe('gpt-4o');
    expect(modelOptionTitle({ id: 'gpt-4o', label: '  ' })).toBe('gpt-4o');
    expect(modelOptionTitle({ id: 'gpt-4o' })).toBe('gpt-4o');
  });
});

describe('renderModelOptions', () => {
  it('renders an empty model list without options', () => {
    expect(renderOptions([])).toBe('<select></select>');
  });

  it('renders flat model lists as ungrouped options in input order', () => {
    expect(
      renderOptions([
        { id: 'default', label: 'Default' },
        { id: 'sonnet', label: 'Claude Sonnet' },
        { id: 'opus', label: 'Claude Opus' },
      ]),
    ).toBe(
      '<select><option value="default">Default</option><option value="sonnet">Claude Sonnet</option><option value="opus">Claude Opus</option></select>',
    );
  });

  it('pins default and other flat options before provider optgroups', () => {
    expect(
      renderOptions([
        { id: 'openai/gpt-5.1', label: 'openai/gpt-5.1' },
        { id: 'custom-local', label: 'Custom local' },
        { id: 'default', label: 'Default' },
        { id: 'anthropic/claude-sonnet-4.5', label: 'anthropic/claude-sonnet-4.5' },
        { id: 'openai/o3', label: 'openai/o3' },
      ]),
    ).toBe(
      '<select><option value="default">Default</option><option value="custom-local">Custom local</option><optgroup label="openai"><option value="openai/gpt-5.1">gpt-5.1</option><option value="openai/o3">o3</option></optgroup><optgroup label="anthropic"><option value="anthropic/claude-sonnet-4.5">claude-sonnet-4.5</option></optgroup></select>',
    );
  });

  it('treats leading-slash ids as flat and only strips matching provider label prefixes', () => {
    expect(
      renderOptions([
        { id: '/missing-provider', label: '/missing-provider' },
        { id: 'openai/gpt-5.1', label: 'GPT 5.1' },
        { id: 'openai/o3', label: 'openai/o3' },
      ]),
    ).toBe(
      '<select><option value="/missing-provider">/missing-provider</option><optgroup label="openai"><option value="openai/gpt-5.1">GPT 5.1</option><option value="openai/o3">o3</option></optgroup></select>',
    );
  });
});

describe('isCustomModel', () => {
  const models: AgentModelOption[] = [
    { id: 'default', label: 'Default' },
    { id: 'openai/gpt-5.1', label: 'openai/gpt-5.1' },
  ];

  it('returns false for empty selections and listed model ids', () => {
    expect(isCustomModel(null, models)).toBe(false);
    expect(isCustomModel(undefined, models)).toBe(false);
    expect(isCustomModel('', models)).toBe(false);
    expect(isCustomModel('default', models)).toBe(false);
    expect(isCustomModel('openai/gpt-5.1', models)).toBe(false);
  });

  it('returns true for unlisted custom ids and the custom sentinel', () => {
    expect(isCustomModel('local/my-model', models)).toBe(true);
    expect(isCustomModel(CUSTOM_MODEL_SENTINEL, models)).toBe(true);
  });
});

describe('orderModelOptionsByAvailability', () => {
  it('keeps available models before unavailable models without reordering within each group', () => {
    expect(
      orderModelOptionsByAvailability([
        { id: 'locked-a', label: 'Locked A', enabled: false },
        { id: 'ready-a', label: 'Ready A' },
        { id: 'locked-b', label: 'Locked B', enabled: false },
        { id: 'ready-b', label: 'Ready B', enabled: true },
      ]).map((model) => model.id),
    ).toEqual(['ready-a', 'ready-b', 'locked-a', 'locked-b']);
  });
});

describe('SearchableModelSelect', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 120,
      y: 200,
      top: 200,
      right: 360,
      bottom: 236,
      left: 120,
      width: 240,
      height: 36,
      toJSON: () => ({}),
    });
  });

  it('clamps an upward popover and keeps that placement while it still fits', async () => {
    let triggerRect = {
      x: 120,
      y: 300,
      top: 300,
      right: 360,
      bottom: 336,
      left: 120,
      width: 240,
      height: 36,
      toJSON: () => ({}),
    };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => triggerRect,
    );

    render(
      <SearchableModelSelect
        models={Array.from({ length: 9 }, (_, index) => ({
          id: `model-${index}`,
          label: `Model ${index}`,
        }))}
        value="model-0"
        onChange={vi.fn()}
        searchPlaceholder="Search models"
        popoverTestId="model-popover"
        getPopoverBoundary={() => ({
          top: 80,
          right: 500,
          bottom: 400,
          left: 8,
        })}
      />,
    );

    fireEvent.click(screen.getByRole('combobox'));

    const popover = await screen.findByTestId('model-popover');
    expect(popover.style.bottom).toBe(`${window.innerHeight - 300 + 6}px`);
    expect(popover.style.maxHeight).toBe('214px');

    triggerRect = {
      ...triggerRect,
      y: 200,
      top: 200,
      bottom: 236,
    };
    fireEvent.scroll(window);

    await waitFor(() => {
      expect(popover.style.bottom).toBe(`${window.innerHeight - 200 + 6}px`);
      expect(popover.style.maxHeight).toBe('114px');
    });
  });

  it('renders capability tag and cost metadata as option text', async () => {
    render(
      <SearchableModelSelect
        models={[
          {
            id: 'deepseek-v4-flash',
            label: 'deepseek-v4-flash',
            metadata: { cost: 'low', capability: 'standard' },
          },
        ]}
        value="deepseek-v4-flash"
        onChange={vi.fn()}
        searchPlaceholder="Search models"
        minSearchableOptions={1}
      />,
    );

    fireEvent.click(screen.getByRole('combobox'));

    // Flat list = a provider's own catalog (BYOK), where the label IS the id
    // the request will carry, so it is shown verbatim. The company-grouped
    // catalog is the surface that shortens it (see the compact-switcher test).
    const option = await screen.findByRole('option', { name: /^deepseek-v4-flash$/ });
    expect(option.textContent).toContain('Low cost');
    expect(option.textContent).toContain('Standard');
    expect(option.getAttribute('aria-labelledby')).toBeTruthy();
    expect(option.getAttribute('aria-describedby')).toBeTruthy();
    expect(option).toHaveAccessibleName('deepseek-v4-flash');
    expect(option).toHaveAccessibleDescription('Low cost Standard');
    expect(option.querySelector('[data-description]')).toBeNull();
    expect(option.querySelector('[data-label]')).toBeNull();
  });

  it('disables unavailable options and shows the provided hint', async () => {
    const onChange = vi.fn();
    render(
      <SearchableModelSelect
        models={[
          { id: 'deepseek-v4-flash', label: 'deepseek-v4-flash', default: true },
          { id: 'deepseek-v4-pro', label: 'deepseek-v4-pro', enabled: false },
        ]}
        value="deepseek-v4-flash"
        onChange={onChange}
        searchPlaceholder="Search models"
        disabledOptionHint={(option) =>
          option.enabled === false ? '请升级后使用高级模型' : null
        }
      />,
    );

    fireEvent.click(screen.getByRole('combobox'));

    const disabledOption = await screen.findByRole('option', { name: /^deepseek-v4-pro$/ });
    expect(disabledOption.hasAttribute('disabled')).toBe(true);
    expect(disabledOption.getAttribute('aria-describedby')).toBeTruthy();
    expect(disabledOption.textContent).toContain('请升级后使用高级模型');

    fireEvent.click(disabledOption);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('renders a lock affordance for disabled options that opens the upgrade destination', async () => {
    const onChange = vi.fn();
    const onDisabledOptionUpgrade = vi.fn();
    render(
      <SearchableModelSelect
        models={[
          { id: 'deepseek-v4-flash', label: 'deepseek-v4-flash', default: true },
          { id: 'deepseek-v4-pro', label: 'deepseek-v4-pro', enabled: false },
        ]}
        value="deepseek-v4-flash"
        onChange={onChange}
        searchPlaceholder="Search models"
        disabledOptionHint={(option) =>
          option.enabled === false ? 'Upgrade to use' : null
        }
        onDisabledOptionUpgrade={onDisabledOptionUpgrade}
      />,
    );

    fireEvent.click(screen.getByRole('combobox'));

    // The inline hint text is replaced by the lock affordance whose accessible
    // name (and tooltip) carry the hint.
    const disabledOption = await screen.findByRole('option', {
      name: /^deepseek-v4-pro$/,
    });
    expect(disabledOption.getAttribute('aria-disabled')).toBe('true');

    const lock = screen.getByTestId('model-option-upgrade-lock');
    expect(lock.getAttribute('aria-label')).toBe('Upgrade to use');
    expect(lock.getAttribute('title')).toBe('Upgrade to use');

    fireEvent.click(lock);
    expect(onDisabledOptionUpgrade).toHaveBeenCalledTimes(1);
    expect(onDisabledOptionUpgrade).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'deepseek-v4-pro' }),
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps upgrade affordances outside the truncating model label', async () => {
    const longModelLabel = 'gemini-3-flash-preview-with-an-extra-long-provider-suffix';

    render(
      <SearchableModelSelect
        models={[
          { id: 'deepseek-v4-flash', label: 'deepseek-v4-flash', default: true },
          {
            id: 'google/gemini-3-flash-preview',
            label: longModelLabel,
            enabled: false,
            metadata: { capability: 'standard' },
          },
        ]}
        value="deepseek-v4-flash"
        onChange={vi.fn()}
        searchPlaceholder="Search models"
        disabledOptionHint={(option) =>
          option.enabled === false ? 'Upgrade to use' : null
        }
        onDisabledOptionUpgrade={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('combobox'));

    const disabledOption = await screen.findByRole('option', {
      name: longModelLabel,
    });
    const label = disabledOption.querySelector('.model-select-searchable__option-label');
    const affordances = disabledOption.querySelector(
      '.model-select-searchable__option-affordances',
    );
    const lock = screen.getByTestId('model-option-upgrade-lock');
    const badge = disabledOption.querySelector('.model-select-searchable__option-badge');

    expect(label?.textContent).toBe(longModelLabel);
    expect(label?.contains(lock)).toBe(false);
    expect(affordances?.contains(lock)).toBe(true);
    expect(affordances?.contains(badge)).toBe(true);
    expect(disabledOption).toHaveAccessibleName(longModelLabel);
  });

  it('exposes the full model name on hover for same-prefix long ids', async () => {
    // The report: two OpenRouter variants share a prefix, the row label is
    // ellipsised, and no title leaves the two indistinguishable. Hovering any
    // row must reveal the complete name it stands for.
    const models: AgentModelOption[] = [
      {
        id: 'openrouter/google/gemini-2.5-pro-preview-06-05',
        label: 'openrouter/google/gemini-2.5-pro-preview-06-05',
      },
      {
        id: 'openrouter/google/gemini-2.5-pro-preview-05-06',
        label: 'openrouter/google/gemini-2.5-pro-preview-05-06',
      },
    ];
    render(
      <SearchableModelSelect
        models={models}
        value={models[0]!.id}
        onChange={vi.fn()}
        searchPlaceholder="Search models"
      />,
    );

    fireEvent.click(screen.getByRole('combobox'));

    for (const model of models) {
      const option = await screen.findByRole('option', { name: model.label });
      expect(option.getAttribute('title')).toBe(model.label);
    }
    // The trigger readout truncates the same way, so it carries the full name
    // on hover too.
    expect(screen.getByRole('combobox').getAttribute('title')).toBe(models[0]!.label);
  });

  it('keeps the full name in the hover title when the row shortens it', async () => {
    render(
      <SearchableModelSelect
        models={[
          { id: 'deepseek-v4-flash', label: 'deepseek-v4-flash' },
          { id: 'deepseek-v4-pro', label: 'deepseek-v4-pro' },
          { id: 'claude-opus-4.6', label: 'claude-opus-4.6' },
        ]}
        value="deepseek-v4-flash"
        onChange={vi.fn()}
        searchPlaceholder="Search models"
        groupByCompany
        minSearchableOptions={2}
      />,
    );

    fireEvent.click(screen.getByRole('combobox'));

    // The company-grouped row drops the company token (`v4-pro`) because the
    // brand mark already carries it; the title restores the full identity.
    const option = await screen.findByRole('option', { name: 'v4-pro' });
    expect(option.textContent).toContain('v4-pro');
    expect(option.getAttribute('title')).toBe('deepseek-v4-pro');
  });
});
