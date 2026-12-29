import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { SuperAdminProvider } from './context/SuperAdminContext';
import { GlobalSettingsProvider } from './context/GlobalSettingsContext';
import { PWAProvider } from './context/PWAContext';
import ErrorBoundary from './components/ErrorBoundary';
import App from './App';
import './index.css';
import './styles/responsive.css';

// Recover once when a fresh deployment replaces old hashed lazy-route chunks.
const CHUNK_RELOAD_KEY = 'ztypers_chunk_reload_at';
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY)) || 0;
    if (Date.now() - last > 10_000) {
      sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
      event.preventDefault();
      window.location.reload();
    }
  } catch {
    event.preventDefault();
    window.location.reload();
  }
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <HelmetProvider>
      <BrowserRouter>
        <AuthProvider>
          <ThemeProvider>
            <SuperAdminProvider>
              <GlobalSettingsProvider>
                <PWAProvider>
                  <ErrorBoundary>
                    <App />
                  </ErrorBoundary>
                </PWAProvider>
              </GlobalSettingsProvider>
            </SuperAdminProvider>
          </ThemeProvider>
        </AuthProvider>
      </BrowserRouter>
    </HelmetProvider>
  </StrictMode>
);
