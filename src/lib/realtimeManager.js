/**
 * Realtime Scalability Manager
 * Throttles high-frequency typing telemetry writes to Firestore
 * Manages network disconnection / reconnection buffering
 */

import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { studentDb as db } from './firebase';

export class RealtimeTelemetryBroadcaster {
    constructor(studentId, throttleIntervalMs = 500) {
        this.studentId = studentId;
        this.throttleIntervalMs = throttleIntervalMs;
        this.generation = 0;
        this.inFlight = false;
        this.failures = 0;
        this.lastWriteTime = 0;
        this.pendingPayload = null;
        this.timer = null;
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
        if (this.blocked) return;
        this.pendingPayload = {
            ...payload,
            updatedAt: serverTimestamp(),
        };

        if (this.inFlight || !this.isOnline || this.failures) return;
        const now = Date.now();
        const timeSinceLast = now - this.lastWriteTime;

        if (forceImmediate || timeSinceLast >= this.throttleIntervalMs) {
            this.flush();
        } else if (!this.timer) {
            this.timer = setTimeout(() => {
                this.timer = null;
                this.flush();
            }, this.throttleIntervalMs - timeSinceLast);
        }
    }

    /**
     * Flushes pending payload to Firestore
     */
    async flush() {
        if (this.inFlight || !this.pendingPayload || !this.studentId || !this.isOnline) return;

        const generation = this.generation;
        this.inFlight = true;
        const payloadToSend = this.pendingPayload;
        this.pendingPayload = null;
        this.lastWriteTime = Date.now();

        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }

        try {
            await setDoc(doc(db, 'playground_participants', this.studentId), payloadToSend, { merge: true });
            if (generation === this.generation) this.failures = 0;
        } catch (err) {
            if (generation !== this.generation) return;
            if (!['unavailable', 'deadline-exceeded', 'aborted'].includes(err.code) || this.failures >= 3) {
                this.blocked = true;
                this.pendingPayload = null;
                console.warn('Live updates paused:', err.code);
                return;
            }
            this.failures++;
            this.pendingPayload ??= payloadToSend;
        } finally {
            this.inFlight = false;
            if (this.pendingPayload && this.isOnline) {
                const delay = this.failures
                    ? 2000 * 2 ** (this.failures - 1) + Math.random() * 1000
                    : Math.max(0, this.lastWriteTime + this.throttleIntervalMs - Date.now());
                this.timer = setTimeout(() => {
                    this.timer = null;
                    this.flush();
                }, delay);
            }
        }
    }

    cancelPending() {
        this.generation++;
        this.blocked = false;
        this.failures = 0;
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
