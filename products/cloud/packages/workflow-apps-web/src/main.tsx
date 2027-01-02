import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'open-design-ui/tokens.css';
import 'open-design-ui/styles.css';
import { App } from './App.tsx';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
