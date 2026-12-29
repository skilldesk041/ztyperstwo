import { useEffect, useRef, useState } from 'react';
import { httpsCallable } from 'firebase/functions';

// Keep the lease across refreshes in this tab. Other tabs must acquire their own lease.
export function useArenaCheckpoint(functions, enabled, identity, log) {
    const [error, setError] = useState('');
    const current = useRef(log);
    useEffect(() => { current.current = log; }, [log]);
    const { competitionId, studentId, deviceToken, roundStartedAt } = identity;
    useEffect(() => {
        if (!enabled) return;
        const key = 'arena-session:' + (competitionId || studentId + ':' + roundStartedAt);
        const sessionId = sessionStorage.getItem(key) || crypto.randomUUID();
        sessionStorage.setItem(key, sessionId);
        const save = httpsCallable(functions, 'recordArenaCheckpoint', { timeout: 10000 });
        let closed = false;
        let busy = false;
        async function send() {
            if (closed || busy || !navigator.onLine) return;
            busy = true;
            try {
                await save({
                    competitionId: competitionId ?? null,
                    studentId: studentId ?? null,
                    deviceToken: deviceToken ?? null,
                    roundStartedAt: roundStartedAt ?? null,
                    sessionId,
                    keystrokes: current.current.current ?? current.current,
                });
                if (!closed) setError('');
            } catch (failure) {
                if (!closed) setError(failure.message);
            } finally {
                busy = false;
            }
        }
        void send();
        const timer = setInterval(send, 10000);
        window.addEventListener('online', send);
        return () => {
            closed = true;
            clearInterval(timer);
            window.removeEventListener('online', send);
        };
    }, [functions, enabled, competitionId, studentId, deviceToken, roundStartedAt]);
    return error;
}
