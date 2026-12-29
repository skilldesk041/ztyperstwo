/**
 * Realtime Scalability Manager
 * Throttles high-frequency typing telemetry writes to Firestore
 * Manages network disconnection / reconnection buffering
 */

import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { studentDb as db } from './firebase';

export class RealtimeTelemetryBroadcaster {
    constructor(studentId, throttleIntervalMs = 5000, minWriteIntervalMs = 3500) {
        this.studentId = studentId;
        this.throttleIntervalMs = throttleIntervalMs;
        this.minWriteIntervalMs = minWriteIntervalMs;
        this.generation = 0;
        this.inFlight = false;
        this.failures = 0;
        this.permDeniedCount = 0;
        this.lastRoundStartedAt = null;
        this.lastWriteTime = 0;
        this.pendingPayload = null;
        this.timer = null;
        this.blocked = false;
        this.isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

        if (typeof window !== 'undefined') {
            this.handleOnline = () => {
                this.isOnline = true;
                this.flush();
            };
            this.handleOffline = () => {
                this.isOnline = false;
            };

            window.addEventListener('online', this.handleOnline);
            window.addEventListener('offline', this.handleOffline);
        }
    }

    setThrottleInterval(ms) {
        if (typeof ms === 'number' && ms > 0) {
            this.throttleIntervalMs = ms;
        }
    }

    /**
     * Queues telemetry and flushes adaptively to Firestore
     */
    queue(payload, forceImmediate = false) {
        const roundKey = payload?.roundStartedAt ?? null;
        if (roundKey && roundKey !== this.lastRoundStartedAt) {
            // New round: always clear any previous round error state.
            this.lastRoundStartedAt = roundKey;
            this.blocked = false;
            this.failures = 0;
            this.permDeniedCount = 0;
        }
        if (this.blocked) return;
        this.pendingPayload = {
            ...payload,
            updatedAt: serverTimestamp(),
        };

        if (this.inFlight || !this.isOnline || this.failures) return;
        const now = Date.now();
        const timeSinceLast = now - this.lastWriteTime;
        const requiredGap = forceImmediate ? this.minWriteIntervalMs : this.throttleIntervalMs;

        if (timeSinceLast >= requiredGap) {
            this.flush(forceImmediate);
        } else if (!this.timer) {
            this.timer = setTimeout(() => {
                this.timer = null;
                this.flush();
            }, requiredGap - timeSinceLast);
        }
    }

    /**
     * Flushes pending payload to Firestore while respecting server write cooldown
     */
    async flush(forceImmediate = false) {
        if (this.inFlight || !this.pendingPayload || !this.studentId || !this.isOnline || this.blocked) return;

        const now = Date.now();
        const minGap = this.lastWriteTime > 0 ? this.minWriteIntervalMs - (now - this.lastWriteTime) : 0;
        if (minGap > 0) {
            if (!forceImmediate && !this.timer) {
                this.timer = setTimeout(() => {
                    this.timer = null;
                    this.flush();
                }, minGap);
            } else if (forceImmediate && !this.timer) {
                // Never fire inside Firestore's minimum update cooldown or it returns permission-denied.
                this.timer = setTimeout(() => {
                    this.timer = null;
                    this.flush();
                }, minGap);
            }
            return;
        }

        const generation = this.generation;
        this.inFlight = true;
        const payloadToSend = this.pendingPayload;
        this.pendingPayload = null;

        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }

        try {
            await setDoc(doc(db, 'playground_participants', this.studentId), payloadToSend, { merge: true });
            if (generation === this.generation) {
                this.lastWriteTime = Date.now();
                this.failures = 0;
                this.permDeniedCount = 0;
            }
        } catch (err) {
            if (generation !== this.generation) return;
            const retryable = ['unavailable', 'deadline-exceeded', 'aborted', 'resource-exhausted'].includes(err.code);
            if (!retryable) {
                this.permDeniedCount++;
                this.lastWriteTime = Date.now();
                console.warn('Live telemetry write rejected:', err.code, err.message);
                if (this.permDeniedCount >= 3) {
                    this.blocked = true;
                    this.pendingPayload = null;
                    return;
                }
                this.failures++;
                this.pendingPayload ??= payloadToSend;
            } else {
                // Keep retrying transient network/Firestore errors with capped exponential backoff.
                this.failures++;
                this.pendingPayload ??= payloadToSend;
                console.warn('Live telemetry temporary error, retrying:', err.code);
            }
        } finally {
            this.inFlight = false;
            if (this.pendingPayload && this.isOnline && !this.blocked) {
                const backoff = this.failures
                    ? Math.min(30000, 2000 * (2 ** Math.min(this.failures - 1, 4))) + Math.random() * 500
                    : Math.max(0, this.lastWriteTime + this.throttleIntervalMs - Date.now());
                this.timer = setTimeout(() => {
                    this.timer = null;
                    this.flush();
                }, backoff);
            }
        }
    }

    cancelPending() {
        this.generation++;
        this.blocked = false;
        this.failures = 0;
        this.permDeniedCount = 0;
        this.pendingPayload = null;
        clearTimeout(this.timer);
        this.timer = null;
    }

    destroy() {
        this.cancelPending();
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        if (typeof window !== 'undefined') {
            window.removeEventListener('online', this.handleOnline);
            window.removeEventListener('offline', this.handleOffline);
        }
    }
}
