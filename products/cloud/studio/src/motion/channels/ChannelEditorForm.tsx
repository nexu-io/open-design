import { useEffect, useMemo, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type {
  ChannelAccessPolicy,
  ChannelSummary,
  ChannelTestResult,
} from '../../../../shared/channels';
import { Select } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { ChannelPlatformIcon } from '../ChannelPlatformIcon';
import { Toggle } from '../settingsPrimitives';
import { ChannelErrorAlert } from './ChannelErrorAlert';
import { ChannelSetupGuide } from './ChannelSetupGuide';
import { FeishuQuickConnectCard, type ChannelTrackingContext } from './FeishuQuickConnectCard';
import {
  buildDiscordBotInviteUrl,
  buildSlackPrefilledAppUrl,
  extractFeishuCredentials,
  FEISHU_PERMISSIONS_JSON,
  formatChannelTestSuccessMessage,
  resolveConsoleLink,
  type ChannelFormState,
  type CloudPlatformConfig,
} from './channelSettingsConfig';

export type ChannelEditorFormProps = {
  form: ChannelFormState;
  setForm: Dispatch<SetStateAction<ChannelFormState>>;
  activeSpec: CloudPlatformConfig;
  editingChannel: ChannelSummary | null;
  revealedSecrets: Record<string, boolean>;
  setRevealedSecrets: Dispatch<SetStateAction<Record<string, boolean>>>;
  testingDraft: boolean;
  testResult: ChannelTestResult | null;
  setTestResult: Dispatch<SetStateAction<ChannelTestResult | null>>;
  saving: boolean;
  formError: string | null;
  formErrorMeta?: { code?: string; httpStatus?: number; workspaceName?: string; sameWorkspace?: boolean } | null;
  testErrorMeta?: { code?: string; httpStatus?: number; workspaceName?: string; sameWorkspace?: boolean } | null;
  setFormError: Dispatch<SetStateAction<string | null>>;
  authRequired?: boolean;
  onSignIn?: () => void;
  onAuthRequired?: () => void;
  onClose: () => void;
  onSave: (event: FormEvent) => Promise<void>;
  onTestDraft: () => Promise<void>;
  onCopyText: (text: string, feedback: string) => Promise<void>;
  onFeishuQuickConnected: (channel: ChannelSummary, autoBoundOwner: boolean) => void;
  trackingContext?: ChannelTrackingContext;
};

export function ChannelEditorForm({
  form,
  setForm,
  activeSpec,
  editingChannel,
  revealedSecrets,
  setRevealedSecrets,
  testingDraft,
  testResult,
  setTestResult,
  saving,
  formError,
  formErrorMeta,
  testErrorMeta,
  setFormError,
  authRequired = false,
  onSignIn,
  onAuthRequired,
  onClose,
  onSave,
  onTestDraft,
  onCopyText,
  onFeishuQuickConnected,
  trackingContext,
}: ChannelEditorFormProps) {
  const { t } = useI18n();
  const isFeishuCreate = form.platform === 'feishu' && !form.editingId;
  const [qrLocked, setQrLocked] = useState(false);
  const [manualOpen, setManualOpen] = useState(!isFeishuCreate);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [guideExpandSignal, setGuideExpandSignal] = useState(0);
  const guideWrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setManualOpen(!(form.platform === 'feishu' && !form.editingId));
    setAdvancedOpen(false);
    setGuideExpandSignal(0);
  }, [form.platform, form.editingId]);

  const handleOpenGuide = () => {
    setManualOpen(true);
    setGuideExpandSignal((prev) => prev + 1);
    guideWrapperRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  };

  const consoleLink = useMemo(
    () => resolveConsoleLink(form.platform, form.feishuDomain),
    [form.platform, form.feishuDomain],
  );

  const slackPrefilledUrl = useMemo(
    () => (form.platform === 'slack' ? buildSlackPrefilledAppUrl() : null),
    [form.platform],
  );

  const discordBotId = form.platform === 'discord'
    ? (testResult?.ok ? testResult.botIdentity?.botId : undefined) ?? editingChannel?.botIdentity?.botId
    : undefined;
  const discordInviteUrl = useMemo(
    () => (form.platform === 'discord' ? buildDiscordBotInviteUrl(discordBotId) : null),
    [form.platform, discordBotId],
  );

  return (
    <section className="om-card om-channel-editor" aria-label={form.editingId ? t('Edit channel') : t('Connect channel')}>
      {Boolean(form.editingId) && (
        <div className="om-channel-editor-head">
          <div className="om-channel-editor-title">
            <ChannelPlatformIcon platform={form.platform} size={20} badge badgeSize={34} />
            <h2 className="om-subtitle">
              {t('Edit {name}', { name: t(activeSpec.name) })}
            </h2>
          </div>
          <IconButton
            type="button"
            size="sm"
            aria-label={t('Close')}
            icon={<RemixIcon name="close-line" size={16} />}
            onClick={onClose}
          />
        </div>
      )}

      {form.platform === 'feishu' && form.accessPolicy === 'open' && (
        <p className="om-channel-policy-warn">
          {t('Anyone who can reach Odi can create without approval. Their tasks use this workspace’s credits.')}
        </p>
      )}
      {isFeishuCreate && (
        <FeishuQuickConnectCard
          domain={form.feishuDomain}
          onDomainChange={(nextDomain) =>
            setForm((prev) => ({
              ...prev,
              feishuDomain: nextDomain,
            }))
          }
          accessPolicy={form.accessPolicy}
          groupRequireMention={form.groupRequireMention}
          allowWebDeploy={form.allowWebDeploy}
          authRequired={authRequired}
          onSignIn={onSignIn}
          onAuthRequired={onAuthRequired}
          onPendingChange={setQrLocked}
          onConnected={onFeishuQuickConnected}
          trackingContext={trackingContext}
        />
      )}

      {isFeishuCreate && (
        <div className="om-channel-disclosure">
          <Button
            variant="plain"
            type="button"
            className="om-channel-disclosure-toggle"
            disabled={qrLocked}
            aria-expanded={manualOpen && !qrLocked}
            onClick={() => setManualOpen((prev) => !prev)}
          >
            <RemixIcon name={manualOpen ? 'arrow-down-s-line' : 'arrow-right-s-line'} size={15} />
            <span>{t('Use your own bot')}</span>
          </Button>
        </div>
      )}

      {manualOpen && !qrLocked && (
        <form className="om-channel-form" onSubmit={(event) => void onSave(event)}>
          <div className="om-channel-form-intro-row">
            <p className="om-muted om-channel-form-hint">
              {form.platform === 'feishu'
                ? t('Only App ID and App Secret are required; the rest is optional.')
                : form.platform === 'discord'
                  ? t('Only Bot Token is required; the rest is optional.')
                  : t('Only Bot Token and App Token are required; the rest is optional.')}
            </p>
            <a
              href={consoleLink.url}
              target="_blank"
              rel="noopener noreferrer"
              className="om-channel-external-link"
            >
              <span>{t(consoleLink.label)}</span>
              <RemixIcon name="external-link-line" size={13} />
            </a>
          </div>

          {(slackPrefilledUrl || (discordInviteUrl && !(testResult?.ok && testResult.botIdentity?.botId))) && (
            <div className="om-channel-helper-row">
              {slackPrefilledUrl && (
                <a
                  href={slackPrefilledUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="om-button om-channel-link-btn"
                  data-primary=""
                >
                  <RemixIcon name="flashlight-line" size={14} />
                  <span>{t('Create Slack App')}</span>
                </a>
              )}
              {discordInviteUrl && !(testResult?.ok && testResult.botIdentity?.botId) && (
                <>
                  <a
                    href={discordInviteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="om-button om-channel-link-btn"
                  >
                    <RemixIcon name="external-link-line" size={13} />
                    <span>{t('Invite to server')}</span>
                  </a>
                  <Button
                    variant="ghost"
                    type="button"
                    className="om-button"
                    onClick={() => void onCopyText(discordInviteUrl, t('Invite link copied'))}
                  >
                    <RemixIcon name="file-copy-line" size={13} />
                    <span>{t('Copy invite link')}</span>
                  </Button>
                </>
              )}
            </div>
          )}

          <div ref={guideWrapperRef}>
            <ChannelSetupGuide
              platform={form.platform}
              feishuDomain={form.platform === 'feishu' ? form.feishuDomain : undefined}
              defaultExpanded={false}
              expandSignal={guideExpandSignal}
              fallbackSteps={activeSpec.setupSteps}
              feishuPermissionsJson={form.platform === 'feishu' ? FEISHU_PERMISSIONS_JSON : undefined}
              onCopyText={onCopyText}
            />
          </div>

          <div className="om-channel-fields-stack">
            {activeSpec.fields.map((field) => {
              const configured = Boolean(editingChannel?.credentials.configuredFields.includes(field.key));
              const hint = editingChannel?.credentials.hints?.[field.key];
              const revealed = Boolean(revealedSecrets[field.key]);
              const inputValue = form.credentials[field.key] ?? '';
              return (
                <div key={field.key} className="om-channel-field">
                  <div className="om-channel-field-label-row">
                    <span className="om-channel-field-label-group">
                      <label htmlFor={`om-ch-${form.platform}-${field.key}`}>{t(field.label)}</label>
                      {!configured && (
                        <span className="om-channel-field-badge" data-kind="required">
                          {t('Required')}
                        </span>
                      )}
                    </span>
                    {configured && (
                      <span className="om-channel-configured-pill">
                        <RemixIcon name="check-line" size={12} />
                        <span>{hint ? `${t('Configured')} · ${hint}` : t('Configured')}</span>
                      </span>
                    )}
                  </div>
                  <div className="om-field om-channel-secret-wrap">
                    <input
                      id={`om-ch-${form.platform}-${field.key}`}
                      name={field.key}
                      type={field.secret && !revealed ? 'password' : 'text'}
                      autoComplete="off"
                      value={inputValue}
                      placeholder={
                        configured
                          ? (field.formatHint
                              ? t('Leave blank to keep saved ({format})', { format: field.formatHint })
                              : t('Leave blank to keep saved credential'))
                          : t(field.placeholder)
                      }
                      onChange={(event) => {
                        const raw = event.target.value;
                        setTestResult(null);
                        setFormError(null);
                        if (form.platform === 'feishu' && raw.length > 32 && /\s/.test(raw)) {
                          const parsed = extractFeishuCredentials(raw);
                          if (parsed.appId || parsed.appSecret) {
                            setForm((prev) => ({
                              ...prev,
                              credentials: {
                                ...prev.credentials,
                                ...(parsed.appId ? { appId: parsed.appId } : {}),
                                ...(parsed.appSecret ? { appSecret: parsed.appSecret } : {}),
                              },
                            }));
                            return;
                          }
                        }
                        setForm((prev) => ({
                          ...prev,
                          credentials: { ...prev.credentials, [field.key]: raw },
                        }));
                      }}
                    />
                    {field.secret && (
                      <IconButton
                        type="button"
                        size="sm"
                        className="om-channel-secret-toggle"
                        aria-label={revealed ? t('Hide value') : t('Show value')}
                        icon={<RemixIcon name={revealed ? 'eye-off-line' : 'eye-line'} size={14} />}
                        onClick={() =>
                          setRevealedSecrets((prev) => ({ ...prev, [field.key]: !prev[field.key] }))
                        }
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="om-channel-form-grid">
            <label className="om-channel-field">
              <span className="om-channel-field-label-group">
                <span>{t('Display name')}</span>
                <span className="om-channel-field-badge" data-kind="optional">
                  {t('Optional')}
                </span>
              </span>
              <div className="om-field">
                <input
                  type="text"
                  value={form.name}
                  placeholder={t('Defaults to {name}', { name: t(activeSpec.name) })}
                  onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                />
              </div>
            </label>

            {form.platform === 'feishu' && Boolean(form.editingId) && (
              <div className="om-channel-field">
                <span>{t('Service region')}</span>
                <Select
                  label={t('Service region')}
                  value={form.feishuDomain}
                  onCommit={(value) =>
                    setForm((prev) => ({
                      ...prev,
                      feishuDomain: value === 'lark' ? 'lark' : 'feishu',
                    }))
                  }
                  options={[
                    { value: 'feishu', label: t('Feishu (China)') },
                    { value: 'lark', label: t('Lark (International)') },
                  ]}
                />
              </div>
            )}
          </div>

          <div className="om-channel-disclosure-card">
            <Button
              variant="plain"
              type="button"
              className="om-channel-disclosure-toggle"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((prev) => !prev)}
            >
              <RemixIcon name={advancedOpen ? 'arrow-down-s-line' : 'arrow-right-s-line'} size={15} />
              <span>{t('Advanced settings')}</span>
              <span className="om-channel-field-badge" data-kind="optional">
                {t('Optional')}
              </span>
            </Button>

            {advancedOpen && (
              <div className="om-channel-policy-box">
                <div className="om-channel-policy-row">
                  <div>
                    <strong>{t(form.platform === 'feishu' ? 'Who can use Odi' : 'Direct messages')}</strong>
                  </div>
                  <div className="om-channel-policy-select">
                    <Select
                      label={t(form.platform === 'feishu' ? 'Who can use Odi' : 'Direct messages')}
                      value={form.accessPolicy}
                      onCommit={(value) => setForm((prev) => ({ ...prev, accessPolicy: value as ChannelAccessPolicy }))}
                      options={[
                        { value: 'pairing', label: t(form.platform === 'feishu' ? 'Approval required' : 'Pairing code') },
                        { value: 'allowlist', label: t(form.platform === 'feishu' ? 'Selected members only' : 'Allowlist only') },
                        { value: 'open', label: t('Anyone') },
                      ]}
                    />
                  </div>
                </div>

                <div className="om-channel-policy-row">
                  <div>
                    <strong>{t('Only reply when @mentioned in groups')}</strong>
                    {form.platform === 'discord' && !form.groupRequireMention && (
                      <p className="om-channel-policy-warn">
                        {t('Requires enabling Message Content Intent in Discord Developer Portal.')}
                      </p>
                    )}
                  </div>
                  <Toggle
                    label={t('Only reply when @mentioned in groups')}
                    checked={form.groupRequireMention}
                    onChange={(checked) => setForm((prev) => ({ ...prev, groupRequireMention: checked }))}
                  />
                </div>

                <div className="om-channel-policy-row">
                  <div>
                    <strong>{t('Allow publishing links from chat')}</strong>
                  </div>
                  <Toggle
                    label={t('Allow publishing links from chat')}
                    checked={form.allowWebDeploy}
                    onChange={(checked) => setForm((prev) => ({ ...prev, allowWebDeploy: checked }))}
                  />
                </div>
              </div>
            )}
          </div>

          {testResult && (
            testResult.ok ? (
              <div className="om-channel-feedback" role="status" data-tone="success">
                <RemixIcon name="check-line" size={15} />
                <div className="om-channel-feedback-body">
                  <strong>{t('Connection verified')}</strong>
                  {(() => {
                    const summary = formatChannelTestSuccessMessage(testResult, t);
                    return summary !== t('Connection verified') ? <p>{summary}</p> : null;
                  })()}
                  {(testResult.botIdentity?.botName || testResult.botIdentity?.botUsername) && (
                    <p>
                      {t('Bot: {name}', {
                        name: testResult.botIdentity.botName || testResult.botIdentity.botUsername || '',
                      })}
                    </p>
                  )}
                  {discordInviteUrl && (
                    <div className="om-channel-feedback-actions">
                      <a
                        href={discordInviteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="om-button om-channel-link-btn"
                      >
                        <RemixIcon name="external-link-line" size={13} />
                        <span>{t('Invite to server')}</span>
                      </a>
                      <Button
                        variant="ghost"
                        type="button"
                        className="om-button"
                        onClick={() => void onCopyText(discordInviteUrl, t('Invite link copied'))}
                      >
                        <RemixIcon name="file-copy-line" size={13} />
                        <span>{t('Copy invite link')}</span>
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <ChannelErrorAlert
                platform={form.platform}
                rawMessage={testResult.error || testResult.message || t('Connection test failed.')}
                code={testErrorMeta?.code}
                httpStatus={testErrorMeta?.httpStatus}
                onOpenGuide={handleOpenGuide}
              />
            )
          )}

          {formError && (
            <ChannelErrorAlert
              platform={form.platform}
              rawMessage={formError}
              code={formErrorMeta?.code}
              httpStatus={formErrorMeta?.httpStatus}
              workspaceName={formErrorMeta?.workspaceName}
              sameWorkspace={formErrorMeta?.sameWorkspace}
              onOpenGuide={handleOpenGuide}
            />
          )}

          {!isFeishuCreate && authRequired && (
            <div className="om-channel-feedback" role="status" data-tone="warning" data-auth-required="true">
              <RemixIcon name="lock-line" size={15} />
              <div className="om-channel-feedback-body">
                <p>{t('Sign in to configure messaging channels.')}</p>
              </div>
              {onSignIn && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-channels-primary-btn"
                  onClick={onSignIn}
                >
                  <RemixIcon name="login-box-line" size={14} />
                  <span>{t('Sign in with OpenDesign')}</span>
                </Button>
              )}
            </div>
          )}

          <div className="om-channel-form-actions">
            <Button
              variant="ghost"
              type="button"
              className="om-button"
              disabled={testingDraft || saving || authRequired}
              onClick={() => void onTestDraft()}
            >
              <RemixIcon name="plug-line" size={14} />
              <span>{testingDraft ? t('Testing…') : t('Test connection')}</span>
            </Button>
            <div className="om-channel-form-actions-right">
              <Button variant="ghost" type="button" className="om-button" onClick={onClose}>
                {t('Cancel')}
              </Button>
              <Button
                variant="ghost"
                type="submit"
                className="om-button"
                data-primary=""
                disabled={saving || authRequired}
              >
                {saving ? t('Saving…') : form.editingId ? t('Save changes') : t('Save & connect')}
              </Button>
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
