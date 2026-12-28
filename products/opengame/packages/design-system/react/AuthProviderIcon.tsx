import { GithubLogoIcon } from '@phosphor-icons/react/dist/csr/GithubLogo';
import { AppleLogoIcon } from '@phosphor-icons/react/dist/csr/AppleLogo';
import google from '../providers/models/google-color.svg';

export function AuthProviderIcon({ provider }: { provider: 'google' | 'github' | 'apple' }) {
  if (provider === 'google') return <img src={google} width={18} height={18} alt="" />;
  const Mark = provider === 'github' ? GithubLogoIcon : AppleLogoIcon;
  return <Mark aria-hidden="true" weight="fill" size={18} />;
}
