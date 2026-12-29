import { useCallback, useEffect, useRef, useState } from 'react';

/** @param {AbortSignal} signal
 * @returns {Promise<{ data: {serverTimeMs: number} }>}
 */
async function readClock(signal) {
    if (import.meta.env.MODE === 'emulator' || (import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true')) {
        const { httpsCallable } = await import('firebase/functions');
        const { functions } = await import('../lib/firebase');
        const response = await httpsCallable(functions, 'getCompetitionClock', { timeout: 8000 })();
        const serverTimeMs = Number(response.data && typeof response.data === 'object' && 'serverTimeMs' in response.data ? response.data.serverTimeMs : NaN);
        if (!Number.isSafeInteger(serverTimeMs) || serverTimeMs <= 0) throw new Error('Invalid server time');
        return { data: { serverTimeMs } };
    }
    const response = await fetch('/api/competition-clock', { cache: 'no-store', signal });
    if (!response.ok) throw new Error('Clock HTTP ' + response.status);
    const data = await response.json();
    if (!Number.isSafeInteger(data.serverTimeMs) || data.serverTimeMs <= 0) throw new Error('Invalid server time');
    return { data };
}

/** @param {string|null|undefined} competitionId @param {string|undefined} status */
export function useCompetitionClock(competitionId, status) {
    /** @type {import('react').MutableRefObject<{ serverTimeMs:number,monotonicMs:number,wallMs:number,offsetMs:number }|null>} */
    const sample = useRef(null);
    const [ready, setReady] = useState(false);
    /** @typedef {{ offsetMs:number|null, latencyMs:number|null, lastSyncAt:string|null, driftMs:number|null, syncError:string|null }} Diagnostics */
    const [diagnostics, setDiagnostics] = useState(/** @type {Diagnostics} */ ({
        offsetMs: null,
        latencyMs: null,
        lastSyncAt: null,
        driftMs: null,
        syncError: null,
    }));

    const now = useCallback(() => {
        const anchor = sample.current;
        if (!anchor) return Date.now();
        const monotonicElapsed = performance.now() - anchor.monotonicMs;
        return anchor.serverTimeMs + monotonicElapsed;
    }, []);

    const syncRef = useRef(async () => {});

    useEffect(() => {
        if (!competitionId) return;

        let disposed = false;
        let pending = false;
        const controller = new AbortController();

        /** @type {{retryTimer: ReturnType<typeof setTimeout>|null, retryCount: number}} */
        const syncRefLocal = { retryTimer: null, retryCount: 0 };

        const sync = async () => {
            // Focus, pageshow and visibilitychange often fire together.
            if (sample.current && performance.now() - sample.current.monotonicMs < 3000) return;
            if (disposed || pending || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
            if (syncRefLocal.retryTimer) {
                clearTimeout(syncRefLocal.retryTimer);
                syncRefLocal.retryTimer = null;
            }
            pending = true;
            const before = performance.now();
            try {
                const { data } = await readClock(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]));
                const after = performance.now();
                const wallAfter = Date.now();
                if (disposed || !Number.isFinite(data?.serverTimeMs)) return;

                syncRefLocal.retryCount = 0;
                const rttMs = Math.max(0, after - before);
                const estimatedServerNow = data.serverTimeMs + rttMs / 2;
                const previousEstimate = sample.current
                    ? sample.current.serverTimeMs + (after - sample.current.monotonicMs)
                    : null;
                const driftMs = previousEstimate !== null ? Math.round(estimatedServerNow - previousEstimate) : 0;
                const offsetMs = Math.round(estimatedServerNow - wallAfter);

                sample.current = {
                    serverTimeMs: estimatedServerNow,
                    monotonicMs: after,
                    wallMs: wallAfter,
                    offsetMs,
                };
                setReady(true);
                setDiagnostics({
                    offsetMs,
                    latencyMs: Math.round(rttMs),
                    lastSyncAt: new Date(estimatedServerNow).toISOString(),
                    driftMs,
                    syncError: null,
                });
            } catch (error) {
                if (!disposed) {
                    const message = error instanceof Error ? error.message : String(error);
                    console.warn('Competition clock sync failed:', message);
                    setDiagnostics(prev => ({ ...prev, syncError: message }));
                    // Controlled retry with exponential backoff (2s, 4s, 8s, 16s, max 30s; cap at 5 retries)
                    if (syncRefLocal.retryCount < 5 && (typeof navigator === 'undefined' || navigator.onLine)) {
                        const delayMs = Math.min(30_000, 2000 * (2 ** syncRefLocal.retryCount));
                        syncRefLocal.retryCount += 1;
                        syncRefLocal.retryTimer = setTimeout(() => {
                            syncRefLocal.retryTimer = null;
                            void sync();
                        }, delayMs);
                    }
                }
            } finally {
                pending = false;
            }
        };

        syncRef.current = () => {
            syncRefLocal.retryCount = 0;
            return sync();
        };
        const onVisible = () => {
            if (!document.hidden) void sync();
        };
        const syncIntervalMs = (status === 'active' || status === 'countdown') ? 15_000 : 60_000;
        void sync();
        const interval = setInterval(onVisible, syncIntervalMs);
        window.addEventListener('focus', onVisible);
        window.addEventListener('online', sync);
        window.addEventListener('pageshow', sync);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            disposed = true;
            controller.abort();
            if (syncRefLocal.retryTimer) {
                clearTimeout(syncRefLocal.retryTimer);
                syncRefLocal.retryTimer = null;
            }
            clearInterval(interval);
            window.removeEventListener('focus', onVisible);
            window.removeEventListener('online', sync);
            window.removeEventListener('pageshow', sync);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [competitionId, status]);

    const resync = useCallback(() => syncRef.current(), []);

    return { now, ready, resync, diagnostics };
}
