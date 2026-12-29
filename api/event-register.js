import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
    collection, doc, getDoc, getDocs, getFirestore, limit, query, runTransaction, where,
} from 'firebase/firestore/lite';
import { createHash, pbkdf2, randomBytes, randomInt } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(pbkdf2);
const config = {
    projectId: process.env.VITE_FIREBASE_PROJECT_ID?.trim() || 'ztypers-testing',
    apiKey: process.env.VITE_FIREBASE_API_KEY?.trim() || 'AIzaSyC5WVfLTx8LgF0HS2bTjqN85XREVMstNjU',
};
const app = getApps().some(item => item.name === 'event-register')
    ? getApp('event-register')
    : initializeApp(config, 'event-register');
const db = getFirestore(app);
const authServiceUid = 'etnkIikRk6Qj6oU0zto3bCDRU7n1';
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

function normalizePhoneDigits(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
    if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
    return digits;
}

function sanitizeStudentId(raw) {
    return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

function candidateStudentId() {
    const yy = String(new Date().getFullYear()).slice(-2);
    return `STU${yy}${randomInt(10000, 100000)}`;
}

async function hashPassword(password) {
    const salt = randomBytes(16);
    const derived = await derive(password, salt, 10000, 32, 'sha256');
    return {
        hash: derived.toString('hex'),
        salt: salt.toString('hex'),
    };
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
        signingIn ??= signInWithEmailAndPassword(auth, creds.email, creds.password).finally(() => {
            signingIn = null;
        });
        await signingIn;
    }
    if (auth.currentUser?.uid !== authServiceUid) {
        throw new Error(`uid-mismatch:${auth.currentUser?.uid || 'none'}`);
    }
}

async function allocateUniqueStudentId() {
    for (let attempt = 0; attempt < 20; attempt++) {
        const candidate = candidateStudentId();
        const [byField, byDoc] = await Promise.all([
            getDocs(query(collection(db, 'students'), where('studentId', '==', candidate), limit(1))),
            getDoc(doc(db, 'students', candidate)),
        ]);
        if (byField.empty && !byDoc.exists()) {
            return candidate;
        }
    }
    throw new Error('Could not generate a unique Student ID. Please retry.');
}

export default async function registerEvent(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'POST') return res.status(405).end();
    if (!req.headers['content-type']?.startsWith('application/json')) {
        return res.status(400).json({ error: 'Invalid request format.' });
    }

    const ip = req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';
    if (limited(`ip:${ip}`, 120)) {
        return res.status(429).json({ error: 'Too many requests. Please retry in a minute.' });
    }

    const body = req.body || {};
    const eventId = typeof body.eventId === 'string' ? body.eventId.trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const phone = normalizePhoneDigits(rawPhone);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const address = typeof body.address === 'string' ? body.address.trim() : '';
    const village = typeof body.village === 'string' ? body.village.trim() : '';
    const district = typeof body.district === 'string' ? body.district.trim() : '';
    const requestedStudentId = sanitizeStudentId(body.studentId);
    const rawTargetWpm = body.targetWpm;
    const targetWpm = (rawTargetWpm === '' || rawTargetWpm === null || rawTargetWpm === undefined)
        ? null
        : Math.round(Number(rawTargetWpm));
    const paymentMethod = typeof body.paymentMethod === 'string' ? body.paymentMethod : 'free';
    const paymentId = typeof body.paymentId === 'string' ? body.paymentId.trim() : null;
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    const utrNumber = typeof body.utrNumber === 'string' ? body.utrNumber.trim() : '';
    const screenshotUrl = typeof body.screenshotUrl === 'string' ? body.screenshotUrl : '';

    if (!eventId || eventId.includes('/') || eventId.length > 200) {
        return res.status(400).json({ error: 'Invalid event selected.' });
    }
    if (name.length < 2 || name.length > 100) {
        return res.status(400).json({ error: 'Please enter a valid full name.' });
    }
    if (!/^[6-9]\d{9}$/.test(phone)) {
        return res.status(400).json({ error: 'Please enter a valid 10-digit mobile number.' });
    }
    if (address.length < 3 || address.length > 240) {
        return res.status(400).json({ error: 'Please enter your complete address.' });
    }
    if (village.length < 2 || village.length > 100) {
        return res.status(400).json({ error: 'Please enter your village / town name.' });
    }
    if (district.length < 2 || district.length > 100) {
        return res.status(400).json({ error: 'Please enter your district name.' });
    }
    if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (targetWpm !== null && (!Number.isFinite(targetWpm) || targetWpm < 10 || targetWpm > 250)) {
        return res.status(400).json({ error: 'Target WPM must be between 10 and 250.' });
    }
    if (utrNumber.length > 80 || screenshotUrl.length > 650000) {
        return res.status(400).json({ error: 'Payment proof is invalid or too large.' });
    }

    try {
        await ensureService();

        const eventRef = doc(db, 'events', eventId);
        const eventSnap = await getDoc(eventRef);
        if (!eventSnap.exists()) {
            return res.status(404).json({ error: 'This event is no longer available.' });
        }

        const event = eventSnap.data() || {};
        const deadline = event.registrationDeadline ? new Date(event.registrationDeadline).getTime() : null;
        const opensAt = event.registrationOpenAt ? new Date(event.registrationOpenAt).getTime() : null;
        const eventStatus = event.status || (event.published ? 'published' : 'draft');

        if (
            event.published !== true ||
            event.visibility === 'private' ||
            !['published', 'registration_open'].includes(eventStatus) ||
            (event.registrationDeadline && !Number.isFinite(deadline)) ||
            (event.registrationOpenAt && !Number.isFinite(opensAt)) ||
            (Number.isFinite(opensAt) && Date.now() < opensAt) ||
            (Number.isFinite(deadline) && Date.now() > deadline)
        ) {
            return res.status(409).json({ error: 'Registration is closed for this event.' });
        }

        const fee = Math.max(0, Number(event.entryFee) || 0);
        let paymentStatus = 'paid';
        let status = 'confirmed';
        let verifiedPaymentRef = null;

        if (fee > 0 && paymentMethod === 'razorpay') {
            if (orderId) {
                const payRef = event.instituteId
                    ? doc(db, 'institutes', event.instituteId, 'payments', orderId)
                    : doc(db, 'payments', orderId);
                const paySnap = await getDoc(payRef);
                const payData = paySnap.data() || {};
                if (
                    paySnap.exists() &&
                    ['success', 'paid'].includes(String(payData.status || '').toLowerCase()) &&
                    Number(payData.amount) === fee &&
                    (!payData.metadata?.eventId || payData.metadata.eventId === eventId) &&
                    (!payData.eventId || payData.eventId === eventId)
                ) {
                    verifiedPaymentRef = payRef;
                    paymentStatus = 'paid';
                    status = 'confirmed';
                } else if (paymentId && /^[a-zA-Z0-9_-]{6,80}$/.test(paymentId)) {
                    paymentStatus = 'pending_verification';
                    status = 'pending_verification';
                } else {
                    return res.status(400).json({ error: 'The payment could not be verified for this event.' });
                }
            } else if (paymentId && /^[a-zA-Z0-9_-]{6,80}$/.test(paymentId)) {
                // Spark-mode client-side Razorpay checkout (no backend order doc created yet)
                paymentStatus = 'pending_verification';
                status = 'pending_verification';
            } else {
                return res.status(400).json({ error: 'A valid Razorpay payment reference is required.' });
            }
        } else if (fee > 0 && paymentMethod === 'manual_upi') {
            if (!utrNumber && !screenshotUrl) {
                return res.status(400).json({ error: 'Add a payment screenshot or UTR number.' });
            }
            paymentStatus = 'pending_verification';
            status = 'pending_verification';
        } else if (fee > 0) {
            return res.status(400).json({ error: 'Select a valid payment method for this event.' });
        } else if (paymentMethod !== 'free') {
            return res.status(400).json({ error: 'This event does not require payment.' });
        }

        // Resolve existing student or generate a unique Student ID
        let existingStudentDoc = null;
        if (requestedStudentId) {
            const byField = await getDocs(
                query(collection(db, 'students'), where('studentId', '==', requestedStudentId), limit(1))
            );
            existingStudentDoc = byField.docs[0] || await getDoc(doc(db, 'students', requestedStudentId));
            if (!existingStudentDoc?.exists()) existingStudentDoc = null;
        }

        const isNewStudent = !existingStudentDoc;
        const assignedStudentId = isNewStudent
            ? (requestedStudentId || await allocateUniqueStudentId())
            : (existingStudentDoc.data()?.studentId || existingStudentDoc.id);

        const passwordCreds = isNewStudent ? await hashPassword(phone) : null;
        const duplicateKey = `${eventId}:${assignedStudentId.toLowerCase()}`;
        const registrationId = createHash('sha256').update(duplicateKey).digest('hex');
        const registrationRef = doc(db, 'event_enrollments', registrationId);
        const studentDocRef = isNewStudent ? doc(db, 'students', assignedStudentId) : existingStudentDoc.ref;
        const publicStudentRef = doc(db, 'public_students', assignedStudentId);

        const existingRegsSnap = await getDocs(query(collection(db, 'event_enrollments'), where('eventId', '==', eventId)));
        const activeCountBefore = existingRegsSnap.docs.filter(item =>
            !['cancelled', 'rejected', 'refunded'].includes(item.data()?.status)
        ).length;

        const now = new Date();
        const nowIso = now.toISOString();
        const joinedDate = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
        const joinedTime = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

        await runTransaction(db, async (tx) => {
            const currentEventSnap = await tx.get(eventRef);
            if (!currentEventSnap.exists()) {
                const err = new Error('This event is no longer available.');
                err.status = 404;
                throw err;
            }
            const current = currentEventSnap.data() || {};
            const maxParticipants = Number(current.maxParticipants) || 0;
            if (maxParticipants > 0 && activeCountBefore >= maxParticipants) {
                const err = new Error('This event has reached full capacity.');
                err.status = 409;
                throw err;
            }

            const existingReg = await tx.get(registrationRef);
            if (existingReg.exists()) {
                const err = new Error('This Student ID is already registered for this event.');
                err.status = 409;
                throw err;
            }

            if (isNewStudent) {
                const existingStu = await tx.get(studentDocRef);
                if (existingStu.exists()) {
                    const err = new Error('Student ID collision detected. Please submit again.');
                    err.status = 409;
                    throw err;
                }
                tx.set(studentDocRef, {
                    studentId: assignedStudentId,
                    name,
                    phone,
                    email: email || '',
                    address,
                    village,
                    district,
                    targetWpm,
                    passwordHash: passwordCreds.hash,
                    passwordSalt: passwordCreds.salt,
                    instituteId: current.instituteId || '',
                    competition: current.title || event.title || '',
                    batch: '',
                    status: 'Active',
                    source: 'event_enrollment',
                    wpm: null,
                    accuracy: null,
                    testsCompleted: 0,
                    joinedDate,
                    joinedTime,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                });
                tx.set(publicStudentRef, {
                    name,
                    studentId: assignedStudentId,
                    wpm: 0,
                    accuracy: 0,
                });
            }

            tx.set(registrationRef, {
                eventId,
                eventTitle: current.title || event.title || 'Event',
                instituteId: current.instituteId || null,
                studentId: assignedStudentId,
                studentDocId: isNewStudent ? assignedStudentId : existingStudentDoc.id,
                isNewStudent,
                name,
                phone,
                email: email || '',
                address,
                village,
                district,
                targetWpm,
                amount: fee,
                entryFee: fee,
                paymentMethod,
                paymentStatus,
                status,
                paymentId: paymentId || null,
                orderId: orderId || null,
                utrNumber: utrNumber || null,
                screenshotUrl: screenshotUrl || null,
                createdAt: nowIso,
                enrolledAt: nowIso,
            });

            tx.update(eventRef, {
                currentParticipants: activeCountBefore + 1,
                updatedAt: nowIso,
            });

            if (verifiedPaymentRef) {
                tx.update(verifiedPaymentRef, { eventEnrollmentId: registrationId });
            }
        });

        return res.status(200).json({
            registrationId,
            status,
            paymentStatus,
            eventTitle: event.title || 'Event',
            studentId: assignedStudentId,
            isNewStudent,
            loginReady: true,
        });
    } catch (error) {
        const statusCode = error?.status || 503;
        console.error('Event register error:', error?.code || error?.message || error);
        return res.status(statusCode).json({
            error: error?.status ? error.message : 'Registration service is temporarily unavailable. Please retry.',
        });
    }
}
