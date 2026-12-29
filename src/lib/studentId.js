/**
 * Shared helpers for event registration validation and unique Student ID generation.
 */

export function normalizePhoneDigits(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) {
        return digits.slice(2);
    }
    if (digits.length === 11 && digits.startsWith('0')) {
        return digits.slice(1);
    }
    return digits;
}

export function isValidMobileNumber(raw) {
    const digits = normalizePhoneDigits(raw);
    return /^[6-9]\d{9}$/.test(digits);
}

export function normalizeTargetWpm(raw) {
    if (raw === '' || raw === null || raw === undefined) return null;
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return null;
    return Math.round(num);
}

export function isValidTargetWpm(raw) {
    if (raw === '' || raw === null || raw === undefined) return true;
    const num = Number(raw);
    return Number.isFinite(num) && num >= 10 && num <= 250;
}

export function generateCandidateStudentId(year = new Date().getFullYear()) {
    const yy = String(year).slice(-2);
    let randNum;
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
        const buf = new Uint32Array(1);
        globalThis.crypto.getRandomValues(buf);
        randNum = 10000 + (buf[0] % 90000);
    } else {
        randNum = 10000 + Math.floor(Math.random() * 90000);
    }
    return `STU${yy}${randNum}`;
}

export function sanitizeStudentId(raw) {
    return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}
