import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { reloadOnceForChunkError } from './utils/lazyWithRetry';
import './styles/global.css';

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    reloadOnceForChunkError();
  });
}

const container = document.getElementById('root');
const root = createRoot(container);

root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
