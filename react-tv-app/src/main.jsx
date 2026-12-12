import React from 'react';
import ReactDOM from 'react-dom/client';
import { MotionConfig } from 'framer-motion';
import App from './App';
import './styles/fonts.css';
import './styles/tv.css';

// O pacote Tizen atua como uma casca leve. Quando instalado na TV, ele abre a
// interface viva servida pelo PC e passa a receber atualizações sem reinstalar o WGT.
let shouldLaunchEmbedded = true;
if (typeof window !== 'undefined' && window.tizen && window.location.protocol !== 'http:' && window.location.protocol !== 'https:') {
  let liveHost = '';
  try {
    liveHost = localStorage.getItem('mf_server_ip') || '';
  } catch (_) {}
  liveHost = liveHost || (import.meta.env.VITE_SERVER_HOST || '');
  if (liveHost) {
    shouldLaunchEmbedded = false;
    window.location.replace(`http://${liveHost}:8085/`);
  }
}

const rootElement = document.getElementById('root');
if (rootElement && shouldLaunchEmbedded) {
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <MotionConfig reducedMotion="user">
        <App />
      </MotionConfig>
    </React.StrictMode>
  );
}
