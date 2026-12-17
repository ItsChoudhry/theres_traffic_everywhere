import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { AssetPreviewScene } from './scene/AssetPreviewScene';
import { soundEngine } from './scene/sound';
import './styles.css';

soundEngine.installAutoUnlock();

const params = new URLSearchParams(window.location.search);
const isAssetPreview = params.get('preview') === 'assets';
const isDebug = params.has('debug');

if (import.meta.env.PROD && !isAssetPreview && !isDebug && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore SW registration failure on unsupported/insecure contexts
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isAssetPreview ? <AssetPreviewScene /> : <App />}
  </React.StrictMode>,
);
