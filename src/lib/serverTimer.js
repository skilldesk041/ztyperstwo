/** @typedef {string|number|Date|{toMillis:()=>number}|{toDate:()=>Date}|null|undefined} ClockTime */
/** @param {ClockTime} timestamp @returns {number} */
export function toEpochMilliseconds(timestamp) {
    if (timestamp && typeof timestamp === 'object' && 'toMillis' in timestamp && typeof timestamp.toMillis === 'function') return timestamp.toMillis();
    if (timestamp && typeof timestamp === 'object' && 'toDate' in timestamp && typeof timestamp.toDate === 'function') return timestamp.toDate().getTime();
    if (timestamp instanceof Date) return timestamp.getTime();
    if (typeof timestamp === 'number') return timestamp;
    return typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
}

/** @param {ClockTime} startedAt @param {number} durationSeconds */
export function calculateCountdownRemaining(startedAt, durationSeconds, currentTime = Date.now()) {
    const startedAtMs = toEpochMilliseconds(startedAt);
    const totalSeconds = Number(durationSeconds);
    if (!Number.isFinite(startedAtMs) || !Number.isFinite(totalSeconds) || totalSeconds <= 0) return 0;
    return Math.max(0, totalSeconds - Math.floor(Math.max(0, currentTime - startedAtMs) / 1000));
}

/** @param {ClockTime} startedAt @param {number} duration */
export function calculateAuthoritativeTimer(startedAt, duration = 60, currentTime = Date.now()) {
    if (!startedAt) {
        return {
            timeLeft: Number(duration) || 60,
            elapsed: 0,
            isExpired: false,
            progressPercent: 0,
        };
    }

    const startedAtMs = toEpochMilliseconds(startedAt);
    if (!Number.isFinite(startedAtMs)) {
        return {
            timeLeft: Number(duration) || 60,
            elapsed: 0,
            isExpired: false,
            progressPercent: 0,
        };
    }

    const parsedDuration = Number(duration);
    const totalDurationSec = Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : 60;
    const elapsedMs = Math.max(0, currentTime - startedAtMs);
    const elapsedSec = Math.floor(elapsedMs / 1000);
    const remainingSec = Math.max(0, totalDurationSec - elapsedSec);
    const isExpired = remainingSec <= 0;
    const progressPercent = Math.min(100, Math.round((elapsedSec / totalDurationSec) * 100));

    return {
        timeLeft: remainingSec,
        elapsed: elapsedSec,
        isExpired,
        progressPercent,
    };
}

/**
 * Resolves the authoritative shared end time (in epoch ms) from endsAt or startedAt + duration.
 * Works with ISO strings, Firestore Timestamps, Date objects, and epoch numbers.
 */
/** @param {ClockTime} startedAt @param {number} duration @param {ClockTime} [endsAt] */
export function resolveDeadlineMs(startedAt, duration = 60, endsAt = null) {
    if (endsAt !== null && endsAt !== undefined && endsAt !== '') {
        const endsAtMs = toEpochMilliseconds(endsAt);
        if (Number.isFinite(endsAtMs)) return endsAtMs;
    }
    if (!startedAt) return NaN;
    const startedAtMs = toEpochMilliseconds(startedAt);
    if (!Number.isFinite(startedAtMs)) return NaN;
    const parsedDuration = Number(duration);
    const totalDurationSec = Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : 60;
    return startedAtMs + totalDurationSec * 1000;
}

/**
 * Single authoritative timer calculator anchored to the shared competition deadline.
 * Uses Math.ceil(remainingMs / 1000) so all clients hit 00:00 simultaneously at the exact deadline.
 */
/** @param {ClockTime} startedAt @param {number} duration @param {ClockTime} [endsAt] */
export function calculateDeadlineTimer(startedAt, duration = 60, endsAt = null, currentTime = Date.now()) {
    const parsedDuration = Number(duration);
    const totalDurationSec = Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : 60;
    const deadlineMs = resolveDeadlineMs(startedAt, totalDurationSec, endsAt);
    if (!Number.isFinite(deadlineMs) || !Number.isFinite(currentTime)) {
        return {
            timeLeft: totalDurationSec,
            elapsed: 0,
            isExpired: false,
            progressPercent: 0,
            deadlineMs: NaN,
        };
    }

    const remainingMs = Math.max(0, deadlineMs - currentTime);
    const timeLeft = remainingMs <= 0 ? 0 : Math.ceil(remainingMs / 1000);
    const elapsedSec = Math.max(0, Math.min(totalDurationSec, totalDurationSec - timeLeft));
    const isExpired = remainingMs <= 0;
    const progressPercent = Math.min(100, Math.max(0, Math.round(((totalDurationSec * 1000 - remainingMs) / (totalDurationSec * 1000)) * 100)));

    return {
        timeLeft,
        elapsed: elapsedSec,
        isExpired,
        progressPercent,
        deadlineMs,
    };
}

export const CONNECTION_STALE_MS = 45_000;
export const TYPING_ACTIVITY_MS = 10_000;

/**
 * Determines whether a participant's telemetry is stale (>15 seconds by default since last heartbeat)
 */
/** @param {ClockTime} updatedAt */
export function isParticipantStale(updatedAt, thresholdMs = 15000, currentTime = Date.now()) {
    if (!updatedAt) return true;
    const updatedMs = toEpochMilliseconds(updatedAt);
    if (!Number.isFinite(updatedMs)) return true;
    return (currentTime - updatedMs) > thresholdMs;
}

/**
 * Separates participant connection status from typing activity status.
 * Fresh telemetry counts as evidence of an active connection; pausing typing does not mark a participant offline.
 */
/** @param {{updatedAt?:ClockTime,lastUpdate?:ClockTime,completedAt?:ClockTime,finished?:boolean,wpmHistory?:Array<{totalTyped?:number}>,totalTyped?:number,correctChars?:number}|null} participant */
export function classifyParticipantPresence(participant, currentTime = Date.now(), isRoundEnded = false) {
    if (!participant) {
        return { connection: 'Unknown', activity: 'Waiting' };
    }
    const updatedAt = participant.updatedAt || participant.lastUpdate || participant.completedAt;
    const updatedMs = toEpochMilliseconds(updatedAt);
    const hasFreshTimestamp = Number.isFinite(updatedMs) && Number.isFinite(currentTime);
    const ageMs = hasFreshTimestamp ? Math.max(0, currentTime - updatedMs) : Infinity;

    const connection = !hasFreshTimestamp
        ? 'Unknown'
        : ageMs <= CONNECTION_STALE_MS
            ? 'Connected'
            : 'Offline';

    if (participant.finished) {
        return { connection, activity: 'Finished' };
    }

    if (isRoundEnded) {
        return { connection, activity: 'Time Up' };
    }

    if (connection === 'Offline') {
        return { connection, activity: 'Disconnected' };
    }
    if (connection === 'Unknown') {
        return { connection, activity: 'Waiting' };
    }

    const recentSamples = Array.isArray(participant.wpmHistory) ? participant.wpmHistory.slice(-2) : [];
    const progressedRecently = recentSamples.length === 2 &&
        (Number(recentSamples[1]?.totalTyped) || 0) > (Number(recentSamples[0]?.totalTyped) || 0);
    const isTyping = progressedRecently || (ageMs <= TYPING_ACTIVITY_MS && (Number(participant.totalTyped) || Number(participant.correctChars) || 0) > 0);

    return {
        connection,
        activity: isTyping ? 'Typing' : 'Idle',
    };
}
