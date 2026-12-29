import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FiDownload, FiRefreshCw, FiX, FiShare, FiMoreVertical, FiCheck, FiCopy, FiExternalLink } from 'react-icons/fi';
import { usePWA } from '../hooks/usePWA';

// Never interrupt active typing, competitions, payments, or download page
const SUPPRESSED_PATHS = ['/practice', '/playground', '/compete', '/payment', '/download', '/admin'];

export default function PWABanner() {
  const location = useLocation();
  const [showSteps, setShowSteps] = useState(false);
  const [copied, setCopied] = useState(false);
  const {
    env,
    canInstallNatively,
    isInstalled,
    bannerDismissed,
    updateAvailable,
    promptInstall,
    applyUpdate,
    dismissUpdate,
    dismissBanner,
  } = usePWA();

  const isSuppressed = SUPPRESSED_PATHS.some(p => location.pathname.startsWith(p));
  if (isSuppressed) return null;

  if (updateAvailable) {
    return (
      <div
        role="status"
        style={{
          position: 'fixed',
          bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))',
          right: 'calc(16px + env(safe-area-inset-right, 0px))',
          left: 'calc(16px + env(safe-area-inset-left, 0px))',
          maxWidth: 420,
          marginLeft: 'auto',
          zIndex: 900,
          background: 'var(--bg-secondary)',
          border: '1px solid var(--bg-glass-border)',
          borderRadius: 14,
          padding: '12px 14px',
          boxShadow: 'var(--shadow-lg)',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <FiRefreshCw size={18} style={{ color: 'var(--accent-primary)', flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--text-primary)' }}>Update Available</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>A new version of Z Typers is ready.</div>
        </div>
        <button type="button" className="btn btn-sm btn-primary" onClick={applyUpdate}>Update</button>
        <button type="button" className="btn-icon" style={{ width: 28, height: 28 }} onClick={dismissUpdate} aria-label="Dismiss update">
          <FiX size={14} />
        </button>
      </div>
    );
  }

  const isMobile = Boolean(env?.isAndroid || env?.isIOS);
  const shouldShowInstall = !isInstalled && !bannerDismissed && (canInstallNatively || isMobile);
  if (!shouldShowInstall) return null;

  const handleInstallClick = async () => {
    if (canInstallNatively) {
      await promptInstall();
      return;
    }
    setShowSteps(prev => !prev);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Install Z Typers app"
      style={{
        position: 'fixed',
        bottom: 'calc(14px + env(safe-area-inset-bottom, 0px))',
        right: 'calc(14px + env(safe-area-inset-right, 0px))',
        left: 'calc(14px + env(safe-area-inset-left, 0px))',
        maxWidth: 420,
        marginLeft: 'auto',
        marginRight: isMobile ? 'auto' : 0,
        zIndex: 950,
        background: 'var(--bg-secondary)',
        border: '1px solid var(--bg-glass-border)',
        borderRadius: 18,
        padding: '16px',
        boxShadow: '0 18px 44px rgba(15, 23, 42, 0.22)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <img
          src="/icons/icon-192.png"
          alt="Z Typers"
          style={{ width: 46, height: 46, borderRadius: 12, flexShrink: 0, boxShadow: '0 4px 12px rgba(37, 99, 235, 0.2)' }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 15.5, color: 'var(--text-primary)', lineHeight: 1.2 }}>
            Install Z Typers App
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 3, lineHeight: 1.45 }}>
            Add the app to your phone and log in anytime with your Student ID &amp; phone number password.
          </div>
        </div>
        <button
          type="button"
          className="btn-icon"
          style={{ width: 30, height: 30, flexShrink: 0 }}
          onClick={dismissBanner}
          aria-label="Dismiss install popup"
        >
          <FiX size={15} />
        </button>
      </div>

      {showSteps && !canInstallNatively && (
        <div
          style={{
            marginTop: 12,
            padding: '10px 12px',
            borderRadius: 12,
            background: 'var(--bg-input)',
            border: '1px solid var(--bg-glass-border)',
            fontSize: 12.5,
            color: 'var(--text-secondary)',
            lineHeight: 1.55,
          }}
        >
          {env?.isInAppBrowser ? (
            <>
              <strong style={{ color: 'var(--text-primary)', display: 'block', marginBottom: 4 }}>
                Opened in {env.inAppName || 'an in-app browser'}
              </strong>
              Open this site in Chrome or Safari to install the Z Typers app on your home screen.
              <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm btn-secondary" onClick={handleCopyUrl}>
                  {copied ? <><FiCheck size={13} /> Copied</> : <><FiCopy size={13} /> Copy Link</>}
                </button>
                <Link to="/download" className="btn btn-sm btn-secondary" onClick={dismissBanner}>
                  <FiExternalLink size={13} /> Install Guide
                </Link>
              </div>
            </>
          ) : env?.isIOS ? (
            <>
              <strong style={{ color: 'var(--text-primary)', display: 'block', marginBottom: 4 }}>
                Install on iPhone / iPad
              </strong>
              1. Tap the <FiShare size={13} style={{ verticalAlign: '-2px' }} /> <strong>Share</strong> button in Safari.
              <br />
              2. Scroll down and tap <strong>Add to Home Screen</strong> → <strong>Add</strong>.
            </>
          ) : (
            <>
              <strong style={{ color: 'var(--text-primary)', display: 'block', marginBottom: 4 }}>
                Install on Android
              </strong>
              1. Tap the <FiMoreVertical size={13} style={{ verticalAlign: '-2px' }} /> browser menu (top-right).
              <br />
              2. Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.
            </>
          )}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleInstallClick}
          style={{ flex: 1, justifyContent: 'center', height: 40, fontWeight: 700 }}
        >
          <FiDownload size={15} /> {canInstallNatively ? 'Install App' : (showSteps ? 'Hide Steps' : 'Install App')}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={dismissBanner}
          style={{ height: 40, padding: '0 14px' }}
        >
          Later
        </button>
      </div>
    </div>
  );
}
