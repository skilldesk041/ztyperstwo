import { getApps, initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { deleteDoc, doc, getDoc, getFirestore, runTransaction } from 'firebase/firestore/lite';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const config = {
    projectId: process.env.VITE_FIREBASE_PROJECT_ID?.trim() || 'ztypers-testing',
    apiKey: process.env.VITE_FIREBASE_API_KEY?.trim() || 'AIzaSyC5WVfLTx8LgF0HS2bTjqN85XREVMstNjU',
};
const app = getApps().find((a) => a.name === 'qr-login') || initializeApp(config, 'qr-login');
const db = getFirestore(app);
const authServiceUid = 'etnkIikRk6Qj6oU0zto3bCDRU7n1';
const HOUR_MS = 3600000;
const QR_TTL_MS = 120000; // 2 minutes
const QR_DOC_PREFIX = '__qr_';

let signingIn;
const attempts = new Map();

function limited(key, max) {
    const now = Date.now();
    if (attempts.size > 5000) {
        for (const [id, entry] of attempts) if (entry.until <= now) attempts.delete(id);
        if (attempts.size > 5000) return true;
    }
    if (!attempts.has(key) || attempts.get(key).until <= now) {
        attempts.set(key, { until: now + 60000, count: 0 });
    }
    return ++attempts.get(key).count > max;
}

function sha256Hex(value) {
    return createHash('sha256').update(String(value)).digest('hex');
}

function safeHexEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    try {
        return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
    } catch {
        return false;
    }
}

async function verifyIdentity(token) {
    if (typeof token !== 'string' || !token || token.length > 4096) return null;
    const identity = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + config.apiKey, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
        signal: AbortSignal.timeout(8000),
    });
    if (identity.status >= 500 || identity.status === 429) throw new Error('Identity service unavailable');
    if (!identity.ok) return null;
    const user = (await identity.json()).users?.[0];
    if (!user || user.disabled || user.email || user.phoneNumber || user.providerUserInfo?.length) return null;
    return user.localId;
}

async function ensureService() {
    const auth = getAuth(app);
    if (!auth.currentUser) {
        const raw = process.env.STUDENT_LOGIN_SERVICE;
        if (!raw) throw new Error('missing-STUDENT_LOGIN_SERVICE');
        let creds;
        try {
            const cleaned = raw.trim().replace(/^'|'$/g, '');
            creds = JSON.parse(cleaned);
            if (typeof creds === 'string') creds = JSON.parse(creds);
        } catch {
            const wrapped = raw.trim();
            if (!wrapped.startsWith('"{"') || !wrapped.endsWith('}"')) {
                throw new Error('invalid-json-STUDENT_LOGIN_SERVICE');
            }
            creds = JSON.parse(wrapped.slice(1, -1));
        }
        if (!creds?.email || !creds?.password) {
            throw new Error('missing-email-or-password-in-STUDENT_LOGIN_SERVICE');
        }
        signingIn ??= signInWithEmailAndPassword(auth, creds.email, creds.password).finally(() => { signingIn = null; });
        await signingIn;
    }
    if (auth.currentUser?.uid !== authServiceUid) {
        throw new Error(`uid-mismatch:${auth.currentUser?.uid || 'none'}`);
    }
}

function getChallengeRef(challengeId) {
    return doc(db, 'student_sessions', QR_DOC_PREFIX + challengeId);
}

function isValidHex(val, len) {
    return typeof val === 'string' && val.length === len && /^[0-9a-f]+$/i.test(val);
}

function getExpiryMs(val) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (val?.toMillis) return val.toMillis();
    if (val?.seconds) return val.seconds * 1000;
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
}

export default async function qrLogin(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'POST') return res.status(405).end();
    if (!req.headers['content-type']?.startsWith('application/json') ||
        Number(req.headers['content-length']) > 8192) return res.status(400).end();

    const body = req.body || {};
    const { action, token } = body;
    const ip = req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
    if (limited('qr-ip:' + ip, 300)) {
        return res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
    }

    try {
        const [uid] = await Promise.all([verifyIdentity(token), ensureService()]);
        if (!uid || uid === authServiceUid) {
            return res.status(401).json({ error: 'Authentication session invalid.' });
        }

        // 1. Desktop creates a short-lived QR challenge bound to its anonymous Firebase UID.
        if (action === 'create') {
            if (limited('qr-create:' + uid, 20)) {
                return res.status(429).json({ error: 'Too many QR codes generated. Please wait.' });
            }
            const challengeId = randomBytes(16).toString('hex');
            const qrSecret = randomBytes(24).toString('hex');
            const pollSecret = randomBytes(24).toString('hex');
            const now = Date.now();
            const expiresAtMs = now + QR_TTL_MS;

            await runTransaction(db, async (tx) => {
                tx.set(getChallengeRef(challengeId), {
                    type: 'qr_challenge',
                    pcUid: uid,
                    qrSecretHash: sha256Hex(qrSecret),
                    pollSecretHash: sha256Hex(pollSecret),
                    status: 'pending',
                    createdAt: now,
                    expiresAtMs,
                    expiresAt: new Date(expiresAtMs),
                });
            });

            return res.status(200).json({ challengeId, qrSecret, pollSecret, expiresAt: expiresAtMs });
        }

        // 2. Phone approves a scanned QR challenge using its active authenticated student session.
        if (action === 'approve') {
            const { challengeId, qrSecret, studentId, deviceToken } = body;
            if (!isValidHex(challengeId, 32) || !isValidHex(qrSecret, 48) ||
                typeof studentId !== 'string' || !studentId || studentId.length > 100 || studentId.includes('/') ||
                typeof deviceToken !== 'string' || !deviceToken || deviceToken.length > 128) {
                return res.status(400).json({ error: 'Invalid QR approval payload.' });
            }

            const now = Date.now();
            const studentRef = doc(db, 'students', studentId);
            const sessionRef = doc(db, 'student_sessions', studentId);
            const challengeRef = getChallengeRef(challengeId);

            const outcome = await runTransaction(db, async (tx) => {
                const [chSnap, sesSnap, stuSnap] = await Promise.all([
                    tx.get(challengeRef),
                    tx.get(sessionRef),
                    tx.get(studentRef),
                ]);

                if (!chSnap.exists()) return { code: 404, error: 'QR code expired or already used.' };
                const ch = chSnap.data();
                if (ch.type !== 'qr_challenge') return { code: 400, error: 'Invalid QR code.' };
                if (getExpiryMs(ch.expiresAtMs || ch.expiresAt) <= now) {
                    tx.delete(challengeRef);
                    return { code: 410, error: 'QR code has expired. Refresh it on your PC.' };
                }
                if (ch.status !== 'pending') {
                    return { code: 409, error: 'QR code already used.' };
                }
                if (!safeHexEqual(sha256Hex(qrSecret), ch.qrSecretHash)) {
                    return { code: 403, error: 'Invalid QR verification code.' };
                }

                if (!sesSnap.exists()) return { code: 401, error: 'Please log in on your phone first.' };
                const ses = sesSnap.data();
                if (ses.uid !== uid || ses.deviceToken !== deviceToken || getExpiryMs(ses.expiresAt) <= now) {
                    return { code: 401, error: 'Your phone session has expired. Please log in again.' };
                }

                if (!stuSnap.exists()) return { code: 404, error: 'Student account not found.' };
                const row = stuSnap.data();
                if (['disabled', 'suspended'].includes(String(row.status).toLowerCase()) &&
                    !(Date.parse(row.disableUntil) <= now)) {
                    return { code: 403, error: 'Account disabled. Contact your admin.' };
                }

                tx.update(challengeRef, {
                    status: 'approved',
                    approvedStudentId: studentId,
                    approvedAt: now,
                });

                return {
                    code: 200,
                    studentName: row.name || ses.studentName || 'Student',
                    studentCode: row.studentId || studentId,
                };
            });

            if (outcome.code !== 200) {
                return res.status(outcome.code).json({ error: outcome.error });
            }
            return res.status(200).json({
                success: true,
                studentName: outcome.studentName,
                studentId: outcome.studentCode,
            });
        }

        // 3. Desktop polls and atomically claims the approved student session (single-use).
        if (action === 'poll') {
            const { challengeId, pollSecret } = body;
            if (!isValidHex(challengeId, 32) || !isValidHex(pollSecret, 48)) {
                return res.status(400).json({ error: 'Invalid QR poll request.' });
            }

            const challengeRef = getChallengeRef(challengeId);
            const chSnap = await getDoc(challengeRef);
            if (!chSnap.exists()) return res.status(200).json({ status: 'expired' });
            const ch = chSnap.data();
            const now = Date.now();
            if (ch.type !== 'qr_challenge' || ch.pcUid !== uid || !safeHexEqual(sha256Hex(pollSecret), ch.pollSecretHash)) {
                return res.status(403).json({ error: 'Unauthorized QR poll.' });
            }
            if (getExpiryMs(ch.expiresAtMs || ch.expiresAt) <= now) {
                await deleteDoc(challengeRef).catch(() => {});
                return res.status(200).json({ status: 'expired' });
            }
            if (ch.status !== 'approved' || !ch.approvedStudentId) {
                return res.status(200).json({ status: 'pending' });
            }

            const targetId = ch.approvedStudentId;
            const studentRef = doc(db, 'students', targetId);
            const sessionRef = doc(db, 'student_sessions', targetId);
            const newDeviceToken = randomBytes(24).toString('hex');

            const claim = await runTransaction(db, async (tx) => {
                const [freshCh, stuSnap] = await Promise.all([
                    tx.get(challengeRef),
                    tx.get(studentRef),
                ]);
                if (!freshCh.exists()) return { status: 'expired' };
                const fch = freshCh.data();
                if (fch.status !== 'approved' || fch.pcUid !== uid || !safeHexEqual(sha256Hex(pollSecret), fch.pollSecretHash)) {
                    return { status: 'expired' };
                }
                if (!stuSnap.exists()) {
                    tx.delete(challengeRef);
                    return { status: 'expired' };
                }
                const row = stuSnap.data();
                if (['disabled', 'suspended'].includes(String(row.status).toLowerCase()) &&
                    !(Date.parse(row.disableUntil) <= now)) {
                    tx.delete(challengeRef);
                    return { status: 'error', error: 'Account disabled. Contact your admin.' };
                }

                const student = {
                    id: stuSnap.id,
                    studentId: row.studentId || stuSnap.id,
                    name: row.name || '',
                    instituteId: row.instituteId || '',
                    batch: row.batch || '',
                    role: 'student',
                    status: 'active',
                };

                // Atomically transfer session to PC and delete single-use challenge doc.
                tx.set(doc(db, 'student_access', uid), { id: stuSnap.id, studentId: student.studentId });
                tx.set(sessionRef, {
                    uid,
                    studentId: student.studentId,
                    studentName: student.name,
                    instituteId: student.instituteId,
                    batch: student.batch,
                    deviceToken: newDeviceToken,
                    loginAt: now,
                    updatedAt: new Date(now).toISOString(),
                    badges: row.badges || [],
                    bestWpm: row.bestWpm || row.wpm || 0,
                    bestScore: row.bestScore || 0,
                    expiresAt: new Date(now + HOUR_MS),
                });
                tx.delete(challengeRef);

                return {
                    status: 'approved',
                    success: true,
                    student,
                    deviceToken: newDeviceToken,
                    loginTime: now,
                };
            });

            return res.status(200).json(claim);
        }

        // 4. Desktop cleans up an unused QR challenge on unmount/refresh.
        if (action === 'cancel') {
            const { challengeId, pollSecret } = body;
            if (isValidHex(challengeId, 32) && isValidHex(pollSecret, 48)) {
                const challengeRef = getChallengeRef(challengeId);
                const chSnap = await getDoc(challengeRef).catch(() => null);
                if (chSnap?.exists()) {
                    const ch = chSnap.data();
                    if (ch.type === 'qr_challenge' && ch.pcUid === uid && safeHexEqual(sha256Hex(pollSecret), ch.pollSecretHash)) {
                        await deleteDoc(challengeRef).catch(() => {});
                    }
                }
            }
            return res.status(200).json({ ok: true });
        }

        return res.status(400).json({ error: 'Unknown action.' });
    } catch (error) {
        const reason = error?.code || error?.message || 'service-error';
        console.error('QR login unavailable:', reason);
        return res.status(503).json({ error: 'QR login temporarily unavailable. Please use Student ID & Password.' });
    }
}
