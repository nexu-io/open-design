import { usePendingAction } from './usePendingAction';
import { Button } from 'open-design-ui/button';
import { useState, type ReactNode } from 'react';
import { hostedDesignImport } from '../../../shared/external-game-mcp';
import { cloudAudioRecovery } from '../../../shared/external-media-mcp';
import { hostedOpenGameTools } from '../../../shared/integration';
import { useI18n } from '../i18n/I18n';
import { RiArrowDownSLine, RiFileCopyLine } from 'open-design-ui/icons';
import { hostedImageUpload, hostedMediaQuote } from './mcpCapabilities';

const starters = [
  hostedMediaQuote,
  { capability: 'private-design', tools: ['opendesign_project_write', 'opendesign_project_read', 'opendesign_file_write'], title: 'Build and preview a design', prompt: 'Create a clean product launch landing page in Design Studio. Save it and open its private preview. If you can’t open my browser, give me a clickable Studio link.' },
  hostedDesignImport,
  { capability: 'private-game', tools: ['opendesign_project_write', 'opendesign_project_read', 'opendesign_file_write'], title: 'Build and preview a playable game', prompt: 'Make a game where I catch falling stars. Save it and open its private preview in Game Studio. If you can’t open my browser, give me a clickable Studio link.' },
  { capability: 'share-project', tools: ['opendesign_project_read', 'opendesign_present'], title: 'Share a saved project', prompt: 'Publish the saved design or game version I selected and give me a public link anyone can view without signing in.' },
  hostedImageUpload,
  { capability: 'openmotion_assets_use', tools: ['openmotion_media_use', 'openmotion_assets_use'], title: 'Generate visual assets', prompt: 'List image models and use action=estimate for one editorial hero image. Show me the price and wait for my approval before generating and saving it to Assets. If it expires or settings change, quote again and ask again. On quote_unavailable, tell me and stop. Never assume it is free.' },
];

export function McpHostedGameSteps({ agent, children, tools, enabled, onCopy }: {
  agent: string;
  children: ReactNode;
  tools: Set<string>;
  enabled: boolean;
  onCopy: (text: string, capability: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const copy = usePendingAction();
  const [fallback, setFallback] = useState<string | null>(null);

  return (
    <ol className="om-mcp-media-steps">
      <li>
        <h2><span className="om-mcp-step-number" aria-hidden="true">1</span>{t('Connect your Agent')}</h2>
        {children}
      </li>
      <li>
        <h2><span className="om-mcp-step-number" aria-hidden="true">2</span>{t('Start creating in {agent}', { agent })}</h2>
        <div className="om-mcp-media-starters">
          {starters.map(({ capability, tools: required, title, prompt }) => (
            <Button type="button" variant="plain" className="om-mcp-stage-step om-mcp-media-starter" key={capability}
              loading={copy.pending === capability}
              disabled={copy.pending !== null || !enabled || !required.every(tool => tools.has(tool))} title={t('Copy example prompt')}
              onClick={() => void copy.run(capability, async () => {
                const text = t(prompt);
                setFallback(await onCopy(text, capability) ? null : text);
              })}>
              <span className="om-mcp-stage-step-head">{t(title)}{copy.pending !== capability && <RiFileCopyLine size={16} aria-hidden="true" />}</span>
              <span className="om-mcp-stage-step-desc">{t(prompt)}</span>
            </Button>
          ))}
        </div>
        {fallback && <textarea className="om-field w-full" aria-label={t('Creation instruction')} rows={3} readOnly value={fallback} onFocus={event => event.currentTarget.select()} />}
      </li>
    </ol>
  );
}

export function McpHostedGameFaq({ tools, onOpen }: { tools: Set<string>; onOpen: (index: number) => void }) {
  const { t } = useI18n();
  const publishedTools = hostedOpenGameTools.filter(tool => tools.has(tool.name));
  return (
    <section id="mcp-faq" className="om-mcp-content om-mcp-section om-mcp-media-faq" aria-labelledby="mcp-faq-heading">
      <div className="om-mcp-faq-layout">
        <h2 id="mcp-faq-heading">{t('Frequently asked questions')}</h2>
        <div className="om-mcp-faq-acc-list">
          <details className="om-mcp-faq-acc" open>
            <summary onClick={event => { if (!event.currentTarget.closest('details')?.open) onOpen(1); }}>{t('What can my Agent do here?')}<RiArrowDownSLine size={18} aria-hidden="true" /></summary>
            <p className="om-mcp-faq-ans">{t('Your Agent can list, create, and edit design projects and playable games in your workspace. Ask for a preview to open your project in OpenDesign Studio and review the current save on the right. If your Agent cannot open a browser, it gives you a clickable Studio link. Saving and previewing are private.')}</p>
            <p className="om-mcp-faq-ans">{t(hostedMediaQuote.help)}</p>
            <p className="om-mcp-faq-ans">{t('Your Agent can find image, video, and audio models, generate media, and check or retrieve saved results in Assets.')}</p>
            <p className="om-mcp-faq-ans">{t(cloudAudioRecovery)}</p>
            <p className="om-mcp-faq-ans">{t(hostedDesignImport.help)}</p>
          </details>
          <details className="om-mcp-faq-acc" onToggle={event => { if (event.currentTarget.open) onOpen(2); }}>
            <summary>{t('What if my Agent cannot connect?')}<RiArrowDownSLine size={18} aria-hidden="true" /></summary>
            <p className="om-mcp-faq-ans">{t('Check the MCP address, sign in to the correct workspace with OAuth or a personal access token, then reconnect your client.')}</p>
            <p className="om-mcp-faq-ans">{t(hostedImageUpload.description)}</p>
            <p className="om-mcp-faq-ans">{t('If you previously authorized media only, authorize the connection again with projects:read and projects:write to work on projects.')}</p>
          </details>
          <details className="om-mcp-faq-acc" onToggle={event => { if (event.currentTarget.open) onOpen(4); }}>
            <summary>{t('Who can view my shared project?')}<RiArrowDownSLine size={18} aria-hidden="true" /></summary>
            <p className="om-mcp-faq-ans">{t('When you ask your Agent to share a saved version, anyone with the link can open it without signing in. Ask your Agent to check sharing status or stop sharing to disable the link. Resuming restores the same link and version. Your private Studio preview stays available.')}</p>
          </details>
          <details className="om-mcp-faq-acc" onToggle={event => { if (event.currentTarget.open) onOpen(5); }}>
            <summary>{t('What if someone edited the project before I saved?')}<RiArrowDownSLine size={18} aria-hidden="true" /></summary>
            <p className="om-mcp-faq-ans">{t('Ask your Agent to reopen the project, read the changed files, and merge your edits with the latest changes. Then retry the save using the revision it just read.')}</p>
          </details>
          {publishedTools.length > 0 && (
            <details className="om-mcp-faq-acc" onToggle={event => { if (event.currentTarget.open) onOpen(3); }}>
              <summary>{t('Tools exposed by this installation')}<RiArrowDownSLine size={18} aria-hidden="true" /></summary>
              <dl className="om-mcp-media-tools">
                {publishedTools.map(tool => (
                  <div key={tool.name}><dt><code>{tool.name}</code></dt><dd>{'actions' in tool ? tool.actions.join(' · ') : t(tool.description)}</dd></div>
                ))}
              </dl>
            </details>
          )}
        </div>
      </div>
    </section>
  );
}
