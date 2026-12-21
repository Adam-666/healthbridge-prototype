import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import '@fontsource/nunito/400.css';
import '@fontsource/nunito/700.css';
import '@fontsource/nunito/800.css';
import { applyLang } from './i18n.js';
import App from './App.jsx';

applyLang();
createRoot(document.getElementById('root')).render(<App />);

// installable on a phone's home screen (the worker caches nothing)
if ('serviceWorker' in navigator && window.isSecureContext) window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
// the browser offers “install” only once: keep its prompt for our own button
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__hbInstall = e; window.dispatchEvent(new Event('hb-installable')); });
