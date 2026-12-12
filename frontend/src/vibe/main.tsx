import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './vibe.css';
import { VibeApp } from './VibeApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <VibeApp />
  </StrictMode>
);
