import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ShareLanguageProvider } from '@/lib/share-language-provider';
import SharedArtifactPage from '@/routes/shared-artifact';
import './index.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <ShareLanguageProvider>
        <SharedArtifactPage />
      </ShareLanguageProvider>
    </StrictMode>,
  );
}
