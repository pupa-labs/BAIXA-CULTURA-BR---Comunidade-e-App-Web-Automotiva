import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { setPWAOfflineReady, setPWAUpdateAvailable } from './lib/pwaState.ts';

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    setPWAUpdateAvailable(updateSW);
  },
  onOfflineReady() {
    setPWAOfflineReady();
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
