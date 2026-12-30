import type { ReactNode } from 'react';
import type { GameCard } from '../../../shared/game-contract';
import { useI18n } from '../i18n/I18n';
import { GameCommunityFeed } from './game/GameCommunityFeed';
import { communityGames } from './game/gameCatalogRuntime';
import { localizedGameTitle } from './game/gameSuperAgent';
import { queueSuperAgentHandoff } from './superAgentHandoff';
import { getMotionSignedIn } from './trackingContext';
import { useAccountSummary } from './AccountSettings';
import { startDirectAccountSignIn } from './directSignIn';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import './homeLanding.css';


/**
 * The general Community page, reached from Explore or the sidebar. It is not tied to one studio; this release it
 * carries the game community feed, and other studios' posts join it later.
 */
export function HomeCommunity({ onOpenGame, onOpenAgent, footer }: { onOpenGame: (gameId: string) => void; onOpenAgent: () => void; footer?: ReactNode }) {
  const { locale } = useI18n();
  const chrome = useOptionalWorkspaceChrome();
  // Follow the account as it loads, so a signed-out visitor is asked to sign in instead of liking locally.
  const { account } = useAccountSummary();
  const signedIn = account ? account.state === 'signed-in' : getMotionSignedIn();
  return (
    <div className="om-home-community">
      <GameCommunityFeed
        signedIn={signedIn}
        onRequireSignIn={() => void startDirectAccountSignIn('community_signin', chrome?.openAccountSettings)}
        games={communityGames}
        getGameTitle={(game: GameCard) => localizedGameTitle(game, locale)}
        onPlayGame={game => onOpenGame(game.id)}
        footer={footer}
        onCreate={({ prompt }) => {
          // Prefill (never send) the brief in a new game chat; the reader usually adjusts it first.
          queueSuperAgentHandoff({ prompt, mode: 'game', newChat: true, autoSend: false });
          onOpenAgent();
        }}
      />
    </div>
  );
}
