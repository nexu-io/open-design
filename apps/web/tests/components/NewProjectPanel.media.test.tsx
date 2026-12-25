// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NewProjectPanel } from '../../src/components/NewProjectPanel';
import { resetVelaMediaModelsCacheForTests } from '../../src/media/vela-models';

describe('NewProjectPanel media provider badges', () => {
  beforeEach(() => {
    resetVelaMediaModelsCacheForTests();
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
      unobserve() {}
    });
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('treats daemon-restored apiKeyConfigured providers as configured', () => {
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={vi.fn()}
        mediaProviders={{
          openai: {
            apiKey: '',
            apiKeyConfigured: true,
            apiKeyTail: '1234',
            baseUrl: '',
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    // Model picker is now a combobox — open the popover so the
    // provider group + status badge become visible in the DOM.
    fireEvent.click(screen.getByTestId('model-picker-trigger'));

    const openaiGroup = screen.getByText('OpenAI').closest('.ds-picker-group');
    expect(openaiGroup?.textContent).toContain('Configured');
    expect(openaiGroup?.textContent).not.toContain('Integrated');
  });

  it('hides provider models until the provider has usable credentials', () => {
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={vi.fn()}
        mediaProviders={{}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    fireEvent.click(screen.getByTestId('model-picker-trigger'));

    expect(screen.queryByText('OpenAI')).toBeNull();
    expect(screen.queryByTestId('model-picker-option-gpt-image-2')).toBeNull();
  });

  it('offers configured Fal image models and saves the selected model ID', () => {
    // Fal is integrated daemon-side (renderFalImage) and the only provider the
    // user configured here. Its catalogue must be selectable so an image
    // project can be routed to Fal instead of the unavailable Cloud binary.
    const onCreate = vi.fn();
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={onCreate}
        mediaProviders={{
          fal: {
            apiKey: '',
            apiKeyConfigured: true,
            apiKeyTail: '1234',
            baseUrl: 'https://fal.run',
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    fireEvent.click(screen.getByTestId('model-picker-trigger'));

    const falGroup = screen.getByText('Fal.ai').closest('.ds-picker-group');
    expect(falGroup?.textContent).toContain('Configured');
    // Configuring a provider makes its models selectable; it must not move the
    // managed default, which the maintainers deliberately kept (#7601 review).
    expect(screen.getByTestId('model-picker-option-vela/gpt-image-2')).toBeDefined();
    fireEvent.click(screen.getByTestId('model-picker-option-flux-pro-ultra'));
    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Fal image' },
    });
    fireEvent.click(screen.getByTestId('create-project'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          kind: 'image',
          imageModel: 'flux-pro-ultra',
        }),
      }),
    );
  });

  it('still defaults an untouched image project to the managed Cloud route when Fal is configured', async () => {
    const onCreate = vi.fn();
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={onCreate}
        mediaProviders={{
          fal: {
            apiKey: '',
            apiKeyConfigured: true,
            apiKeyTail: '1234',
            baseUrl: 'https://fal.run',
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    await waitFor(() => {
      expect(screen.getByTestId('model-picker-trigger').textContent).toContain('gpt-image-2 (Cloud)');
    });
    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Untouched Fal image' },
    });
    fireEvent.click(screen.getByTestId('create-project'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          kind: 'image',
          imageModel: 'vela/gpt-image-2',
        }),
      }),
    );
  });

  it('keeps Fal image models out of the picker until Fal is configured', () => {
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={vi.fn()}
        mediaProviders={{}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    fireEvent.click(screen.getByTestId('model-picker-trigger'));

    expect(screen.queryByText('Fal.ai')).toBeNull();
    expect(screen.queryByTestId('model-picker-option-flux-pro-ultra')).toBeNull();
  });

  it('uses Vela as the default image provider without media API credentials', async () => {
    const onCreate = vi.fn();
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={onCreate}
        mediaProviders={{}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    await waitFor(() => {
      expect(screen.getByTestId('model-picker-trigger').textContent).toContain('gpt-image-2 (Cloud)');
    });
    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Vela default image' },
    });
    fireEvent.click(screen.getByTestId('create-project'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          kind: 'image',
          imageModel: 'vela/gpt-image-2',
          imageAspect: '1:1',
        }),
      }),
    );
  });

  it('offers the Cloud image models and saves the selected model ID', () => {
    const onCreate = vi.fn();
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={onCreate}
        mediaProviders={{}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    fireEvent.click(screen.getByTestId('model-picker-trigger'));
    for (const id of [
      'vela/gpt-image-2',
      'vela/nano-banana-2',
      'vela/nano-banana-2-lite',
      'vela/seedream-5.0',
      'vela/seedream-5.0-pro',
      'vela/seedream-5.5',
      'vela/gpt-image-2.6-flare',
      'vela/gpt-image-2.6-sunburst',
      'vela/seedream-5.0-flash',
    ]) {
      expect(screen.getByTestId(`model-picker-option-${id}`)).toBeDefined();
    }

    fireEvent.click(screen.getByTestId('model-picker-option-vela/seedream-5.5'));
    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Cloud image generation' },
    });
    fireEvent.click(screen.getByTestId('create-project'));
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          kind: 'image',
          imageModel: 'vela/seedream-5.5',
        }),
      }),
    );
  });

  it('treats a legacy template gpt-image-2 recommendation as the managed Cloud route', async () => {
    const template = {
      id: 'legacy-gpt-image-template',
      surface: 'image' as const,
      title: 'Legacy GPT image template',
      summary: 'A legacy first-party image template.',
      category: 'Poster',
      tags: ['legacy'],
      model: 'gpt-image-2',
      aspect: '16:9' as const,
      source: {
        repo: 'example/templates',
        license: 'MIT',
      },
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      promptTemplate: {
        ...template,
        prompt: 'A detailed cinematic image prompt with enough content for validation.',
      },
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })));
    const onCreate = vi.fn();

    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[template]}
        onCreate={onCreate}
        mediaProviders={{
          openai: {
            apiKey: '',
            apiKeyConfigured: true,
            apiKeyTail: '1234',
            baseUrl: '',
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    fireEvent.click(screen.getByTestId('prompt-template-trigger'));
    fireEvent.click(screen.getByRole('option', { name: /Legacy GPT image template/ }));
    await waitFor(() => {
      expect(screen.getByTestId('prompt-template-body')).toHaveValue(
        'A detailed cinematic image prompt with enough content for validation.',
      );
    });
    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Managed template image' },
    });
    fireEvent.click(screen.getByTestId('create-project'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          kind: 'image',
          imageModel: 'vela/gpt-image-2',
          imageAspect: '16:9',
          promptTemplate: expect.objectContaining({
            model: 'vela/gpt-image-2',
          }),
        }),
      }),
    );
  });

  it('preserves an explicit OpenAI model picker selection as BYOK', () => {
    const onCreate = vi.fn();
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={onCreate}
        mediaProviders={{
          openai: {
            apiKey: '',
            apiKeyConfigured: true,
            apiKeyTail: '1234',
            baseUrl: '',
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    fireEvent.click(screen.getByTestId('model-picker-trigger'));
    fireEvent.click(screen.getByTestId('model-picker-option-gpt-image-2'));
    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Explicit BYOK image' },
    });
    fireEvent.click(screen.getByTestId('create-project'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          imageModel: 'gpt-image-2',
        }),
      }),
    );
  });

  it('does not treat OpenAI OAuth-only markers as usable image credentials', () => {
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={vi.fn()}
        mediaProviders={{
          openai: {
            apiKey: '',
            apiKeyConfigured: true,
            apiKeyTail: '',
            source: 'oauth-codex',
            baseUrl: '',
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    fireEvent.click(screen.getByTestId('model-picker-trigger'));

    expect(screen.queryByText('OpenAI')).toBeNull();
    expect(screen.queryByTestId('model-picker-option-gpt-image-2')).toBeNull();
  });

  it('keeps the managed Vela default when another provider is configured', () => {
    const onCreate = vi.fn();
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={onCreate}
        mediaProviders={{
          volcengine: {
            apiKey: '',
            apiKeyConfigured: true,
            apiKeyTail: '5678',
            baseUrl: '',
          },
        }}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Configured provider image' },
    });
    fireEvent.click(screen.getByTestId('create-project'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          imageModel: 'vela/gpt-image-2',
        }),
      }),
    );
  });

  it('filters Vela aspects for seedream-5.5 and forwards optional resolution and quality', () => {
    const onCreate = vi.fn();
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={onCreate}
        mediaProviders={{}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Image' }));
    fireEvent.click(screen.getByRole('button', { name: '2K' }));
    fireEvent.click(screen.getByRole('button', { name: 'high' }));

    // Switching to seedream-5.5 restricts ratios to 1:1 and clears quality because it has no quality tiers.
    fireEvent.click(screen.getByTestId('model-picker-trigger'));
    fireEvent.click(screen.getByTestId('model-picker-option-vela/seedream-5.5'));
    expect(screen.getAllByRole('radio').map((node) => node.textContent)).toEqual(['1:1']);
    expect(screen.queryByRole('button', { name: 'high' })).toBeNull();

    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Seedream 5.5 2K' },
    });
    fireEvent.click(screen.getByTestId('create-project'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          kind: 'image',
          imageModel: 'vela/seedream-5.5',
          imageAspect: '1:1',
          imageResolution: '2K',
        }),
      }),
    );
    expect(onCreate.mock.calls[0]?.[0]?.metadata).not.toHaveProperty('imageQuality');
  });

  it('offers live dynamic Vela video models in the Video tab and saves the selected model ID', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/media/providers/vela/models')) {
        return new Response(JSON.stringify({
          ok: true,
          image: [
            { id: 'vela/gpt-image-2', label: 'gpt-image-2 (Cloud)', hint: 'Cloud', provider: 'vela', caps: ['t2i', 'i2i'], default: true },
          ],
          video: [
            { id: 'vela/magi-2', label: 'Magi-2 (Cloud)', hint: 'OpenDesign Cloud · dynamic video', provider: 'vela', caps: ['t2v', 'i2v'] },
          ],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }));
    const onCreate = vi.fn();

    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={onCreate}
        mediaProviders={{}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByTestId('new-project-media-surface-video'));
    fireEvent.click(screen.getByTestId('model-picker-trigger'));
    await waitFor(() => {
      expect(screen.getByTestId('model-picker-option-vela/magi-2')).toBeDefined();
    });
    expect(screen.queryByTestId('model-picker-option-vela/doubao-seedance-2-0-260128')).toBeNull();

    fireEvent.click(screen.getByTestId('model-picker-option-vela/magi-2'));
    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Dynamic Cloud video' },
    });
    fireEvent.click(screen.getByTestId('create-project'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          kind: 'video',
          videoModel: 'vela/magi-2',
        }),
      }),
    );
  });

  it('preserves hyperframes-html as the default video model when the hyperframes skill is present', async () => {
    const onCreate = vi.fn();
    render(
      <NewProjectPanel
        skills={[
          {
            id: 'hyperframes',
            name: 'HyperFrames',
            description: 'HTML motion video',
            mode: 'video',
            surface: 'video',
            previewType: 'video',
            designSystemRequired: false,
            defaultFor: ['video'],
            triggers: [],
            upstream: null,
            hasBody: true,
            examplePrompt: 'Create a video',
            aggregatesExamples: false,
          },
        ]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={onCreate}
        mediaProviders={{}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByTestId('new-project-media-surface-video'));
    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Video automation smoke' },
    });
    fireEvent.click(screen.getByTestId('create-project'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          kind: 'video',
          videoModel: 'hyperframes-html',
        }),
      }),
    );
  });

  it('defaults to hyperframes-html on the Video surface even when hyperframes lacks defaultFor video', async () => {
    const onCreate = vi.fn();
    render(
      <NewProjectPanel
        skills={[
          {
            id: 'hyperframes',
            name: 'HyperFrames',
            description: 'HTML motion video',
            mode: 'video',
            surface: 'video',
            previewType: 'html',
            designSystemRequired: false,
            defaultFor: [],
            triggers: [],
            upstream: null,
            hasBody: true,
            examplePrompt: 'Create a video',
            aggregatesExamples: false,
          },
          {
            id: 'video-shortform',
            name: 'Shortform Video',
            description: 'Shortform video',
            mode: 'video',
            surface: 'video',
            previewType: 'video',
            designSystemRequired: false,
            defaultFor: [],
            triggers: [],
            upstream: null,
            hasBody: true,
            examplePrompt: 'Create a short video',
            aggregatesExamples: false,
          },
        ]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={onCreate}
        mediaProviders={{}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByTestId('new-project-media-surface-video'));
    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Video automation smoke' },
    });
    fireEvent.click(screen.getByTestId('create-project'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        skillId: 'hyperframes',
        metadata: expect.objectContaining({
          kind: 'video',
          videoModel: 'hyperframes-html',
        }),
      }),
    );
  });

  it('defaults to hyperframes-html when skills are empty and no BYOK video providers are configured', async () => {
    const onCreate = vi.fn();
    render(
      <NewProjectPanel
        skills={[]}
        designSystems={[]}
        defaultDesignSystemId={null}
        templates={[]}
        onDeleteTemplate={vi.fn()}
        promptTemplates={[]}
        onCreate={onCreate}
        mediaProviders={{}}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Media' }));
    fireEvent.click(screen.getByTestId('new-project-media-surface-video'));
    fireEvent.change(screen.getByTestId('new-project-name'), {
      target: { value: 'Video smoke empty skills' },
    });
    fireEvent.click(screen.getByTestId('create-project'));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          kind: 'video',
          videoModel: 'hyperframes-html',
        }),
      }),
    );
  });
});
