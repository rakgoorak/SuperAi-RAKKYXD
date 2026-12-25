import React from 'react';
import ReactDOM from 'react-dom/client';
import { loadLocaleText, tr } from './i18n.js';
import './index.css';

// The interface text of the chosen language comes first: some modules build their labels when
// they load, so the app is imported only once that text is here.
void loadLocaleText().catch(() => {})
  .then(() => Promise.all([import('./App.js'), import('./components/ErrorBoundary.js')]))
  .then(([{ App }, { ErrorBoundary }]) => {
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <React.StrictMode>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </React.StrictMode>
    );
  })
  .catch((error) => {
    // A file of the app did not load (an update replaced it meanwhile, or the server restarted): without
    // this the window stays empty. Plain page elements, since React may be what is missing.
    console.error('The app could not load:', error);
    const page = document.createElement('div'), text = document.createElement('p'), button = document.createElement('button');
    page.setAttribute('role', 'alert');
    page.style.cssText = 'min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center;background:#242422;color:#ecebec;font:14px system-ui,sans-serif';
    text.textContent = tr("โหลดหน้าจอโปรแกรมไม่สำเร็จ งานและแชตของคุณยังอยู่ครบ");
    button.textContent = tr("โหลดหน้าจอใหม่");
    button.style.cssText = 'padding:8px 16px;border:1px solid #555;border-radius:8px;background:#333;color:inherit;font:inherit;cursor:pointer';
    button.onclick = () => window.location.reload();
    page.append(text, button);
    document.getElementById('root')!.replaceChildren(page);
    button.focus();
  });

import "./mission-control.css";

import "./composer.css";

import "./minimal-workspace.css";
import "./toast.css";

import "./comparison-arena.css";
import "./conversation-hub.css";
import "./minimal-interface.css";
import "./mac-permissions.css";
import "./composer-balanced.css";
