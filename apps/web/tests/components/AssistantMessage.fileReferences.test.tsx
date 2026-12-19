// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssistantMessage } from '../../src/components/AssistantMessage';
import type { ChatMessage } from '../../src/types';

afterEach(cleanup);

function messageWithText(text: string): ChatMessage {
  return {
    id: 'assistant-1',
    role: 'assistant',
    content: text,
    events: [{ kind: 'text', text }],
    startedAt: 1_000,
    endedAt: 3_000,
    runStatus: 'succeeded',
  };
}

function renderMessage(text: string, names: string[]) {
  const onRequestOpenFile = vi.fn();
  const result = render(
    <AssistantMessage
      message={messageWithText(text)}
      streaming={false}
      projectId="project-1"
      projectFileNames={new Set(names)}
      onRequestOpenFile={onRequestOpenFile}
    />,
  );
  return { ...result, onRequestOpenFile };
}

describe('assistant inline file references', () => {
  it('opens exact paths, preferring a root file over matching basenames', () => {
    const { onRequestOpenFile } = renderMessage(
      'Compare `index.html` with `src/index.html`.',
      ['archive/index.html', 'src/index.html', 'index.html'],
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open index.html' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open src/index.html' }));

    expect(onRequestOpenFile.mock.calls).toEqual([['index.html'], ['src/index.html']]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('routes repeated basename mentions to the same project path', () => {
    const { onRequestOpenFile } = renderMessage(
      'Open `Mock Page.html`. I updated `Mock Page.html` again.',
      ['drafts/Mock Page.html'],
    );

    const mentions = screen.getAllByRole('button', { name: 'Open Mock Page.html' });
    expect(mentions).toHaveLength(2);
    for (const mention of mentions) fireEvent.click(mention);

    expect(onRequestOpenFile.mock.calls).toEqual([
      ['drafts/Mock Page.html'],
      ['drafts/Mock Page.html'],
    ]);
  });

  it('offers full paths for an ambiguous basename and opens only the chosen file', () => {
    const { onRequestOpenFile } = renderMessage(
      'Open `index.html`.',
      ['src/index.html', 'demo/index.html', 'src/other.html'],
    );

    const trigger = screen.getByRole('button', { name: 'Open index.html' });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Open index.html' });
    expect(within(dialog).getByRole('button', { name: 'demo/index.html' })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'src/other.html' })).toBeNull();
    expect(onRequestOpenFile).not.toHaveBeenCalled();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(onRequestOpenFile).not.toHaveBeenCalled();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'src/index.html' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onRequestOpenFile.mock.calls).toEqual([['src/index.html']]);
  });

  it('updates an existing mention when the project file inventory changes', () => {
    const message = messageWithText('Open `index.html`.');
    const onRequestOpenFile = vi.fn();
    const renderWithFiles = (names: string[]) => (
      <AssistantMessage
        message={message}
        streaming={false}
        projectId="project-1"
        projectFileNames={new Set(names)}
        onRequestOpenFile={onRequestOpenFile}
      />
    );
    const { rerender } = render(renderWithFiles([]));
    expect(screen.getByText('index.html').tagName).toBe('CODE');

    rerender(renderWithFiles(['demo/index.html', 'src/index.html']));
    fireEvent.click(screen.getByRole('button', { name: 'Open index.html' }));
    expect(screen.getByRole('dialog')).toBeTruthy();

    rerender(renderWithFiles(['src/index.html']));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open index.html' }));
    expect(onRequestOpenFile.mock.calls).toEqual([['src/index.html']]);
  });

  it('keeps unmatched references and fenced code as code', () => {
    const { container, onRequestOpenFile } = renderMessage(
      'Use `npm run build` on `old/index.html`.\n\n```\n`src/index.html`\n```',
      ['src/index.html'],
    );

    expect(screen.getByText('npm run build').tagName).toBe('CODE');
    expect(screen.getByText('old/index.html').tagName).toBe('CODE');
    expect(container.querySelector('pre code')?.textContent).toBe('`src/index.html`');
    expect(screen.queryByRole('button', { name: 'Open src/index.html' })).toBeNull();
    expect(onRequestOpenFile).not.toHaveBeenCalled();
  });

  it('keeps file mentions as code when the host has no workspace opener', () => {
    render(
      <AssistantMessage
        message={messageWithText('Open `index.html`.')}
        streaming={false}
        projectId="project-1"
        projectFileNames={new Set(['index.html'])}
      />,
    );

    expect(screen.getByText('index.html').tagName).toBe('CODE');
    expect(screen.queryByRole('button', { name: 'Open index.html' })).toBeNull();
  });

  it('opens references from assistant prose within a running execution record', () => {
    const text = 'I will update `index.html` now.';
    const message: ChatMessage = {
      ...messageWithText(text),
      runId: 'run-1',
      runStatus: 'running',
      endedAt: undefined,
      events: [
        { kind: 'done_key', key: 'a7f3c91ed2b40561' },
        { kind: 'text', text },
        {
          kind: 'tool_use',
          id: 'todo-1',
          name: 'TodoWrite',
          input: { todos: [{ content: 'Update the design', status: 'in_progress' }] },
        },
      ],
    };
    const onRequestOpenFile = vi.fn();
    render(
      <AssistantMessage
        message={message}
        streaming
        isLast
        projectId="project-1"
        projectFileNames={new Set(['src/index.html'])}
        onRequestOpenFile={onRequestOpenFile}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open index.html' }));
    expect(onRequestOpenFile.mock.calls).toEqual([['src/index.html']]);
  });
});
