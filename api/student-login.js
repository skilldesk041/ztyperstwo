import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, getFirestore, limit, query, runTransaction, where } from 'firebase/firestore/lite';
import { pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(pbkdf2);
const config = {
    projectId: process.env.VITE_FIREBASE_PROJECT_ID?.trim() || "ztypers-testing",
    apiKey: process.env.VITE_FIREBASE_API_KEY?.trim() || "AIzaSyC5WVfLTx8LgF0HS2bTjqN85XREVMstNjU",
};
const app = initializeApp(config, 'student-login');
const db = getFirestore(app);
const authServiceUid = 'etnkIikRk6Qj6oU0zto3bCDRU7n1';
const hour = 3600000;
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

async function verify(row, password) {
    const salt = row.passwordSalt || row.passwordHash?.salt;
    const hash = row.passwordHash?.hash || row.passwordHash;
    if (typeof hash === 'string' && salt) {
        const actual = await derive(password, Buffer.from(salt, 'hex'), 10000, 32, 'sha256');
        const expected = Buffer.from(hash, 'hex');
        return expected.length === actual.length && timingSafeEqual(expected, actual);
    }
    const legacy = Buffer.from(String(row.password || '').trim());
    const input = Buffer.from(password);
    return legacy.length === input.length && timingSafeEqual(legacy, input);
}

async function verifyIdentity(token) {
    const identity = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + config.apiKey, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }), signal: AbortSignal.timeout(8000),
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
            // Some environment editors wrap raw JSON in literal double quotes.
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

export default async function login(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'POST') return res.status(405).end();
    if (!req.headers['content-type']?.startsWith('application/json') ||
        Number(req.headers['content-length']) > 4096) return res.status(400).end();
    const { studentId, password, token, forceOverride } = req.body || {};
    if (typeof studentId !== 'string' || studentId !== studentId.trim().toUpperCase() || !/^[^/\s]{1,100}$/.test(studentId) ||
        typeof password !== 'string' || !password.trim() || password.length > 256 ||
        typeof token !== 'string' || token.length > 4096) return res.status(400).end();
    const ip = req.headers['x-real-ip'] || req.socket?.remoteAddress;
    if (limited('ip:' + ip, 600) || (forceOverride !== true && limited('student:' + studentId, 8))) {
        return res.status(429).json({ error: 'Too many attempts. Retry in one minute.' });
    }
    try {
        const [uid] = await Promise.all([verifyIdentity(token), ensureService()]);
        if (!uid || uid === authServiceUid) return res.status(401).json({ error: 'Session invalid.' });

        // Admin-created records use generated document IDs.
        const matches = await getDocs(query(collection(db, 'students'), where('studentId', '==', studentId), limit(1)));
        const snap = matches.docs[0] || await getDoc(doc(db, 'students', studentId));
        if (!snap?.exists() || !await verify(snap.data(), password.trim())) {
            return res.status(401).json({ error: 'Incorrect student ID or password.' });
        }
        const row = snap.data();
        const loginTime = Date.now();
        if (['disabled','suspended'].includes(String(row.status).toLowerCase()) &&
            !(Date.parse(row.disableUntil) <= loginTime)) {
            return res.status(403).json({ error: 'Account disabled. Contact your admin.' });
        }
        const student = {
            id: snap.id, studentId: row.studentId || snap.id, name: row.name || '',
            instituteId: row.instituteId || '', batch: row.batch || '', role: 'student', status: 'active',
        };
        const deviceToken = randomBytes(24).toString('hex');
        const session = doc(db, 'student_sessions', snap.id);
        const success = await runTransaction(db, async tx => {
            const previous = (await tx.get(session)).data();
            if (previous && previous.uid !== uid && previous.loginAt > loginTime - hour && forceOverride !== true) return false;
            tx.set(doc(db, 'student_access', uid), { id: snap.id, studentId: student.studentId });
            tx.set(session, {
                uid, studentId: student.studentId, studentName: student.name, instituteId: student.instituteId,
                batch: student.batch, deviceToken, loginAt: loginTime, updatedAt: new Date(loginTime).toISOString(),
                badges: row.badges || [], bestWpm: row.bestWpm || row.wpm || 0, bestScore: row.bestScore || 0,
                expiresAt: new Date(loginTime + hour),
            });
            return true;
        });
        if (!success) return res.status(200).json({ success: false, duplicateDevice: true });
        return res.status(200).json({ success, student, deviceToken, loginTime });
    } catch (error) {
        const reason = error?.code || error?.message || 'service-error';
        console.error('Student login unavailable:', reason);
        return res.status(503).json({ error: 'Login temporarily unavailable. Please retry.' });
    }
}
