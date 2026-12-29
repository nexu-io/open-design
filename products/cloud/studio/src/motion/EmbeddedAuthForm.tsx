import { GITHUB_EMAIL_UNVERIFIED_MESSAGE } from '../../../shared/auth-popup';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { AuthProviderIcon } from '../../../packages/design-system/react/AuthProviderIcon';
import { authCaptureAttributes } from '../../../packages/observability/auth-privacy';
import { EmbeddedTurnstile } from './EmbeddedTurnstile';
import { useI18n } from '../i18n/I18n';
import { RiEyeLine, RiEyeOffLine, RiLoginBoxLine } from 'open-design-ui/icons';

export type AuthProvider = 'email' | 'google' | 'github' | 'apple';
export type AuthProviders = { providers: AuthProvider[]; forgotPasswordUrl?: string; turnstile: { enabled: boolean; siteKey?: string } };
type AuthFlow = { kind: 'password' | 'register' | 'set_password' };
export type EmbeddedAuthTransport = {
  start(input: { email: string; locale: string; turnstileToken?: string; resend: boolean }): Promise<AuthFlow>;
  verify(input: { otp: string }): Promise<{ stage: 'profile'; needsName: boolean }>;
  complete(input: { password: string; name?: string }): Promise<unknown>;
  password(input: { email: string; password: string; turnstileToken?: string }): Promise<unknown>;
};
export type EmbeddedAuthFormProps = {
  locale: string;
  providers: AuthProviders;
  transport: EmbeddedAuthTransport;
  onAuthenticated: () => void | Promise<void>;
  onProvider: (provider: Exclude<AuthProvider, 'email'>) => void | Promise<void>;
  onHostedRecovery: () => void;
  onRestart: (email?: string) => void;
  termsUrl: string;
  privacyUrl: string;
  renderGoogle?: ReactNode;
  hideGoogleFallback?: boolean;
  theme: 'light' | 'dark';
  compact: boolean;
  expired?: boolean;
  providerFailed?: boolean | 'github_email_unverified';
  initialEmail?: string;
  onEmailFailure?: (retryPassword: boolean) => void;
  onPasswordAccepted?: () => void;
  onEmailStart?: (email: string) => void;
  hostedRecoveryNotice?: string;
};

const messages: Record<string, string> = {
  CHALLENGE_UNAVAILABLE: 'Verification is unavailable. Try again or use another sign-in method.',
  NETWORK_ERROR: 'Check your internet connection and try again.',
  RESULT_UNKNOWN: 'We couldn’t confirm the result. Start again.',
  INVALID_EMAIL_OR_PASSWORD: 'Incorrect password.',
  INVALID_OTP: 'Incorrect verification code. Check the code and try again.',
  OTP_RATE_LIMITED: 'Too many requests. Please wait and try again.',
  RATE_LIMITED: 'Too many attempts. Try again later.',
  TOO_MANY_ATTEMPTS: 'Too many attempts. Request a new code.',
  EMAIL_FLOW_EXPIRED: 'This code has expired. Send a new code.',
  EMAIL_FLOW_INVALID: 'Your sign-in attempt expired. Start again.',
  EMAIL_DOMAIN_BLOCKED: "This email can't be used. Please try a different email.",
  EMAIL_DELIVERY_UNAVAILABLE: 'Verification code delivery is temporarily unavailable. Try again later.',
  EMAIL_DELIVERY_REJECTED: 'Could not send the verification email. Try another address.',
  ACCOUNT_BANNED: 'This account is suspended.',
  ACCOUNT_FROZEN: 'This account is frozen.',
  ACCOUNT_CHANGED: 'Your account changed. Start again.',
  PASSWORD_ALREADY_SET: 'A password is already set. Start again.',
};

const providerNames = { google: 'Google', github: 'GitHub', apple: 'Apple' };
// Use the existing localized recovery messages for equivalent English prompts.
const recoveryLabels: Record<string, string> = {
  EMAIL_DOMAIN_BLOCKED: 'This email domain is not eligible for sign-in.',
  INVALID_EMAIL_OR_PASSWORD: 'Incorrect email or password.',
  INVALID_OTP: 'Incorrect verification code.',
  OTP_RATE_LIMITED: 'Please wait before requesting another code.',
  EMAIL_FLOW_EXPIRED: 'Your sign-in attempt expired. Start again.',
  EMAIL_DELIVERY_UNAVAILABLE: 'Could not send the verification email. Try again later.',
};

const consumed = new Set(['RESULT_UNKNOWN', 'EMAIL_FLOW_EXPIRED', 'EMAIL_FLOW_INVALID', 'AUTH_UNAVAILABLE', 'ACCOUNT_CHANGED',
  'PASSWORD_ALREADY_SET', 'ACCOUNT_BANNED', 'ACCOUNT_FROZEN', 'REGISTRATION_REQUIRED']);

export function EmbeddedAuthForm(props: EmbeddedAuthFormProps) {
  const { t } = useI18n();
  const english = props.locale === 'en';
  const { providers, turnstile } = props.providers;
  const [step, setStep] = useState<'email' | 'password' | 'verify' | 'profile'>('email');
  const [flow, setFlow] = useState<AuthFlow>();
  const [email, setEmail] = useState(props.initialEmail ?? '');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [otp, setOtp] = useState('');
  const [needsName, setNeedsName] = useState(false);
  const [visible, setVisible] = useState(false);
  const [errorCode, setErrorCode] = useState(props.expired ? 'EMAIL_FLOW_INVALID' : '');
  const errorId = useId();
  const error = errorCode && t((!english ? recoveryLabels[errorCode] : undefined) ?? messages[errorCode]
    ?? 'Sign-in failed. Please try again or choose another sign-in method.');
  const message = error || (props.providerFailed && t(props.providerFailed === 'github_email_unverified'
    ? GITHUB_EMAIL_UNVERIFIED_MESSAGE : 'Sign-in failed. Choose another sign-in method or try again.'));
  const alert = message && <p id={errorId} role="alert"><span>{message}</span></p>;
  const showForgotPassword = step === 'password' && errorCode === 'INVALID_EMAIL_OR_PASSWORD'
    && Boolean(props.providers.forgotPasswordUrl);
  const [restart, setRestart] = useState(Boolean(props.expired));
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [token, setToken] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [deadline, setDeadline] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const initial = step === 'email';
  const verifying = step === 'verify';
  const profile = step === 'profile';
  const emailEnabled = providers.includes('email');
  const social = providers.filter(provider => provider !== 'email');
  const direct = Boolean(props.onEmailStart);
  const paused = errorCode === 'CHALLENGE_UNAVAILABLE';
  const unconfirmed = errorCode === 'RESULT_UNKNOWN';
  const restartOnly = props.expired || unconfirmed;
  const pauseChallenge = useCallback(() => {
    setToken(null);
    setPassword('');
    setOtp('');
    setVisible(false);
    setErrorCode('CHALLENGE_UNAVAILABLE');
  }, []);
  const [retryUntil, setRetryUntil] = useState(0);
  const [retrySeconds, setRetrySeconds] = useState(0);
  const locked = busy || restart || paused || retrySeconds > 0;
  const missingToken = turnstile.enabled && !(turnstile.siteKey && token);
  const cooldown = (seconds: number) => {
    setDeadline(Date.now() + seconds * 1000);
    setRemaining(seconds);
  };
  useEffect(() => {
    if ((!deadline || !verifying) && !retryUntil) return;
    const timer = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemaining(seconds);
      const retry = Math.max(0, Math.ceil((retryUntil - Date.now()) / 1000));
      setRetrySeconds(retry);
      if (!retry && (!verifying || !seconds)) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deadline, retryUntil, verifying]);

  const submit = async (resend: boolean) => {
    const challenged = initial || resend || step === 'password';
    if (pending.current || busy || restart) return;
    if (paused) {
      setErrorCode('');
      setRevision(value => value + 1);
      return;
    }
    if (locked || !emailEnabled || (resend && (!verifying || remaining))
      || (challenged && missingToken)) return;
    pending.current = true;
    setBusy(true);
    if (direct) {
      setPassword('');
      setVisible(false);
      setOtp('');
    }
    setErrorCode('');
    const challenge = token && turnstile.enabled ? { turnstileToken: token } : {};
    if (challenged) {
      setToken(null);
      setRevision(value => value + 1);
    }
    try {
      if (initial || resend) {
        if (initial) props.onEmailStart?.(email.trim());
        const result = await props.transport.start({ email: email.trim(), locale: props.locale,
          resend, ...challenge });
        setFlow(result);
        if (result.kind === 'password') setStep('password');
        else {
          setStep('verify');
          cooldown(60);
        }
      } else if (verifying) {
        const result = await props.transport.verify({ otp });
        setNeedsName(result.needsName);
        setStep('profile');
        setToken(null);
      } else {
        if (profile) await props.transport.complete({ password, ...(needsName ? { name: name.trim() } : {}) });
        else {
          await props.transport.password({ email, password, ...challenge });
          props.onPasswordAccepted?.();
        }
        await props.onAuthenticated();
      }
    } catch (failure) {
      const { code = 'AUTH_UNAVAILABLE', status, retryAfterSeconds } = failure as { code?: string; status?: number; retryAfterSeconds?: number };
      props.onEmailFailure?.(step === 'password' && code === 'INVALID_EMAIL_OR_PASSWORD');
      setErrorCode(code);
      if (consumed.has(code) || (status && status >= 500 && !(direct && ['TURNSTILE_FAILED', 'CHALLENGE_UNAVAILABLE'].includes(code)))) setRestart(true);
      if (direct && (status === 429 || (initial && code === 'NETWORK_ERROR')) && retryAfterSeconds && !(resend && code === 'OTP_RATE_LIMITED')) {
        setRetrySeconds(retryAfterSeconds);
        setRetryUntil(Date.now() + retryAfterSeconds * 1000);
      } else if (retryAfterSeconds && verifying) cooldown(retryAfterSeconds);
    } finally {
      setPassword('');
      setVisible(false);
      setOtp('');
      setBusy(false);
      pending.current = false;
    }
  };
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit(false);
  };
  const retry = paused || (initial && errorCode === 'NETWORK_ERROR');
  const action = initial ? 'Continue' : verifying ? (english ? 'Verify email' : 'Verify') : !profile ? (english ? 'Log in' : 'Sign in')
    : flow?.kind === 'set_password' ? 'Set password' : english ? 'Create your account' : 'Create account';
  return <div className="om-auth-surface" {...authCaptureAttributes}>
    <header className="om-auth-heading">
      <h1>{t('Welcome to OpenDesign')}</h1>
      <p>{t('Turn your ideas into designs.')}</p>
    </header>
    <p className="om-auth-notice">{props.hostedRecoveryNotice ?? t("After signing in you'll return to the page you came from.")}</p>
    {!props.expired && (initial || paused) && social.length > 0 && <>
      <div className="om-auth-providers">
        {social.includes('google') && props.renderGoogle}
        {social.map(provider => provider === 'google' && props.hideGoogleFallback ? null :
          <Button size="sm" type="button" key={provider} variant="secondary" className="om-auth-control om-auth-provider"
            data-auth-provider={provider} aria-description={english ? 'This opens hosted sign-in.' : t('Opens provider page')} disabled={busy}
            onClick={() => void props.onProvider(provider)}>
            <AuthProviderIcon provider={provider} /><span>{t('Continue with')} {providerNames[provider]}</span>
          </Button>)}
      </div>
      {emailEnabled && <div className="om-auth-divider">{t('or')}</div>}
    </>}
    {!emailEnabled && alert}
    {emailEnabled && <form method={direct ? 'post' : undefined} onSubmit={onSubmit}>
      {initial ? <>
        {!props.expired && <div className="om-auth-offer">{english
          ? <>Sign up with your work email for <strong>2× free credits.</strong></>
          : t('Sign up with your work email for 2× free credits.')}</div>}
        <Input className="om-auth-control" type="email" name="email"
          aria-invalid={errorCode === 'EMAIL_DOMAIN_BLOCKED'} autoComplete="email" required maxLength={254}
          aria-label={t(english ? 'Email address' : 'Email')} placeholder={t(props.compact || !english ? 'Enter your email address' : 'Enter your email address (work email recommended)')}
          value={email} onChange={event => { setErrorCode(''); setEmail(event.target.value); }} disabled={locked} />
      </> : <div className="om-auth-account"><span>{email}</span>
        <Button size="sm" type="button" variant="ghost" disabled={busy || unconfirmed} onClick={() => props.onRestart()}>{t('Change')}</Button>
      </div>}
      {verifying && <>
        <p>{t('Enter the verification code sent to your email.')}</p>
        <Input className="om-auth-control" aria-label={t('Verification code')} inputMode="numeric"
          required autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} disabled={locked}
          value={otp} onChange={event => { setErrorCode(''); setOtp(event.target.value); }} />
        <Button size="sm" type="button" variant="ghost" disabled={locked || remaining > 0 || missingToken} onClick={() => void submit(true)}>
          {remaining ? t('Resend in {seconds}s', { seconds: String(remaining) }) : t('Resend code')}
        </Button>
      </>}
      {profile && needsName && <Input className="om-auth-control" aria-label={t(english ? 'Nickname' : 'Your name')} placeholder={t(english ? 'Nickname' : 'Your name')}
        autoComplete="nickname" required pattern=".*\S.*" maxLength={direct ? 100 : 128} value={name} disabled={locked} onChange={event => setName(event.target.value)} />}
      {(profile || step === 'password') && <>
        {!profile && !unconfirmed && !paused && <p>{t('Enter your password to continue.')}</p>}
        <div className="om-auth-password">
          <Input className="om-auth-control" aria-label={t('Password')} placeholder={t('Password')}
            type={visible ? 'text' : 'password'} autoComplete={profile ? 'new-password' : 'current-password'}
            required minLength={profile ? 8 : 1} maxLength={128} disabled={locked} aria-invalid={Boolean(error) && !unconfirmed && !paused && errorCode !== 'NETWORK_ERROR'} aria-describedby={error ? errorId : undefined}
            value={password} onChange={event => { setErrorCode(''); setPassword(event.target.value); }}
            suffix={<Button size="xs" type="button" variant="ghost" disabled={unconfirmed || paused} aria-label={t(visible ? 'Hide password' : 'Show password')}
              icon={visible ? <RiEyeOffLine size={16} /> : <RiEyeLine size={16} />} onClick={() => setVisible(!visible)} />} />
        </div>
      </>}
      {turnstile.enabled && turnstile.siteKey && !profile && !busy && !restart && !paused &&
        <EmbeddedTurnstile onUnavailable={direct ? pauseChallenge : undefined} siteKey={turnstile.siteKey} resetKey={revision} theme={props.theme}
          appearance={initial ? 'always' : 'interaction-only'} onTokenChange={setToken} />}
      {alert}
      {showForgotPassword && <div className="om-auth-recovery-actions">
        <a className="om-auth-recovery" href={props.providers.forgotPasswordUrl}
          target="_blank" rel="noopener noreferrer" aria-description={t('Opens provider page')}
          onClick={() => { setToken(null); setRevision(value => value + 1); }}>
          {t('Forgot password?')}
        </a>
      </div>}
      {restart && <Button size="sm" type="button" variant={restartOnly ? 'primary' : 'ghost'} onClick={() => props.onRestart(direct ? email : undefined)}>
        {t('Start again')}
      </Button>}
      {!restartOnly && <Button size="sm" className="om-auth-control" type="submit" variant="primary" loading={busy}
        disabled={paused ? busy : locked || ((!verifying && !profile) && missingToken)}>
        {!busy && <RiLoginBoxLine size={16} />}{t(retry ? 'Retry' : action)}
        {retrySeconds > 0 && ` (${retrySeconds})`}
      </Button>}
    </form>}
    {!restartOnly && <div className="om-auth-footer">
      <Button size="sm" className="om-auth-recovery" type="button" variant="ghost" disabled={busy} onClick={props.onHostedRecovery}>{t(paused ? 'Go to sign-in page' : 'Continue on OpenDesign')}</Button>
    </div>}
    <p className="om-auth-terms">{english ? 'By continuing, you agree to our' : t('By continuing, you agree to the')} <a href={props.termsUrl} target="_blank" rel="noreferrer">{t('Terms of Service')}</a> {t('and')} <a href={props.privacyUrl} target="_blank" rel="noreferrer">{t('Privacy Policy')}</a></p>
  </div>;
}
