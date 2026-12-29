import { CommunityView } from '../components/home/CommunityView';

export function CommunityPage({ mode }: { mode: 'academy' | 'featured' | 'challenge' }) {
  return <CommunityView mode={mode} />;
}

export default CommunityPage;
