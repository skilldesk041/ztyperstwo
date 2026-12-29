import { useArenaCheckpoint } from '../hooks/useArenaCheckpoint';
import { useEffectEvent, useState, useEffect, useRef, useCallback } from 'react';
import { doc, setDoc, onSnapshot, collection, getDoc, deleteDoc, query, where, serverTimestamp } from 'firebase/firestore';
import { signInAnonymously, signInWithCustomToken, signOut } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { studentDb as db, studentAuth as auth, studentFunctions as functions } from '../lib/firebase';

const usePlaygroundFunctions = import.meta.env.MODE === 'emulator' ||
    (import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true');
import { calculateWPM, calculateAccuracy, calculateFinalScore, formatTime } from '../lib/ranking';
import { useCompetitionClock } from '../hooks/useCompetitionClock';
import { calculateDeadlineTimer, calculateCountdownRemaining, toEpochMilliseconds } from '../lib/serverTimer';
import { RealtimeTelemetryBroadcaster } from '../lib/realtimeManager';
import { AntiCheatTracker } from '../lib/antiCheatEngine';

import { Link } from 'react-router-dom';
import QRCode from 'qrcode';
import { FiZap, FiTarget, FiClock, FiHash, FiDelete, FiAward, FiLogIn, FiRadio, FiLogOut, FiShield, FiWifiOff, FiUser, FiLock, FiEye, FiEyeOff, FiUsers, FiBarChart2, FiArrowRight, FiAlertCircle, FiStar, FiSmartphone, FiX, FiRefreshCw, FiCheckCircle } from 'react-icons/fi';
import AccountDisabled from './AccountDisabled';
import './PlaygroundLogin.css';


function parseQrParam() {
    if (typeof window === 'undefined') return null;
    try {
        const raw = new URLSearchParams(window.location.search).get('qr') || '';
        const match = raw.match(/^([0-9a-f]{32})\.([0-9a-f]{48})$/i);
        if (!match) return null;
        return { challengeId: match[1].toLowerCase(), qrSecret: match[2].toLowerCase() };
    } catch {
        return null;
    }
}

function clearQrParamFromUrl() {
    if (typeof window === 'undefined') return;
    try {
        const url = new URL(window.location.href);
        if (!url.searchParams.has('qr')) return;
        url.searchParams.delete('qr');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } catch { /* ignore */ }
}

const SESSION_DURATION = 60 * 60 * 1000; // 1 hour in ms
const SESSION_KEY = 'ztypers_student_session';
const REMEMBER_STUDENT_ID_KEY = 'ztypers_remembered_student_id';
const PG_BACKUP_PREFIX = 'ztypers_pg_state_';
// Swap this file at public/playground-hero.jpg whenever you want to use your own photo.
const PLAYGROUND_HERO_IMAGE = '/playground-hero.jpg';

function getPgBackupKey(studentDocId, roundStartedAt) {
    return `${PG_BACKUP_PREFIX}${studentDocId}_${roundStartedAt}`;
}

function clearStudentPgBackups(studentDocId) {
    if (!studentDocId || typeof localStorage === 'undefined') return;
    try {
        const prefix = `${PG_BACKUP_PREFIX}${studentDocId}_`;
        for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (k && k.startsWith(prefix)) localStorage.removeItem(k);
        }
    } catch { /* ignore storage errors */ }
}

function rebuildFromTypedText(para, typedText) {
    const p = para || '';
    const t = typeof typedText === 'string' ? typedText.slice(0, p.length) : '';
    const states = p.split('').map(() => 'pending');
    let correct = 0;
    let wrong = 0;
    for (let i = 0; i < t.length; i++) {
        if (t[i] === p[i]) {
            states[i] = 'correct';
            correct += 1;
        } else {
            states[i] = 'incorrect';
            wrong += 1;
        }
    }
    return {
        typedText: t,
        charStates: states,
        charIndex: t.length,
        correctChars: correct,
        mistakes: wrong,
        totalTyped: t.length,
    };
}

let pendingIdentity;
function prepareIdentity() {
    if (!pendingIdentity) {
        pendingIdentity = auth.authStateReady().then(async () => {
            if (auth.currentUser && !auth.currentUser.isAnonymous) throw new Error("Student session unavailable. Please reload the page.");
            const user = auth.currentUser || (await signInAnonymously(auth)).user;
            return user.getIdToken();
        }).finally(() => { pendingIdentity = null; });
    }
    return pendingIdentity;
}

export default function Playground() {
    const typingRef = useRef(null);
    const currentCharRef = useRef(null);
    const broadcasterRef = useRef(null);
    const resultsRef = useRef(null);
    const hasAutoScrolledRef = useRef(false);
    const [, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

    // Network status listener
    useEffect(() => {
        const handleOn = () => setIsOnline(true);
        const handleOff = () => setIsOnline(false);
        window.addEventListener('online', handleOn);
        window.addEventListener('offline', handleOff);
        return () => {
            window.removeEventListener('online', handleOn);
            window.removeEventListener('offline', handleOff);
        };
    }, []);

    // Student login
    const [studentId, setStudentId] = useState(() => {
        try { return localStorage.getItem(REMEMBER_STUDENT_ID_KEY) || ''; } catch { return ''; }
    });
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [rememberMe, setRememberMe] = useState(() => {
        try { return Boolean(localStorage.getItem(REMEMBER_STUDENT_ID_KEY)); } catch { return false; }
    });
    const [showForgotNote, setShowForgotNote] = useState(false);

    // QR-to-PC student login state
    const [pendingQr, setPendingQr] = useState(() => parseQrParam());
    const [qrDataUrl, setQrDataUrl] = useState('');
    const [qrState, setQrState] = useState('loading'); // 'loading' | 'ready' | 'expired' | 'error'
    const [qrError, setQrError] = useState('');
    const [qrRefreshTick, setQrRefreshTick] = useState(0);
    const [qrModalOpen, setQrModalOpen] = useState(false);
    const [qrExpiresAt, setQrExpiresAt] = useState(0);
    const [qrSecondsLeft, setQrSecondsLeft] = useState(120);
    const [qrApproveStatus, setQrApproveStatus] = useState(null); // null | { state: 'approving'|'approved'|'transferred'|'error', message: string }
    const qrApprovedAtRef = useRef(0);
    const qrAttemptedKeyRef = useRef('');
    const [student, setStudent] = useState(null);
    const [deviceToken, setDeviceToken] = useState(null);
    const [loginError, setLoginError] = useState('');
    const [loggingIn, setLoggingIn] = useState(false);
    const [loginTime, setLoginTime] = useState(null);
    const [sessionTimeLeft, setSessionTimeLeft] = useState(SESSION_DURATION);
    const [disabledStudent, setDisabledStudent] = useState(null);

    const [forceLoginPrompt, setForceLoginPrompt] = useState(false);

    // Admin settings (from Firestore)
    const [settings, setSettings] = useState(null);
    const currentRoundRef = useRef(null);
    const restoredRoundRef = useRef(null);
    const restoringRef = useRef(false);
    const hasSubmittedFinishRef = useRef(null);
    const joinedAtRef = useRef(null);
    const typedTextRef = useRef('');
    const saveSnapshotNowRef = useRef(null);
    const [roundStarted, setRoundStarted] = useState(null);
    const { now: serverNow, ready: clockReady } = useCompetitionClock(student ? 'playground' : null, settings?.status);

    // Typing state
    const [charIndex, setCharIndex] = useState(0);
    const [charStates, setCharStates] = useState([]);
    const [startTime, setStartTime] = useState(null);
    const [studentStartTime, setStudentStartTime] = useState(null);
    const [timeLeft, setTimeLeft] = useState(0);
    const [countdown, setCountdown] = useState(null);
    const [typingActive, setTypingActive] = useState(false);
    const [finished, setFinished] = useState(false);
    const [joinRequestStatus, setJoinRequestStatus] = useState(null); // null | 'pending' | 'approved' | 'rejected'
    const [showLateJoinPrompt, setShowLateJoinPrompt] = useState(false);
    const [sendingJoinRequest, setSendingJoinRequest] = useState(false);

    // Stats
    const [wpm, setWpm] = useState(0);
    const [accuracy, setAccuracy] = useState(100);
    const [correctChars, setCorrectChars] = useState(0);
    const [totalTyped, setTotalTyped] = useState(0);
    const [, setCorrectWords] = useState(0);
    const [mistakes, setMistakes] = useState(0);
    const [backspaceCount, setBackspaceCount] = useState(0);
    const [score, setScore] = useState(0);

    // Live rankings
    const [participants, setParticipants] = useState([]);

    // Initialize telemetry broadcaster for student (2s throttle with retry for reliable live presence)
    const endSession = useEffectEvent((clean) => handleLogout(clean));
    useEffect(() => {
        if (!student?.id) return;
        broadcasterRef.current = new RealtimeTelemetryBroadcaster(student.id, 5000);
        return () => broadcasterRef.current?.destroy();
    }, [student?.id]);

    // ---------- Restore session from localStorage on mount ----------
    useEffect(() => {
        const saved = localStorage.getItem(SESSION_KEY);
        if (saved) {
            try {
                const parsed = JSON.parse(saved);
                const elapsed = Date.now() - parsed.loginTime;
                if (elapsed < SESSION_DURATION && parsed.deviceToken && parsed.student?.id) {
                    // Verify session is still active in Firestore
                    auth.authStateReady().then(() => getDoc(doc(db, 'student_sessions', parsed.student.id))).then(snap => {
                        if (snap.exists() && snap.data().deviceToken === parsed.deviceToken) {
                            setStudent(parsed.student);
                            setDeviceToken(parsed.deviceToken);
                            setLoginTime(parsed.loginTime);
                            setSessionTimeLeft(SESSION_DURATION - elapsed);
                        } else {
                            localStorage.removeItem(SESSION_KEY);
                        }
                    }).catch(() => localStorage.removeItem(SESSION_KEY));
                } else {
                    localStorage.removeItem(SESSION_KEY);
                }
            } catch {
                localStorage.removeItem(SESSION_KEY);
            }
        }
    }, []);

    // ---------- Real-time Session Monitoring (Revocation & Single-Device Enforcement) ----------
    useEffect(() => {
        if (!student?.id || !deviceToken) return;

        const unsub = onSnapshot(doc(db, 'student_sessions', student.id), (snap) => {
            // Ignore local cache snapshot before server confirms the active session.
            if (snap.metadata?.fromCache) return;
            if (!snap.exists()) {
                // Session was revoked or deleted by admin
                alert('Your session has expired or was revoked. Please log in again.');
                endSession(false);
            } else {
                const ses = snap.data();
                if (ses.deviceToken && ses.deviceToken !== deviceToken) {
                    // If this phone just approved a QR login for PC, transition smoothly without a scary alert.
                    if (qrApprovedAtRef.current && Date.now() - qrApprovedAtRef.current < 30000) {
                        qrApprovedAtRef.current = 0;
                        setQrApproveStatus({
                            state: 'transferred',
                            message: 'You are now logged in on your PC! You can close this tab on your phone.',
                        });
                        endSession(false);
                        return;
                    }
                    // Another device logged in — immediately log out this old device
                    alert('Your account was logged in from another device. You have been logged out.');
                    endSession(false);
                }
            }
        }, error => {
            if (error.code === 'permission-denied') endSession(false);
        });

        return () => unsub();
    }, [student?.id, deviceToken]);

    // ---------- SESSION TIMER (1 Hour) ----------
    useEffect(() => {
        if (!loginTime || !student) return;
        const interval = setInterval(() => {
            const elapsed = Date.now() - loginTime;
            const remaining = Math.max(0, SESSION_DURATION - elapsed);
            setSessionTimeLeft(remaining);
            if (remaining <= 0) {
                // Auto logout
                endSession(true);
            }
        }, 1000);
        return () => clearInterval(interval);
    }, [loginTime, student]);

    const formatSessionTime = (ms) => {
        const totalSec = Math.floor(ms / 1000);
        const h = Math.floor(totalSec / 3600);
        const m = Math.floor((totalSec % 3600) / 60);
        const s = totalSec % 60;
        return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    };

    const prepareLogin = () => {
        if (!usePlaygroundFunctions && !auth.currentUser) {
            // Retry a failed warm-up on submit.
            void prepareIdentity().catch(() => {});
        }
    };

    // Production checks the password on the server and binds the session to Firebase Auth.
    const handleLogin = async (forceOverride = false) => {
        if (loggingIn) return;
        setLoginError('');
        setLoggingIn(true);
        setForceLoginPrompt(false);
        try {
            const trimmedId = studentId.trim().toUpperCase();
            const trimmedPassword = password.trim();

            if (!trimmedId || !trimmedPassword) {
                setLoginError('Please enter both Student ID and Password.');
                setLoggingIn(false);
                return;
            }

            const credentials = { studentId: trimmedId, password: trimmedPassword, forceOverride };
            let result;
            if (usePlaygroundFunctions) {
                const login = httpsCallable(functions, 'studentLogin');
                result = (await login(credentials)).data;
                if (result.customToken) await signInWithCustomToken(auth, result.customToken);
            } else {
                const token = await prepareIdentity();
                const response = await fetch('/api/student-login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ...credentials, token }),
                    signal: AbortSignal.timeout(20000),
                });
                result = await response.json();
                if (!response.ok && !result.duplicateDevice) throw new Error(result.error || 'Login failed.');
            }
            if (result.duplicateDevice) {
                setForceLoginPrompt(true);
            } else if (result.success) {
                const { student: profile, deviceToken: sessionToken, loginTime: timestamp } = result;
                try {
                    if (rememberMe) localStorage.setItem(REMEMBER_STUDENT_ID_KEY, trimmedId);
                    else localStorage.removeItem(REMEMBER_STUDENT_ID_KEY);
                } catch { /* ignore storage errors */ }
                setStudent(profile);
                setDeviceToken(sessionToken);
                setLoginTime(timestamp);
                setSessionTimeLeft(SESSION_DURATION);
                localStorage.setItem(SESSION_KEY, JSON.stringify({ student: profile, loginTime: timestamp, deviceToken: sessionToken }));
                window.dispatchEvent(new Event('ztypers-student-auth-change'));
                // If user opened a scanned PC QR code before logging in on phone, approve it automatically now.
                if (pendingQr) {
                    void approveQrChallenge(pendingQr, profile, sessionToken);
                }
            } else {
                setLoginError('Login failed. Check your account status.');
            }
        } catch (err) {
            const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
            setLoginError(timedOut ? 'Connection is slow. Please retry joining.' : (err.message || 'Please try again.'));
        }
        setLoggingIn(false);
    };

    // ---------- QR-to-PC Login: Phone Approval Helper ----------
    const approveQrChallenge = useCallback(async (qr, activeStudent, activeDeviceToken) => {
        if (!qr?.challengeId || !qr?.qrSecret || !activeStudent?.id || !activeDeviceToken) return;
        const attemptKey = `${qr.challengeId}:${activeStudent.id}`;
        if (qrAttemptedKeyRef.current === attemptKey) return;
        qrAttemptedKeyRef.current = attemptKey;
        setQrApproveStatus({ state: 'approving', message: 'Approving PC login...' });
        try {
            const token = await prepareIdentity();
            const response = await fetch('/api/qr-login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'approve',
                    challengeId: qr.challengeId,
                    qrSecret: qr.qrSecret,
                    studentId: activeStudent.id,
                    deviceToken: activeDeviceToken,
                    token,
                }),
                signal: AbortSignal.timeout(15000),
            });
            const data = await response.json();
            if (!response.ok || !data.success) {
                setQrApproveStatus({ state: 'error', message: data.error || 'Could not approve PC login.' });
            } else {
                qrApprovedAtRef.current = Date.now();
                setQrApproveStatus({
                    state: 'approved',
                    message: `PC login approved for ${data.studentName} (${data.studentId}). Logging in your computer now...`,
                });
            }
        } catch (err) {
            setQrApproveStatus({ state: 'error', message: err.message || 'Network error while approving PC login.' });
        } finally {
            setPendingQr(null);
            clearQrParamFromUrl();
        }
    }, []);

    // Auto-approve when phone scans desktop QR while already logged in as a student
    useEffect(() => {
        if (pendingQr && student?.id && deviceToken) {
            void approveQrChallenge(pendingQr, student, deviceToken);
        }
    }, [pendingQr, student, deviceToken, approveQrChallenge]);

    // ---------- QR-to-PC Login: Desktop QR Generator & Poller (runs ONLY when popup is open!) ----------
    useEffect(() => {
        if (!qrModalOpen || student || pendingQr) return undefined;
        let disposed = false;
        let pollTimer = null;
        let activeChallenge = null;
        let currentToken = null;
        let expiresAtMs = 0;

        const schedulePoll = (delayMs = 2500) => {
            if (disposed) return;
            clearTimeout(pollTimer);
            pollTimer = setTimeout(() => { void poll(); }, delayMs);
        };

        const poll = async () => {
            if (disposed || !activeChallenge) return;
            if (Date.now() >= expiresAtMs) {
                setQrState('expired');
                return;
            }
            if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
                schedulePoll(3000);
                return;
            }
            try {
                const token = currentToken || await prepareIdentity();
                currentToken = token;
                const response = await fetch('/api/qr-login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action: 'poll',
                        challengeId: activeChallenge.challengeId,
                        pollSecret: activeChallenge.pollSecret,
                        token,
                    }),
                    signal: AbortSignal.timeout(12000),
                });
                if (!response.ok) {
                    schedulePoll(4000);
                    return;
                }
                const data = await response.json();
                if (disposed) return;
                if (data.status === 'expired') {
                    setQrState('expired');
                    activeChallenge = null;
                    return;
                }
                if (data.status === 'error') {
                    setQrState('error');
                    setQrError(data.error || 'Could not sign in via QR.');
                    activeChallenge = null;
                    return;
                }
                if (data.status === 'approved' && data.success) {
                    const { student: profile, deviceToken: sessionToken, loginTime: timestamp } = data;
                    activeChallenge = null;
                    setStudent(profile);
                    setDeviceToken(sessionToken);
                    setLoginTime(timestamp);
                    setSessionTimeLeft(SESSION_DURATION);
                    localStorage.setItem(SESSION_KEY, JSON.stringify({ student: profile, loginTime: timestamp, deviceToken: sessionToken }));
                    window.dispatchEvent(new Event('ztypers-student-auth-change'));
                    return;
                }
                schedulePoll(2500);
            } catch {
                schedulePoll(4000);
            }
        };

        const startTimer = setTimeout(async () => {
            if (disposed) return;
            setQrState('loading');
            setQrError('');
            try {
                const token = await prepareIdentity();
                if (disposed) return;
                currentToken = token;
                const response = await fetch('/api/qr-login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'create', token }),
                    signal: AbortSignal.timeout(15000),
                });
                const data = await response.json().catch(() => ({}));
                if (disposed) {
                    if (response.ok && data.challengeId && data.pollSecret) {
                        fetch('/api/qr-login', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                action: 'cancel',
                                challengeId: data.challengeId,
                                pollSecret: data.pollSecret,
                                token,
                            }),
                            keepalive: true,
                        }).catch(() => {});
                    }
                    return;
                }
                if (!response.ok || !data.challengeId || !data.qrSecret || !data.pollSecret) {
                    setQrState('error');
                    setQrError(data.error || 'QR unavailable right now.');
                    return;
                }
                activeChallenge = { challengeId: data.challengeId, pollSecret: data.pollSecret };
                expiresAtMs = Number(data.expiresAt) || (Date.now() + 120000);
                setQrExpiresAt(expiresAtMs);
                setQrSecondsLeft(Math.max(0, Math.ceil((expiresAtMs - Date.now()) / 1000)));
                // On localhost, point the scanned QR to production so a real phone camera can open & approve it.
                const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(window.location.origin);
                const qrOrigin = isLocal ? 'https://ztyperstwo.vercel.app' : window.location.origin;
                const qrUrl = `${qrOrigin}/playground?qr=${data.challengeId}.${data.qrSecret}`;
                const dataUrl = await QRCode.toDataURL(qrUrl, {
                    width: 360,
                    margin: 1,
                    errorCorrectionLevel: 'M',
                    color: { dark: '#0b1528', light: '#ffffff' },
                });
                if (disposed) return;
                setQrDataUrl(dataUrl);
                setQrState('ready');
                schedulePoll(2500);
            } catch {
                if (!disposed) {
                    setQrState('error');
                    setQrError('Tap retry to generate QR.');
                }
            }
        }, 60);

        return () => {
            disposed = true;
            clearTimeout(startTimer);
            clearTimeout(pollTimer);
            if (activeChallenge && currentToken) {
                fetch('/api/qr-login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action: 'cancel',
                        challengeId: activeChallenge.challengeId,
                        pollSecret: activeChallenge.pollSecret,
                        token: currentToken,
                    }),
                    keepalive: true,
                }).catch(() => {});
            }
        };
    }, [qrModalOpen, student, pendingQr, qrRefreshTick]);

    // Live expiry countdown inside the QR Login popup + Escape key close
    useEffect(() => {
        if (!qrModalOpen) return undefined;
        const onKey = (e) => {
            if (e.key === 'Escape') setQrModalOpen(false);
        };
        document.addEventListener('keydown', onKey);
        if (!qrExpiresAt || qrState !== 'ready') {
            return () => document.removeEventListener('keydown', onKey);
        }
        const timer = setInterval(() => {
            const rem = Math.max(0, Math.ceil((qrExpiresAt - Date.now()) / 1000));
            setQrSecondsLeft(rem);
            if (rem <= 0) setQrState('expired');
        }, 500);
        return () => {
            clearInterval(timer);
            document.removeEventListener('keydown', onKey);
        };
    }, [qrModalOpen, qrExpiresAt, qrState]);

    // Logout — flush live progress & clean up only auth session (never delete live competition progress)
    const handleLogout = async (cleanDbSession = true) => {
        try {
            saveSnapshotNowRef.current?.(true);
            await broadcasterRef.current?.flush();
        } catch { /* best-effort flush before logout */ }
        if (cleanDbSession && student?.id) {
            try {
                await deleteDoc(doc(db, 'student_sessions', student.id));
            } catch (e) { console.warn('Session cleanup failed:', e); }
        }
        try {
            if (auth.currentUser?.isAnonymous) await signOut(auth);
        } catch { /* Optional operation failed. */ }
        restoredRoundRef.current = null;
        currentRoundRef.current = null;
        hasSubmittedFinishRef.current = null;
        setStudent(null);
        setDeviceToken(null);
        setLoginTime(null);
        setSessionTimeLeft(SESSION_DURATION);
        setStudentId('');
        setPassword('');
        localStorage.removeItem(SESSION_KEY);
        window.dispatchEvent(new Event('ztypers-student-auth-change'));
        resetTypingState(settings);
    };

    // Listen to admin playground settings
    useEffect(() => {
        const unsub = onSnapshot(doc(db, 'settings', 'playground'), (snap) => {
            if (snap.exists()) {
                const data = snap.data();
                setSettings(data);

                // Reset typing on new competition setup
                if (data.status === 'waiting') {
                    resetTypingState(data);
                }
            }
        });
        return () => unsub();
    }, []);

    // Listen to student's late-join approval status during an active round
    useEffect(() => {
        if (!student?.id) {
            setJoinRequestStatus(null);
            return undefined;
        }
        const unsub = onSnapshot(doc(db, 'playground_join_requests', student.id), (snap) => {
            if (!snap.exists()) {
                setJoinRequestStatus(null);
                return;
            }
            const req = snap.data();
            if (settings?.roundStartedAt && req.roundStartedAt && req.roundStartedAt !== settings.roundStartedAt) {
                setJoinRequestStatus(null);
                return;
            }
            setJoinRequestStatus(req.status || null);
            if (req.status === 'approved' || req.status === 'rejected') {
                setShowLateJoinPrompt(false);
            }
        }, () => {});
        return () => unsub();
    }, [student?.id, settings?.roundStartedAt]);

    const handleRequestLateJoin = async () => {
        if (!student?.id || sendingJoinRequest) return;
        setSendingJoinRequest(true);
        try {
            await setDoc(doc(db, 'playground_join_requests', student.id), {
                studentId: student.id,
                name: student.name || 'Student',
                roundStartedAt: settings?.roundStartedAt || settings?.startedAt || null,
                status: 'pending',
                requestedAt: new Date().toISOString(),
            });
            setJoinRequestStatus('pending');
            setShowLateJoinPrompt(false);
        } catch (err) {
            console.warn('Join request error:', err);
        } finally {
            setSendingJoinRequest(false);
        }
    };

    // Handle admin status changes (countdown, active, ended), Late Join approval, and Browser Refresh recovery
    useEffect(() => {
        if (!settings || !student) return;

        if (settings.status === 'waiting') {
            setCountdown(null);
            setTypingActive(false);
            setFinished(false);
            restoredRoundRef.current = null;
            currentRoundRef.current = null;
            hasSubmittedFinishRef.current = null;
            if (!settings.roundStartedAt && !settings.startedAt) {
                clearStudentPgBackups(student.id);
            }
            resetTypingState(settings);
            return;
        }

        if (settings.status === 'countdown') {
            setFinished(false);
            setTypingActive(false);
            restoredRoundRef.current = null;
            currentRoundRef.current = null;
            hasSubmittedFinishRef.current = null;
            resetTypingState(settings);
            if (!settings.countdownStartedAt) {
                setCountdown(Number(settings.countdownSeconds) || 10);
                return undefined;
            }
            const updateCountdown = () => {
                const nowMs = clockReady ? serverNow() : Date.now();
                const remaining = calculateCountdownRemaining(settings.countdownStartedAt, settings.countdownSeconds || 10, nowMs);
                setCountdown(remaining || null);
            };
            updateCountdown();
            const interval = setInterval(updateCountdown, 250);
            return () => clearInterval(interval);
        }

        if (settings.status === 'active') {
            if (!clockReady) return;
            // Server-synchronized timing calculation
            const parsedStartedAt = toEpochMilliseconds(settings.startedAt);
            const startedAtMs = parsedStartedAt;
            if (!Number.isFinite(startedAtMs)) return;
            const roundKey = `${student.id}:${settings.startedAt}`;
            const isNewRound = currentRoundRef.current !== startedAtMs;
            if (isNewRound) {
                currentRoundRef.current = startedAtMs;
                hasSubmittedFinishRef.current = null;
            }
            const wait = startedAtMs - serverNow();
            if (wait > 0) {
                setCountdown(Math.ceil(wait / 1000));
                setTypingActive(false);
                const interval = setInterval(() => {
                    const seconds = Math.max(0, Math.ceil((startedAtMs - serverNow()) / 1000));
                    setCountdown(seconds || null);
                    if (!seconds) {
                        clearInterval(interval);
                        setRoundStarted(startedAtMs);
                    }
                }, 100);
                return () => clearInterval(interval);
            }
            const timerCheck = calculateDeadlineTimer(settings.startedAt, settings.duration, settings.endsAt, serverNow());
            const remaining = timerCheck.timeLeft;

            // Check student eligibility:
            // - If explicitly listed in selectedStudentIds -> eligible
            // - If joinRequestStatus === 'approved' -> eligible
            // - If round started after student logged in (loginTime <= startedAtMs + 5000) and selectedStudentIds is empty -> eligible
            // - Otherwise, student logged in LATE during an active competition -> ask student & require admin approval!
            const inSelectedList = Array.isArray(settings.selectedStudentIds) && settings.selectedStudentIds.length > 0 && (
                settings.selectedStudentIds.includes(student.id) ||
                settings.selectedStudentIds.includes(student.studentId)
            );
            const openRoundNoFilter = !settings.selectedStudentIds || settings.selectedStudentIds.length === 0;
            const joinedBeforeRoundStart = loginTime && loginTime <= startedAtMs + 5000;
            const isApprovedLateJoin = joinRequestStatus === 'approved';
            const isEligible = inSelectedList || isApprovedLateJoin || (openRoundNoFilter && joinedBeforeRoundStart);

            if (isEligible) {
                setShowLateJoinPrompt(false);
                // Restore persisted session ONCE per (student, round) before activating typing or sending telemetry.
                if (restoredRoundRef.current !== roundKey) {
                    if (restoringRef.current) return;
                    restoringRef.current = true;
                    const para = settings.paragraph || '';
                    const backupKey = getPgBackupKey(student.id, settings.startedAt);
                    let cancelled = false;

                    (async () => {
                        let remoteData = null;
                        try {
                            const snap = await getDoc(doc(db, 'playground_participants', student.id));
                            if (snap.exists() && snap.data()?.roundStartedAt === settings.startedAt) {
                                remoteData = snap.data();
                            }
                        } catch (err) {
                            console.warn('Could not read saved live session:', err?.message);
                        }

                        let localData = null;
                        try {
                            const raw = localStorage.getItem(backupKey);
                            if (raw) {
                                const parsed = JSON.parse(raw);
                                if (parsed?.roundStartedAt === settings.startedAt) {
                                    localData = parsed;
                                }
                            }
                        } catch { /* ignore malformed backup */ }

                        if (cancelled) return;

                        // Pick whichever persisted snapshot has the most progress (prefer local when it has exact typedText at >= progress)
                        const remoteIdx = Number(remoteData?.charIndex) || 0;
                        const localIdx = Number(localData?.charIndex) || 0;
                        const useLocal = Boolean(localData && typeof localData.typedText === 'string' && (!remoteData || localIdx >= remoteIdx));
                        const best = useLocal ? localData : remoteData;

                        const nowCheck = calculateDeadlineTimer(settings.startedAt, settings.duration, settings.endsAt, serverNow());
                        const remNow = nowCheck.timeLeft;

                        if (best) {
                            let rebuilt;
                            if (typeof best.typedText === 'string') {
                                rebuilt = rebuildFromTypedText(para, best.typedText);
                            } else {
                                // Cross-device restore from Spark-compatible Firestore stats (no typedText field in Spark rules)
                                const idx = Math.max(0, Math.min(para.length, Number(best.charIndex) || 0));
                                const errorSet = new Set(Array.isArray(best.errorIndices) ? best.errorIndices : []);
                                const states = para.split('').map((_, i) => (i < idx ? (errorSet.has(i) ? 'incorrect' : 'correct') : 'pending'));
                                const syntheticTyped = para.slice(0, idx).split('').map((ch, i) => (errorSet.has(i) ? (ch === 'x' ? 'y' : 'x') : ch)).join('');
                                rebuilt = {
                                    typedText: syntheticTyped,
                                    charStates: states,
                                    charIndex: idx,
                                    correctChars: Number(best.correctChars) || 0,
                                    mistakes: Number(best.mistakes) || 0,
                                    totalTyped: Number(best.totalTyped) || idx,
                                };
                            }
                            typedTextRef.current = rebuilt.typedText;
                            charStatesRef.current = rebuilt.charStates;
                            setCharStates(rebuilt.charStates);
                            setCharIndex(rebuilt.charIndex);
                            setCorrectChars(rebuilt.correctChars);
                            setMistakes(rebuilt.mistakes);
                            setTotalTyped(rebuilt.totalTyped);

                            const restoredBackspaces = Number(best.backspaceCount) || 0;
                            const restoredStart = Number(best.studentStartTime) || startedAtMs;
                            const elapsedSec = Math.max(0.5, (serverNow() - restoredStart) / 1000);
                            const restoredWpm = Number.isFinite(Number(best.wpm)) && Number(best.wpm) > 0
                                ? Number(best.wpm)
                                : (rebuilt.totalTyped > 0 ? calculateWPM(rebuilt.correctChars, elapsedSec) : 0);
                            const restoredAcc = rebuilt.totalTyped > 0
                                ? calculateAccuracy(rebuilt.correctChars, rebuilt.totalTyped)
                                : (Number.isFinite(Number(best.accuracy)) ? Number(best.accuracy) : 100);
                            const restoredScore = calculateFinalScore(restoredWpm, restoredAcc);

                            setBackspaceCount(restoredBackspaces);
                            setStartTime(startedAtMs);
                            setStudentStartTime(restoredStart);
                            setWpm(restoredWpm);
                            setAccuracy(restoredAcc);
                            setScore(restoredScore);
                            joinedAtRef.current = best.joinedAt || new Date().toISOString();
                            wpmHistoryRef.current = Array.isArray(best.wpmHistory) ? best.wpmHistory : [];
                            accuracyHistoryRef.current = Array.isArray(best.accuracyHistory) ? best.accuracyHistory : [];
                            peakWpmRef.current = Number(best.peakWpm) || restoredWpm;

                            liveStatsRef.current = {
                                correctChars: rebuilt.correctChars,
                                totalTyped: rebuilt.totalTyped,
                                mistakes: rebuilt.mistakes,
                                backspaceCount: restoredBackspaces,
                                charIndex: rebuilt.charIndex,
                                studentStartTime: restoredStart,
                                startTime: startedAtMs,
                            };

                            const alreadyDone = Boolean(best.finished) || rebuilt.charIndex >= para.length || remNow <= 0;
                            if (best.finished) {
                                hasSubmittedFinishRef.current = settings.startedAt;
        // Stop any queued in-progress snapshot from racing the final finished:true write.
        broadcasterRef.current?.cancelPending();
                            }
                            setCountdown(null);
                            setTimeLeft(alreadyDone ? 0 : remNow);
                            setFinished(alreadyDone);
                            setTypingActive(!alreadyDone && remNow > 0);
                            if (!alreadyDone && remNow > 0) {
                                setTimeout(() => typingRef.current?.focus(), 150);
                            }
                        } else {
                            // Genuine fresh start for this student in this active round
                            resetTypingState(settings);
                            joinedAtRef.current = new Date().toISOString();
                            setStartTime(startedAtMs);
                            setStudentStartTime(null);
                            liveStatsRef.current.startTime = startedAtMs;
                            liveStatsRef.current.studentStartTime = null;
                            setCountdown(null);
                            if (remNow > 0) {
                                setTimeLeft(remNow);
                                setFinished(false);
                                setTypingActive(true);
                                setTimeout(() => typingRef.current?.focus(), 150);
                            } else {
                                setTimeLeft(0);
                                setTypingActive(false);
                                setFinished(true);
                            }
                        }

                        restoredRoundRef.current = roundKey;
                        restoringRef.current = false;
                    })();

                    return () => {
                        cancelled = true;
                        restoringRef.current = false;
                    };
                }

                // Already restored for this round: keep deadline strictly synced
                if (remaining <= 0) {
                    setTimeLeft(0);
                    setTypingActive(false);
                    setFinished(true);
                }
            } else {
                setTypingActive(false);
                setFinished(false);
                if (remaining > 0 && joinRequestStatus !== 'pending' && joinRequestStatus !== 'rejected') {
                    setShowLateJoinPrompt(true);
                }
            }
        }

        if (settings.status === 'ended') {
            setShowLateJoinPrompt(false);
            setTypingActive(false);
            setFinished(true);
            setTimeLeft(0);
        }
    }, [settings?.status, settings?.startedAt, settings?.endsAt, settings?.countdownStartedAt, settings?.countdownSeconds, settings?.duration, settings?.paragraph, settings?.selectedStudentIds, student, roundStarted, clockReady, serverNow, loginTime, joinRequestStatus, charStates.length, finished, settings, typingActive]);

    // Synchronized Authoritative Server Timer (250ms tick anchored to shared endsAt deadline)
    useEffect(() => {
        if (!typingActive || !settings?.startedAt) return;

        const updateTimer = () => {
            const { timeLeft: rem, isExpired } = calculateDeadlineTimer(settings.startedAt, settings.duration, settings.endsAt, serverNow());
            setTimeLeft(rem);
            if (isExpired) {
                setTypingActive(false);
                setFinished(true);
            }
        };

        updateTimer();
        const interval = setInterval(updateTimer, 250);
        return () => clearInterval(interval);
    }, [typingActive, settings?.startedAt, settings?.duration, settings?.endsAt, serverNow]);

    // Auto-scroll smoothly to Results section when time is up / round finishes
    useEffect(() => {
        if (finished && !hasAutoScrolledRef.current) {
            hasAutoScrolledRef.current = true;
            setTimeout(() => {
                resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 150);
        } else if (!finished) {
            hasAutoScrolledRef.current = false;
        }
    }, [finished]);

    const keystrokeLogRef = useRef([]);
    const checkpointError = useArenaCheckpoint(functions, Boolean(usePlaygroundFunctions && typingActive && clockReady && settings?.roundStartedAt && student?.id && deviceToken),
        { studentId: student?.id, deviceToken, roundStartedAt: settings?.roundStartedAt }, keystrokeLogRef);
    useEffect(() => {
        if (checkpointError) console.error("Checkpoint rejected:", checkpointError);
    }, [checkpointError]);
    const wpmHistoryRef = useRef([]);
    const accuracyHistoryRef = useRef([]);
    const peakWpmRef = useRef(0);

    const charStatesRef = useRef([]);
    const scrollRafRef = useRef(null);
    const liveStatsRef = useRef({
        correctChars: 0,
        totalTyped: 0,
        mistakes: 0,
        backspaceCount: 0,
        charIndex: 0,
        studentStartTime: null,
        startTime: null,
    });

    // Keep refs in sync without recreating intervals or handlers
    useEffect(() => {
        charStatesRef.current = charStates;
    }, [charStates]);

    useEffect(() => {
        liveStatsRef.current = {
            correctChars,
            totalTyped,
            mistakes,
            backspaceCount,
            charIndex,
            studentStartTime,
            startTime,
        };
    }, [correctChars, totalTyped, mistakes, backspaceCount, charIndex, studentStartTime, startTime]);

    // Live stats update & Adaptive Telemetry Broadcaster (stable interval, zero churn on keypress)
    useEffect(() => {
        if (!typingActive || !student || settings?.status !== 'active' || !clockReady) return;
        const startedAtMs = toEpochMilliseconds(settings.startedAt);
        if (!Number.isFinite(startedAtMs) || serverNow() < startedAtMs) return;
        const roundKey = `${student.id}:${settings.startedAt}`;
        if (restoredRoundRef.current !== roundKey) return;

        let lastActivity;
        let previousSample = null;
        const sendTelemetry = (forceImmediate = false) => {
            const st = liveStatsRef.current;
            const nowMs = serverNow();
            if (nowMs < startedAtMs) return;
            // Anchor competition WPM to the shared round start so it always matches Firestore Spark rules.
            const elapsed = Math.max(0.5, (nowMs - startedAtMs) / 1000);
            const liveWpm = st.totalTyped > 0 ? calculateWPM(st.correctChars, elapsed) : 0;
            const liveAcc = st.totalTyped > 0 ? calculateAccuracy(st.correctChars, st.totalTyped) : 100;
            const liveScore = calculateFinalScore(liveWpm, liveAcc);
            setWpm(liveWpm);
            setAccuracy(liveAcc);
            setScore(liveScore);

            const { timeLeft: remSec, deadlineMs } = calculateDeadlineTimer(settings.startedAt, settings.duration, settings.endsAt, nowMs);

            // Record WPM velocity sample point
            const sec = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
            const progress = Math.min(100, Math.round(st.charIndex / Math.max(1, settings.paragraph.length) * 100));
            if (st.totalTyped > 0 && (!previousSample || sec - previousSample.time >= 3)) {
                const rollingWpm = previousSample ? calculateWPM(Math.max(0, st.correctChars - previousSample.correctChars), sec - previousSample.time) : null;
                previousSample = { time: sec, correctChars: st.correctChars };
                wpmHistoryRef.current.push({ time: sec, wpm: liveWpm, rollingWpm, progress, accuracy: liveAcc, totalTyped: st.totalTyped, mistakes: st.mistakes });
                if (wpmHistoryRef.current.length > 600) wpmHistoryRef.current.shift();
            }

            // Record Accuracy progression sample point
            if (st.totalTyped > 0 && !accuracyHistoryRef.current.some(p => p.time === sec)) {
                accuracyHistoryRef.current.push({ time: sec, accuracy: liveAcc });
                if (accuracyHistoryRef.current.length > 600) accuracyHistoryRef.current.shift();
            }

            if (liveWpm > peakWpmRef.current) peakWpmRef.current = liveWpm;

            // Refresh local stats every tick, but publish only changed typing data.
            const activity = [st.totalTyped, st.backspaceCount, st.charIndex, st.mistakes, typedTextRef.current.length].join(':');
            if (!forceImmediate && activity === lastActivity) return;
            lastActivity = activity;
            const acReport = antiCheatTrackerRef.current?.getReport(keystrokeLogRef.current, liveWpm);

            // Compact error indices for live content view (only recent 120 chars window)
            const states = charStatesRef.current;
            const previewStart = Math.max(0, st.charIndex - 120);
            const errorIndices = [];
            for (let i = previewStart; i < st.charIndex; i++) {
                if (states[i] === 'incorrect') errorIndices.push(i);
            }

            // Keep Firestore payload strictly within Spark rules allowed keys (hasOnly) so live writes never fail!
            const payload = {
                name: student.name,
                studentId: student.id,
                instituteId: student.instituteId || '',
                wpm: liveWpm,
                accuracy: liveAcc,
                score: liveScore,
                mistakes: st.mistakes,
                backspaceCount: st.backspaceCount,
                totalTyped: st.totalTyped,
                correctChars: st.correctChars,
                charIndex: st.charIndex,
                errorIndices,
                timeLeft: remSec,
                endsAt: Number.isFinite(deadlineMs) ? new Date(deadlineMs).toISOString() : (settings.endsAt || null),
                wpmHistory: wpmHistoryRef.current,
                accuracyHistory: accuracyHistoryRef.current,
                peakWpm: peakWpmRef.current,
                progress,
                roundStartedAt: settings.startedAt,
                serverVerified: false,
                finished: false,
                antiCheatRiskScore: acReport?.antiCheatRiskScore || 0,
                antiCheatSeverity: acReport?.antiCheatSeverity || 'LOW',
                antiCheatFlags: acReport?.antiCheatFlags || [],
            };

            // Save full compact local backup (including exact typedText & start time) for instant refresh/offline recovery
            try {
                localStorage.setItem(
                    getPgBackupKey(student.id, settings.startedAt),
                    JSON.stringify({
                        roundStartedAt: settings.startedAt,
                        typedText: typedTextRef.current,
                        studentStartTime: st.studentStartTime || startedAtMs,
                        joinedAt: joinedAtRef.current || new Date().toISOString(),
                        wpm: payload.wpm,
                        accuracy: payload.accuracy,
                        score: payload.score,
                        mistakes: payload.mistakes,
                        backspaceCount: payload.backspaceCount,
                        totalTyped: payload.totalTyped,
                        correctChars: payload.correctChars,
                        charIndex: payload.charIndex,
                        wpmHistory: payload.wpmHistory,
                        accuracyHistory: payload.accuracyHistory,
                        peakWpm: payload.peakWpm,
                        finished: false,
                    }),
                );
            } catch { /* ignore quota errors */ }

            broadcasterRef.current?.queue(payload, forceImmediate);
        };

        saveSnapshotNowRef.current = sendTelemetry;
        const onPageHide = () => {
            sendTelemetry(true);
            void broadcasterRef.current?.flush();
        };
        const onVisibility = () => {
            if (document.visibilityState === 'hidden') {
                sendTelemetry(true);
                void broadcasterRef.current?.flush();
            }
        };
        window.addEventListener('pagehide', onPageHide);
        document.addEventListener('visibilitychange', onVisibility);

        // Send initial presence snapshot immediately so the student shows up on /live right away.
        sendTelemetry(true);
        const interval = setInterval(() => sendTelemetry(false), 700);
        return () => {
            clearInterval(interval);
            window.removeEventListener('pagehide', onPageHide);
            document.removeEventListener('visibilitychange', onVisibility);
            // Flush latest unsaved typing before unmounting (e.g. route navigation)
            if (liveStatsRef.current.totalTyped > 0) {
                sendTelemetry(true);
                void broadcasterRef.current?.flush();
            }
            saveSnapshotNowRef.current = null;
        };
    }, [typingActive, student, settings?.status, settings?.paragraph, settings?.startedAt, settings?.duration, settings?.endsAt, serverNow, clockReady]);

    const antiCheatTrackerRef = useRef(null);

    // Snapshot final input only once when the round transitions to finished.
    const finishOnce = useEffectEvent(() => {
        if (!finished || !student || !settings?.startedAt) return;
        if (hasSubmittedFinishRef.current === settings.startedAt) return;
        hasSubmittedFinishRef.current = settings.startedAt;
        // Stop any queued in-progress snapshot from racing the final finished:true write.
        broadcasterRef.current?.cancelPending();
        const startedAtMs = toEpochMilliseconds(settings.startedAt);
        const sStart = Number.isFinite(startedAtMs) ? startedAtMs : (studentStartTime || startTime || (Date.now() - 60000));
        const elapsed = Math.min(Number(settings?.duration) || 60, Math.max(1, (serverNow() - sStart) / 1000));
        const localWpm = totalTyped > 0 ? calculateWPM(correctChars, elapsed) : 0;
        const localAcc = totalTyped > 0 ? calculateAccuracy(correctChars, totalTyped) : 100;
        const localScore = calculateFinalScore(localWpm, localAcc);
        setWpm(localWpm);
        setAccuracy(localAcc);
        setScore(localScore);

        const acReport = antiCheatTrackerRef.current?.getReport(keystrokeLogRef.current, localWpm);

        // Submit to Server-Authoritative Competition Engine with Anti-Cheat 2.0 Telemetry
        const submitResult = async () => {
            // 1. Write immediately with merge:true so Live Arena and Leaderboard reflect finish state without wiping fields
            try {
                await setDoc(doc(db, 'playground_participants', student.id), {
                    name: student.name,
                    studentId: student.id,
                    instituteId: student.instituteId || '',
                    wpm: localWpm,
                    accuracy: localAcc,
                    score: localScore,
                    mistakes,
                    backspaceCount,
                    totalTyped,
                    correctChars,
                    wpmHistory: wpmHistoryRef.current,
                    accuracyHistory: accuracyHistoryRef.current,
                    peakWpm: peakWpmRef.current,
                    progress: Math.min(100, Math.round(charIndex / (settings?.paragraph?.length || 1) * 100)),
                    roundStartedAt: settings?.startedAt || null,
                    serverVerified: false,
                    finished: true,
                    timeLeft: 0,
                    charIndex,
                    updatedAt: serverTimestamp(),
                    finishedAt: new Date().toISOString(),
                    antiCheatRiskScore: acReport?.antiCheatRiskScore || 0,
                    antiCheatSeverity: acReport?.antiCheatSeverity || 'LOW',
                    antiCheatFlags: acReport?.antiCheatFlags || [],
                }, { merge: true });
                try {
                    localStorage.setItem(
                        getPgBackupKey(student.id, settings.startedAt),
                        JSON.stringify({
                            roundStartedAt: settings.startedAt,
                            typedText: typedTextRef.current,
                            studentStartTime: sStart,
                            joinedAt: joinedAtRef.current || new Date().toISOString(),
                            wpm: localWpm,
                            accuracy: localAcc,
                            score: localScore,
                            mistakes,
                            backspaceCount,
                            totalTyped,
                            correctChars,
                            charIndex,
                            wpmHistory: wpmHistoryRef.current,
                            accuracyHistory: accuracyHistoryRef.current,
                            peakWpm: peakWpmRef.current,
                            finished: true,
                        }),
                    );
                } catch { /* ignore quota errors */ }
            } catch (writeErr) {
                console.warn('Direct participant update error:', writeErr);
                if (!usePlaygroundFunctions) return;
            }

            // 2. Also save to session_logs for student historical record
            try {
                const logId = student.id + '_' + settings.startedAt;
                await setDoc(doc(db, 'session_logs', logId), {
                    roundStartedAt: settings.startedAt,
                    studentId: student.id,
                    studentName: student.name,
                    type: 'competition',
                    wpm: localWpm,
                    accuracy: localAcc,
                    score: localScore,
                    mistakes,
                    backspaceCount,
                    totalTyped,
                    correctChars,
                    duration: Math.round(elapsed),
                    completedAt: new Date().toISOString(),
                    createdAt: new Date().toISOString(),
                });
            } catch (sErr) {
                console.warn('Session log save error:', sErr);
            }

            // 3. Server verification via Cloud Function only when Cloud Functions are enabled (Blaze plan)
            if (usePlaygroundFunctions && (settings?.roundStartedAt || import.meta.env.VITE_ENABLE_SERVER_SCORING === 'true')) {
                try {
                    const submitFn = httpsCallable(functions, 'submitPlaygroundResult');
                    const res = await submitFn({
                        studentId: student.id,
                        deviceToken,
                        roundStartedAt: settings?.roundStartedAt || null,
                        sessionId: sessionStorage.getItem("arena-session:" + student.id + ":" + settings?.roundStartedAt),
                        keystrokes: keystrokeLogRef.current,
                        clientFlags: acReport?.antiCheatFlags || [],
                        correctCharsClaim: correctChars,
                        totalTypedClaim: totalTyped,
                        mistakesClaim: mistakes,
                        backspaceCountClaim: backspaceCount,
                    });

                    if (res?.data?.verifiedResult) {
                        const v = res.data.verifiedResult;
                        setWpm(v.wpm);
                        setAccuracy(v.accuracy);
                        setScore(v.score);
                    }
                } catch (err) {
                    console.error("Could not verify Playground result:", err);
                }
            }
        };

        submitResult();
    });
    useEffect(() => {
        if (finished) finishOnce();
    }, [finished]);

    const showRankings = Boolean(student && (typingActive || finished));
    useEffect(() => {
        if (!showRankings) {
            setParticipants([]);
            return;
        }
        const unsub = onSnapshot(query(collection(db, 'playground_participants'), where('roundStartedAt', '==', settings?.startedAt ?? null)), (snap) => {
            const parts = snap.docs.map(d => ({ id: d.id, ...d.data() }))
                .sort((a, b) => (b.score || 0) - (a.score || 0))
                .map((p, i) => ({ ...p, rank: i + 1 }));
            setParticipants(parts);
        }, (err) => {
            console.warn('Playground participants snapshot error:', err.message);
        });
        return () => unsub();
    }, [showRankings, settings?.startedAt]);

    // Anti-cheat 2.0 Listeners
    useEffect(() => {
        if (!typingRef.current) return;
        antiCheatTrackerRef.current = new AntiCheatTracker();
        antiCheatTrackerRef.current.attachListeners(typingRef.current);
        return () => {
            antiCheatTrackerRef.current?.destroy();
        };
    }, [typingActive]);

    const resetTypingState = (s) => {
        const p = s?.paragraph || '';
        keystrokeLogRef.current = [];
        wpmHistoryRef.current = [];
        accuracyHistoryRef.current = [];
        peakWpmRef.current = 0;
        typedTextRef.current = '';
        joinedAtRef.current = null;
        liveStatsRef.current = {
            correctChars: 0,
            totalTyped: 0,
            mistakes: 0,
            backspaceCount: 0,
            charIndex: 0,
            studentStartTime: null,
            startTime: null,
        };
        setCharIndex(0);
        setCharStates(p.split('').map(() => 'pending'));
        setStartTime(null);
        setStudentStartTime(null);
        setTimeLeft(s?.duration || 60);
        setWpm(0); setAccuracy(100); setCorrectChars(0); setTotalTyped(0);
        setCorrectWords(0); setMistakes(0); setBackspaceCount(0); setScore(0);
        setFinished(false);
        setTypingActive(false);
    };

    // Proactive auto-scroll: keeps cursor near the upper-middle so student NEVER reaches the bottom line
    // or needs to scroll manually with the mouse while typing.
    useEffect(() => {
        if (!typingActive || !currentCharRef.current || !typingRef.current) return;
        if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = requestAnimationFrame(() => {
            const container = typingRef.current;
            const target = currentCharRef.current;
            if (!container || !target) return;
            const containerRect = container.getBoundingClientRect();
            const targetRect = target.getBoundingClientRect();
            const relativeTop = targetRect.top - containerRect.top;
            const triggerZone = container.clientHeight * 0.55;
            if (relativeTop > triggerZone || relativeTop < 16) {
                const desiredScrollTop = container.scrollTop + relativeTop - container.clientHeight * 0.3;
                container.scrollTo({ top: Math.max(0, desiredScrollTop), behavior: 'smooth' });
            }
        });
        return () => {
            if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
        };
    }, [charIndex, typingActive]);

    const handleKeyDown = useCallback((e) => {
        // Data Lock: once finished, ignore ALL keystrokes
        if (finished) { e.preventDefault(); return; }
        // Strict activation guard: never process keys or emit telemetry before official competition start
        if (!typingActive || settings?.status !== 'active' || !settings?.paragraph || !settings?.startedAt) return;
        const para = settings.paragraph;

        if (e.key === 'Tab') { e.preventDefault(); return; }

        const ts = serverNow();
        if (!clockReady || ts >= toEpochMilliseconds(settings.endsAt) || ts < toEpochMilliseconds(settings.startedAt)) return;
        if (calculateDeadlineTimer(settings.startedAt, settings.duration, settings.endsAt, ts).isExpired) {
            setTimeLeft(0);
            setTypingActive(false);
            setFinished(true);
            e.preventDefault();
            return;
        }
        const st = liveStatsRef.current;
        if (!st.studentStartTime) {
            st.studentStartTime = ts;
            setStudentStartTime(ts);
        }

        if (e.key === 'Backspace') {
            e.preventDefault();
            if (settings.backspaceEnabled === false) return;
            keystrokeLogRef.current.push({ key: 'Backspace', timestamp: ts });
            st.backspaceCount += 1;
            setBackspaceCount(st.backspaceCount);
            if (st.charIndex > 0) {
                const prevIdx = st.charIndex - 1;
                const prevCharState = charStatesRef.current[prevIdx];
                if (prevCharState === 'correct') {
                    st.correctChars = Math.max(0, st.correctChars - 1);
                    setCorrectChars(st.correctChars);
                }
                charStatesRef.current[prevIdx] = 'pending';
                typedTextRef.current = typedTextRef.current.slice(0, prevIdx);
                st.charIndex = prevIdx;
                setCharIndex(prevIdx);
            }
            return;
        }

        if (e.key.length !== 1) return;
        e.preventDefault();
        if (st.charIndex >= para.length) return;

        keystrokeLogRef.current.push({ key: e.key, timestamp: ts });

        const curIdx = st.charIndex;
        const expected = para[curIdx];
        const isCorrect = e.key === expected;

        // O(1) in-place mutation instead of cloning the whole charStates array
        charStatesRef.current[curIdx] = isCorrect ? 'correct' : 'incorrect';
        typedTextRef.current = typedTextRef.current.slice(0, curIdx) + e.key;
        st.totalTyped += 1;
        setTotalTyped(st.totalTyped);
        if (isCorrect) {
            st.correctChars += 1;
            setCorrectChars(st.correctChars);
        } else {
            st.mistakes += 1;
            setMistakes(st.mistakes);
        }

        const nextIdx = curIdx + 1;
        st.charIndex = nextIdx;
        setCharIndex(nextIdx);
        if (nextIdx >= para.length) {
            setTypingActive(false);
            setFinished(true);
        }
    }, [typingActive, finished, settings, serverNow, clockReady]);

    // ---------- DISABLED STUDENT SCREEN ----------
    if (disabledStudent) {
        return (
            <AccountDisabled
                note={disabledStudent.disableNote}
                onBack={() => setDisabledStudent(null)}
            />
        );
    }

    // ---------- LOGIN SCREEN (Showcase Split Layout with Curved Waves & Swappable Hero Photo) ----------
    if (!student) {
        const features = [
            {
                icon: <FiZap size={19} />,
                tone: 'pg-fi-purple',
                title: 'Real-time Typing Competition',
                desc: 'Test & improve your speed',
            },
            {
                icon: <FiBarChart2 size={19} />,
                tone: 'pg-fi-blue',
                title: 'Live Leaderboard & Rankings',
                desc: 'See your position in real-time',
            },
            {
                icon: <FiTarget size={19} />,
                tone: 'pg-fi-rose',
                title: 'Track Speed (WPM) & Accuracy',
                desc: 'Detailed performance analytics',
            },
            {
                icon: <FiAward size={19} />,
                tone: 'pg-fi-amber',
                title: 'Win Badges, Certificates & Rewards',
                desc: 'Earn, learn and grow',
            },
        ];

        const highlightStats = [
            { icon: <FiUsers size={20} style={{ color: '#0f52e8' }} />, value: '10,000+', label: 'Active Students' },
            { icon: <FiAward size={20} style={{ color: '#eab308' }} />, value: '500+', label: 'Competitions' },
            { icon: <FiStar size={20} style={{ color: '#f59e0b', fill: '#f59e0b' }} />, value: '95%', label: 'Student Satisfaction' },
            { icon: <FiBarChart2 size={20} style={{ color: '#0f52e8' }} />, value: '120 WPM', label: 'Top Speed' },
        ];

        return (
            <div className="pg-showcase">
                {/* Easily swappable hero background photo (replace public/playground-hero.jpg) */}
                <img
                    src={PLAYGROUND_HERO_IMAGE}
                    alt=""
                    aria-hidden="true"
                    className="pg-hero-photo"
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                />
                <div className="pg-hero-scrim" aria-hidden="true" />

                {/* Left organic white curved S-wave */}
                <svg className="pg-left-wave" viewBox="0 0 720 820" preserveAspectRatio="none" aria-hidden="true">
                    <path
                        className="pg-left-wave-back"
                        d="M0,0 L560,0 C455,175 435,360 510,560 C555,680 615,760 660,820 L0,820 Z"
                    />
                    <path
                        className="pg-left-wave-front"
                        d="M0,0 L515,0 C395,180 375,375 455,585 C500,700 545,770 585,820 L0,820 Z"
                    />
                </svg>

                {/* Bottom layered royal-blue waves */}
                <svg className="pg-bottom-wave" viewBox="0 0 1440 220" preserveAspectRatio="none" aria-hidden="true">
                    <path
                        className="pg-bottom-wave-1"
                        d="M0,115 C190,195 390,185 640,145 C920,100 1200,140 1440,55 L1440,220 L0,220 Z"
                    />
                    <path
                        className="pg-bottom-wave-2"
                        d="M0,145 C220,210 470,195 760,155 C1030,118 1260,155 1440,80 L1440,220 L0,220 Z"
                    />
                    <path
                        className="pg-bottom-wave-3"
                        d="M0,175 C260,220 560,205 860,170 C1120,140 1300,170 1440,112 L1440,220 L0,220 Z"
                    />
                </svg>

                <div className="pg-inner">
                    {/* LEFT COPY & FEATURES */}
                    <div className="pg-copy">
                        <div className="pg-live-pill">
                            <FiRadio size={15} />
                            <span>Live Typing Playground</span>
                            <span className="pg-live-dot" aria-hidden="true" />
                        </div>

                        <h1 className="pg-title">
                            Join the <span className="pg-title-accent">Typing</span>
                            <br />
                            Playground
                        </h1>

                        <p className="pg-subtitle">
                            Practice, improve your speed, and compete with students in real-time typing events.
                        </p>

                        <div className="pg-features">
                            {features.map((item) => (
                                <div key={item.title} className="pg-feature">
                                    <div className={`pg-feature-icon ${item.tone}`}>
                                        {item.icon}
                                    </div>
                                    <div className="pg-feature-text">
                                        <strong>{item.title}</strong>
                                        <span>{item.desc}</span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* RIGHT FLOATING LOGIN CARD */}
                    <div className="pg-card">
                        <div className="pg-card-brand">
                            <div className="pg-brand-mark" aria-hidden="true">Z</div>
                            <div className="pg-brand-text">
                                <strong>Z Typers</strong>
                                <span>Typing Master</span>
                            </div>
                        </div>

                        <div className="pg-card-head">
                            <h2>
                                Playground <span>Login</span>
                            </h2>
                            <p>
                                Enter your Student ID and Password to join the live typing arena.
                            </p>
                        </div>

                        {pendingQr && (
                            <div className="pg-alert pg-alert-info" role="status">
                                <span>
                                    <strong>PC QR Scanned!</strong> Log in on this phone and your computer will sign in automatically.
                                </span>
                            </div>
                        )}

                        {qrApproveStatus && (
                            <div
                                className={`pg-alert ${qrApproveStatus.state === 'error' ? 'pg-alert-error' : 'pg-alert-info'}`}
                                role="status"
                            >
                                <span>{qrApproveStatus.message}</span>
                                <button
                                    type="button"
                                    className="pg-alert-close"
                                    aria-label="Dismiss QR status"
                                    onClick={() => setQrApproveStatus(null)}
                                >
                                    <FiX size={15} />
                                </button>
                            </div>
                        )}

                        {loginError && (
                            <div className="pg-alert pg-alert-error" role="alert">
                                <FiAlertCircle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
                                <span>{loginError}</span>
                            </div>
                        )}

                        {showForgotNote && (
                            <div className="pg-alert pg-alert-info" role="status">
                                <span>
                                    Password resets are managed by your institute admin. Please contact your instructor to reset your Student ID password.
                                </span>
                                <button
                                    type="button"
                                    className="pg-alert-close"
                                    aria-label="Dismiss password help"
                                    onClick={() => setShowForgotNote(false)}
                                >
                                    <FiX size={15} />
                                </button>
                            </div>
                        )}

                        <div className="pg-form">
                            <div>
                                <label className="pg-label" htmlFor="pg-student-id">
                                    <FiUser size={14} /> Student ID
                                </label>
                                <div className="pg-input-wrap">
                                    <FiUser size={15} className="pg-input-icon" />
                                    <input
                                        id="pg-student-id"
                                        type="text"
                                        className="pg-input pg-input-mono"
                                        placeholder="e.g., ZT1234"
                                        value={studentId}
                                        autoComplete="username"
                                        onChange={e => {
                                            if (!studentId && e.target.value) prepareLogin();
                                            setStudentId(e.target.value);
                                        }}
                                        onKeyDown={e => e.key === 'Enter' && handleLogin()}
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="pg-label" htmlFor="pg-student-password">
                                    <FiLock size={14} /> Password
                                </label>
                                <div className="pg-input-wrap">
                                    <FiLock size={15} className="pg-input-icon" />
                                    <input
                                        id="pg-student-password"
                                        type={showPassword ? 'text' : 'password'}
                                        className="pg-input pg-input-pass"
                                        placeholder="Enter your password"
                                        value={password}
                                        autoComplete="current-password"
                                        onChange={e => setPassword(e.target.value)}
                                        onKeyDown={e => e.key === 'Enter' && handleLogin()}
                                    />
                                    <button
                                        type="button"
                                        className="pg-eye-btn"
                                        onClick={() => setShowPassword(v => !v)}
                                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                                    >
                                        {showPassword ? <FiEyeOff size={16} /> : <FiEye size={16} />}
                                    </button>
                                </div>
                            </div>

                            <div className="pg-form-row">
                                <label className="pg-remember">
                                    <input
                                        type="checkbox"
                                        checked={rememberMe}
                                        onChange={(e) => setRememberMe(e.target.checked)}
                                    />
                                    <span>Remember me</span>
                                </label>
                                <button
                                    type="button"
                                    className="pg-forgot-btn"
                                    onClick={() => setShowForgotNote(v => !v)}
                                >
                                    Forgot Password?
                                </button>
                            </div>

                            <button
                                type="button"
                                onClick={() => handleLogin()}
                                className="pg-submit"
                                disabled={loggingIn || !studentId || !password}
                            >
                                {loggingIn ? 'Logging in...' : <><FiLogIn size={17} /> Join Playground</>}
                            </button>
                        </div>

                        {forceLoginPrompt && (
                            <div className="pg-force-box">
                                <div className="pg-force-title">
                                    Already Logged In on Another Device
                                </div>
                                <p>
                                    Continuing will log out the session on your other device.
                                </p>
                                <div className="pg-force-actions">
                                    <button type="button" disabled={loggingIn} onClick={() => handleLogin(true)} className="btn btn-primary btn-sm" style={{ flex: 1 }}>
                                        {loggingIn ? 'Logging in...' : 'Login Here'}
                                    </button>
                                    <button type="button" onClick={() => setForceLoginPrompt(false)} className="btn btn-secondary btn-sm">
                                        Cancel
                                    </button>
                                </div>
                            </div>
                        )}

                        <div className="pg-divider">
                            <span>OR</span>
                        </div>

                        <button
                            type="button"
                            className="pg-qr-card pg-qr-trigger"
                            onClick={() => {
                                setQrState('loading');
                                setQrError('');
                                setQrModalOpen(true);
                            }}
                        >
                            <div className="pg-qr-lead-icon">
                                <FiSmartphone size={26} />
                            </div>
                            <div className="pg-qr-copy">
                                <strong>Login with QR</strong>
                                <span>Click to open QR code &amp; scan from your phone</span>
                            </div>
                            <div className="pg-qr-frame" aria-hidden="true">
                                <span className="pg-qr-corner pg-qr-tl" />
                                <span className="pg-qr-corner pg-qr-tr" />
                                <span className="pg-qr-corner pg-qr-bl" />
                                <span className="pg-qr-corner pg-qr-br" />
                                <img src="/download-qr.svg" alt="" />
                                <span className="pg-qr-center-z">Z</span>
                            </div>
                        </button>

                        <div className="pg-card-footer">
                            New here?
                            <Link to="/enroll">
                                Enroll Now <FiArrowRight size={14} />
                            </Link>
                        </div>
                    </div>

                    {/* BOTTOM-LEFT GLASS STATS BAR */}
                    <div className="pg-stats-bar">
                        {highlightStats.map((s) => (
                            <div key={s.label} className="pg-stat-item">
                                <span className="pg-stat-icon">{s.icon}</span>
                                <strong>{s.value}</strong>
                                <small>{s.label}</small>
                            </div>
                        ))}
                    </div>
                </div>

                {/* QR LOGIN POPUP MODAL */}
                {qrModalOpen && (
                    <div
                        className="pg-qr-modal-backdrop"
                        role="dialog"
                        aria-modal="true"
                        aria-label="Login with QR Code"
                        onClick={(e) => {
                            if (e.target === e.currentTarget) setQrModalOpen(false);
                        }}
                    >
                        <div className="pg-qr-modal">
                            <div className="pg-qr-modal-head">
                                <div className="pg-qr-modal-brand">
                                    <span className="pg-brand-mark is-sm" aria-hidden="true">Z</span>
                                    <div>
                                        <h3>Login with QR Code</h3>
                                        <p>Instant sign-in from your logged-in phone</p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className="pg-qr-modal-close"
                                    aria-label="Close QR popup"
                                    onClick={() => setQrModalOpen(false)}
                                >
                                    <FiX size={18} />
                                </button>
                            </div>

                            <div className="pg-qr-modal-stage">
                                <div className="pg-qr-frame-lg">
                                    <span className="pg-qr-corner pg-qr-tl" />
                                    <span className="pg-qr-corner pg-qr-tr" />
                                    <span className="pg-qr-corner pg-qr-bl" />
                                    <span className="pg-qr-corner pg-qr-br" />
                                    {qrState === 'ready' && qrDataUrl ? (
                                        <>
                                            <img src={qrDataUrl} alt="Scan this QR code from your logged-in phone" />
                                            <span className="pg-qr-center-z is-lg" aria-hidden="true">Z</span>
                                        </>
                                    ) : qrState === 'expired' || qrState === 'error' ? (
                                        <div className="pg-qr-expired-box">
                                            <p>{qrState === 'expired' ? 'QR Code Expired' : (qrError || 'QR unavailable')}</p>
                                            <button
                                                type="button"
                                                className="pg-submit is-compact"
                                                onClick={() => setQrRefreshTick((n) => n + 1)}
                                            >
                                                <FiRefreshCw size={15} /> Refresh QR
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="pg-qr-loading-box">
                                            <div className="pg-qr-spinner is-lg" />
                                            <span>Generating secure QR...</span>
                                        </div>
                                    )}
                                </div>

                                {qrState === 'ready' && (
                                    <div className="pg-qr-status-row">
                                        <span className="pg-qr-wait-pill">
                                            <span className="pg-qr-wait-dot" />
                                            Waiting for scan...
                                        </span>
                                        <span className="pg-qr-timer">
                                            Expires in {String(Math.floor(qrSecondsLeft / 60)).padStart(2, '0')}:{String(qrSecondsLeft % 60).padStart(2, '0')}
                                        </span>
                                    </div>
                                )}
                            </div>

                            <div className="pg-qr-steps">
                                <div>
                                    <span>1</span>
                                    <p>Open <strong>Z Typers</strong> on your phone while logged in with your Student ID.</p>
                                </div>
                                <div>
                                    <span>2</span>
                                    <p>Tap the <strong>Scan</strong> button in the top navbar (or open your phone camera).</p>
                                </div>
                                <div>
                                    <span>3</span>
                                    <p>Scan this QR code — your PC will <strong>log in automatically</strong>.</p>
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        );
    }

    // ---------- MAIN PLAYGROUND ----------
    const timerClass = timeLeft <= 10 ? 'danger' : timeLeft <= 30 ? 'warning' : '';
    const para = settings?.paragraph || '';
    const myRank = participants.find(p => p.id === student.id)?.rank || '-';
    const sessionWarning = sessionTimeLeft < 5 * 60 * 1000; // 5 min warning

    return (
        <div className="page-container fade-in">
            {/* QR Approval Toast Banner on Phone */}
            {qrApproveStatus && (
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '12px 16px',
                    marginBottom: '16px',
                    borderRadius: '12px',
                    background: qrApproveStatus.state === 'error' ? 'rgba(220,38,38,0.1)' : 'rgba(22,163,74,0.1)',
                    border: `1px solid ${qrApproveStatus.state === 'error' ? 'rgba(220,38,38,0.3)' : 'rgba(22,163,74,0.3)'}`,
                    color: qrApproveStatus.state === 'error' ? 'var(--accent-danger)' : '#15803d',
                    fontSize: '13.5px',
                    fontWeight: 600,
                }}>
                    {qrApproveStatus.state === 'error' ? <FiAlertCircle size={18} /> : <FiCheckCircle size={18} />}
                    <span style={{ flex: 1 }}>{qrApproveStatus.message}</span>
                    <button
                        type="button"
                        onClick={() => setQrApproveStatus(null)}
                        aria-label="Dismiss"
                        style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', display: 'flex', padding: '2px' }}
                    >
                        <FiX size={16} />
                    </button>
                </div>
            )}

            {/* Welcome & Status Bar */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                    <h1 style={{ fontFamily: 'var(--font-display)', fontSize: '22px', fontWeight: 600 }}> Welcome, {student.name}! 
                    </h1>
                    <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>ID: {student.id} • Rank: #{myRank}</p>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {/* Session Countdown */}
                    <div style={{
                        padding: '8px 16px', borderRadius: 'var(--radius-full)', fontWeight: 500, fontSize: '13px',
                        background: sessionWarning ? 'rgba(239,68,68,0.1)' : 'rgba(0,212,255,0.1)',
                        color: sessionWarning ? 'var(--accent-danger)' : 'var(--accent-primary)',
                        border: `1px solid ${sessionWarning ? 'rgba(239,68,68,0.3)' : 'rgba(0,212,255,0.3)'}`,
                        display: 'flex', alignItems: 'center', gap: '6px',
                        animation: sessionWarning ? 'pulse 1s infinite' : 'none',
                    }}>
                        <FiClock size={14} /> Session: {formatSessionTime(sessionTimeLeft)}
                    </div>
                    <span style={{
                        padding: '6px 14px', borderRadius: 'var(--radius-full)', fontWeight: 500, fontSize: '12px',
                        background: typingActive ? 'rgba(5,150,105,0.1)' : countdown ? 'rgba(245,158,11,0.1)' : 'rgba(107,114,128,0.1)',
                        color: typingActive ? 'var(--accent-success)' : countdown ? 'var(--accent-warning)' : 'var(--text-muted)',
                        border: `1px solid ${typingActive ? 'rgba(5,150,105,0.3)' : countdown ? 'rgba(245,158,11,0.3)' : 'rgba(107,114,128,0.3)'}`,
                    }}>
                        {typingActive ? 'LIVE' : countdown ? 'GET READY' : finished ? ' FINISHED' : ' WAITING FOR ADMIN'}
                    </span>
                    <button onClick={handleLogout} className="btn btn-sm btn-danger" title="Logout" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <FiLogOut size={14} /> Logout
                    </button>
                </div>
            </div>

            {/* Countdown Overlay */}
            {countdown && countdown > 0 && (
                <div style={{
                    textAlign: 'center', padding: '60px', marginBottom: '24px',
                    background: 'var(--accent-gradient-light)', borderRadius: 'var(--radius-xl)',
                    border: '2px solid rgba(37,99,235,0.2)',
                }}>
                    <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '16px' }}> Competition starts in
                    </div>
                    <div style={{
                        fontFamily: 'var(--font-display)', fontSize: '96px', fontWeight: 600,
                        background: 'var(--accent-gradient)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
                        animation: 'countUp 0.3s ease',
                    }}>
                        {countdown}
                    </div>
                    <div style={{ fontSize: '14px', color: 'var(--text-muted)', marginTop: '16px' }}> Get ready to type! 
                    </div>
                </div>
            )}

            {/* Waiting Screen */}
            {!typingActive && !countdown && !finished && settings?.status !== 'active' && (
                <div className="glass-card" style={{ textAlign: 'center', padding: '60px' }}>
                    <div style={{ fontSize: '56px', marginBottom: '16px' }}></div>
                    <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 500, marginBottom: '8px' }}> Waiting for Admin to Start...
                    </h2>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '14px' }}> The competition will begin when your admin clicks Start. Stay on this page!
                    </p>
                    <div className="live-pulse" style={{ width: '12px', height: '12px', margin: '16px auto 0' }} />
                </div>
            )}

            {/* Late-Join Status Notice (Pending / Rejected) */}
            {!typingActive && !finished && settings?.status === 'active' && (joinRequestStatus === 'pending' || joinRequestStatus === 'rejected') && (
                <div className="glass-card" style={{ textAlign: 'center', padding: '44px 24px', marginBottom: '24px' }}>
                    <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '20px', marginBottom: '8px', color: joinRequestStatus === 'rejected' ? 'var(--accent-danger)' : 'var(--accent-primary)' }}>
                        {joinRequestStatus === 'pending'
                            ? 'Waiting for Admin Approval...'
                            : 'Join Request Declined'}
                    </h2>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '14px', maxWidth: '460px', margin: '0 auto 16px' }}>
                        {joinRequestStatus === 'pending'
                            ? 'Your request to join the live competition has been sent to the admin. Once approved, typing will unlock automatically.'
                            : 'The admin declined your request to join this active round. You can wait for the next competition to begin.'}
                    </p>
                </div>
            )}

            {/* Late-Join Confirmation Popup for Student */}
            {showLateJoinPrompt && settings?.status === 'active' && !typingActive && !finished && (
                <div style={{
                    position: 'fixed', inset: 0, zIndex: 10000,
                    background: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
                }}>
                    <div className="glass-card" style={{ maxWidth: '440px', width: '100%', padding: '26px', borderRadius: '16px', textAlign: 'center', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}>
                        <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '19px', fontWeight: 600, margin: '0 0 8px' }}>
                            Live Competition Running
                        </h3>
                        <p style={{ fontSize: '13.5px', color: 'var(--text-secondary)', lineHeight: 1.6, margin: '0 0 20px' }}>
                            Typing is already in progress right now. Do you want to request admin approval to join anyway?
                        </p>
                        <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setShowLateJoinPrompt(false)}
                                disabled={sendingJoinRequest}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={handleRequestLateJoin}
                                disabled={sendingJoinRequest}
                            >
                                {sendingJoinRequest ? 'Sending...' : 'Join Anyway'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Timer & Stats */}
            {(typingActive || finished) && (
                <>
                    <div className={`timer ${timerClass}`} style={{ marginBottom: '16px', fontSize: '42px' }}>
                        {finished ? '00:00' : formatTime(timeLeft)}
                    </div>

                    <div className="live-stats" style={{ marginBottom: '16px', justifyContent: 'center' }}>
                        <div className="live-stat-item">
                            <div className="live-stat-value" style={{ color: 'var(--accent-primary)' }}>{wpm}</div>
                            <div className="live-stat-label"><FiZap size={10} /> WPM</div>
                        </div>
                        <div className="live-stat-item">
                            <div className="live-stat-value" style={{ color: accuracy >= 90 ? 'var(--accent-success)' : 'var(--accent-warning)' }}>{accuracy}%</div>
                            <div className="live-stat-label"><FiTarget size={10} /> Accuracy</div>
                        </div>
                        <div className="live-stat-item">
                            <div className="live-stat-value" style={{ color: 'var(--rank-gold)' }}>{score}</div>
                            <div className="live-stat-label"><FiAward size={10} /> Score</div>
                        </div>
                        <div className="live-stat-item">
                            <div className="live-stat-value" style={{ color: 'var(--accent-danger)' }}>{mistakes}</div>
                            <div className="live-stat-label"><FiHash size={10} /> Errors</div>
                        </div>
                        <div className="live-stat-item">
                            <div className="live-stat-value">{backspaceCount}</div>
                            <div className="live-stat-label"><FiDelete size={10} /> Backsp</div>
                        </div>
                    </div>

                    {/* High-Performance Run-Length Windowed Typing Area (O(1) keystroke, tiny DOM even for 10,000+ chars) */}
                    <div ref={typingRef} className="typing-area" tabIndex={0}
                        onKeyDown={handleKeyDown}
                        onClick={() => typingActive && typingRef.current?.focus()}
                        style={{
                            marginBottom: '24px',
                            fontFamily: settings?.typingFont || "'Inter', system-ui, -apple-system, sans-serif",
                            fontSize: `${Number(settings?.typingFontSize) || 20}px`,
                            lineHeight: 1.85,
                            overflowY: 'auto',
                        }}>
                        {(() => {
                            const states = charStatesRef.current;
                            const windowStart = Math.max(0, charIndex - 60);
                            const windowEnd = Math.min(para.length, charIndex + 140);

                            // Group past characters into minimal run-length spans (correct vs incorrect)
                            const pastRuns = [];
                            if (windowStart > 0) {
                                let runStart = 0;
                                let runState = states[0] === 'incorrect' ? 'incorrect' : 'correct';
                                for (let i = 1; i < windowStart; i++) {
                                    const s = states[i] === 'incorrect' ? 'incorrect' : 'correct';
                                    if (s !== runState) {
                                        pastRuns.push({ start: runStart, end: i, state: runState });
                                        runStart = i;
                                        runState = s;
                                    }
                                }
                                pastRuns.push({ start: runStart, end: windowStart, state: runState });
                            }

                            return (
                                <>
                                    {/* Past Completed Chunks (typically 1-20 DOM nodes instead of thousands) */}
                                    {pastRuns.map(run => (
                                        <span key={run.start} className={`char ${run.state}`}>
                                            {para.slice(run.start, run.end)}
                                        </span>
                                    ))}

                                    {/* Active Sliding Window around cursor */}
                                    {para.slice(windowStart, windowEnd).split('').map((char, relIdx) => {
                                        const absIdx = windowStart + relIdx;
                                        return (
                                            <span key={absIdx} ref={absIdx === charIndex ? currentCharRef : null}
                                                className={`char ${states[absIdx] || 'pending'} ${absIdx === charIndex && typingActive ? 'current' : ''}`}>
                                                {char}
                                            </span>
                                        );
                                    })}

                                    {/* Future Pending Chunk (1 single DOM node) */}
                                    {windowEnd < para.length && (
                                        <span className="char pending" style={{ opacity: 0.72 }}>
                                            {para.slice(windowEnd)}
                                        </span>
                                    )}
                                </>
                            );
                        })()}
                    </div>
                </>
            )}

            {/* Winner Celebration */}
            {finished && (() => {
                const isWinner = myRank === 1;
                const prize = settings?.prize || 0;
                return (
                    <div ref={resultsRef} className="glass-card" style={{
                        textAlign: 'center', padding: '40px', marginBottom: '24px',
                        border: isWinner ? '2px solid var(--rank-gold)' : '1px solid var(--bg-glass-border)',
                        background: isWinner ? 'linear-gradient(135deg, rgba(251,191,36,0.08), rgba(217,119,6,0.05))' : undefined,
                        position: 'relative', overflow: 'hidden',
                    }}>
                        {/* Confetti background for winner */}
                        {isWinner && (
                            <div style={{
                                position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, pointerEvents: 'none', opacity: 0.5,
                                background: 'repeating-linear-gradient(45deg, transparent, transparent 10px, rgba(251,191,36,0.05) 10px, rgba(251,191,36,0.05) 20px)',
                            }} />
                        )}

                        <div style={{ fontSize: isWinner ? '72px' : '48px', marginBottom: '12px', position: 'relative' }}>
                            {isWinner ? '' : myRank === 2 ? '#2' : myRank === 3 ? '#3' : ''}
                        </div>

                        <h2 style={{
                            fontFamily: 'var(--font-display)', fontSize: isWinner ? '32px' : '24px', fontWeight: 600,
                            background: isWinner ? 'linear-gradient(135deg, #fbbf24, #d97706)' : 'var(--accent-gradient)',
                            WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
                            marginBottom: '8px', position: 'relative',
                        }}>
                            {isWinner ? ` Congratulations ${student.name}! ` : `You finished #${myRank}!`}
                        </h2>

                        {isWinner && (
                            <p style={{ fontSize: '18px', fontWeight: 500, color: 'var(--rank-gold)', marginBottom: '8px', position: 'relative' }}> #1 1st Place Winner! You are the CHAMPION! #1
                            </p>
                        )}

                        <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', margin: '20px 0', flexWrap: 'wrap', position: 'relative' }}>
                            {[
                                { label: 'WPM', value: wpm, color: 'var(--accent-primary)' },
                                { label: 'Accuracy', value: `${accuracy}%`, color: 'var(--accent-success)' },
                                { label: 'Score', value: score, color: 'var(--rank-gold)' },
                                { label: 'Rank', value: `#${myRank}`, color: 'var(--accent-secondary)' },
                            ].map((s, i) => (
                                <div key={i} style={{ padding: '12px 20px', background: 'var(--bg-input)', borderRadius: 'var(--radius-md)' }}>
                                    <div style={{ fontFamily: 'var(--font-display)', fontSize: '24px', fontWeight: 600, color: s.color }}>{s.value}</div>
                                    <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>{s.label}</div>
                                </div>
                            ))}
                        </div>

                        {isWinner && prize > 0 && (
                            <div style={{
                                padding: '16px 24px', borderRadius: 'var(--radius-lg)', margin: '16px auto', maxWidth: '400px',
                                background: 'rgba(5,150,105,0.1)', border: '1px solid rgba(5,150,105,0.3)', position: 'relative',
                            }}>
                                <div style={{ fontSize: '24px', fontWeight: 600, color: '#059669', marginBottom: '4px' }}> Prize: ₹{prize}
                                </div>
                                <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0 }}> Badhai ho! Aapke account me ₹{prize} 24 se 48 hours me transfer kiye jayenge.
                                </p>
                            </div>
                        )}

                        {isWinner && prize === 0 && (
                            <p style={{ color: 'var(--text-muted)', fontSize: '14px', position: 'relative' }}> You dominated this competition! Great typing! 
                            </p>
                        )}
                    </div>
                );
            })()}

            {/* Focus Mode during Active Typing OR Live Rankings when Finished / Waiting */}
            {typingActive && !finished ? (
                <div className="glass-card" style={{
                    textAlign: 'center', padding: '24px 20px',
                    background: 'rgba(37, 99, 235, 0.05)',
                    border: '1px solid rgba(37, 99, 235, 0.2)',
                    borderRadius: 'var(--radius-lg)',
                    marginBottom: '24px' }}>
                    <div style={{
                        display: 'inline-flex', alignItems: 'center', gap: '8px',
                        fontWeight: 500, fontSize: '15px', color: 'var(--accent-primary)',
                        marginBottom: '6px' }}>
                        <span> Focus Mode Active</span>
                        <span style={{
                            fontSize: '11px', padding: '3px 10px', borderRadius: 'var(--radius-full)',
                            background: 'rgba(37, 99, 235, 0.15)', color: 'var(--accent-primary)', fontWeight: 500
                        }}> Distraction-Free
                        </span>
                    </div>
                    <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0, maxWidth: '600px', marginInline: 'auto', lineHeight: 1.6 }}> Competitor scores are hidden so you can focus 100% on your typing speed and accuracy. Live rankings and leaderboards will be revealed immediately when you finish!
                    </p>
                </div>
            ) : (
                <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
                    <div style={{
                        padding: '14px 20px', borderBottom: '1px solid var(--bg-glass-border)',
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <h3 style={{ fontFamily: 'var(--font-display)', fontWeight: 500 }}>
                            <FiRadio style={{ marginRight: '8px' }} /> Live Rankings
                        </h3>
                        {finished && <span style={{ fontSize: '11px', color: 'var(--accent-success)', fontWeight: 600 }}> Final Results</span>}
                    </div>
                    {participants.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>No participants yet</div>
                    ) : (
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>Rank</th><th>Name</th><th>WPM</th><th>Accuracy</th><th>Score</th><th>Progress</th>
                                </tr>
                            </thead>
                            <tbody>
                                {participants.map(p => (
                                    <tr key={p.id} style={{ background: p.id === student.id ? 'var(--accent-gradient-light)' : undefined }}>
                                        <td style={{
                                            fontFamily: 'var(--font-display)', fontWeight: 600,
                                            color: p.rank <= 3 ? ['var(--rank-gold)', 'var(--rank-silver)', 'var(--rank-bronze)'][p.rank - 1] : 'var(--text-muted)' }}>
                                            {p.rank <= 3 ? ['#1', '#2', '#3'][p.rank - 1] : `#${p.rank}`}
                                        </td>
                                        <td style={{ fontWeight: 600 }}>{p.name} {p.id === student.id ? '(You)' : ''}</td>
                                        <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 500, color: 'var(--accent-primary)' }}>{p.wpm || 0}</td>
                                        <td style={{
                                            fontFamily: 'var(--font-mono)',
                                            color: (p.accuracy || 0) >= 90 ? 'var(--accent-success)' : 'var(--accent-warning)' }}>{p.accuracy || 0}%</td>
                                        <td style={{ fontFamily: 'var(--font-display)', fontWeight: 600, color: 'var(--rank-gold)' }}>{p.score || 0}</td>
                                        <td>
                                            <div style={{ width: '60px', height: '6px', background: 'var(--bg-glass-border)', borderRadius: '3px' }}>
                                                <div style={{ width: `${p.progress || 0}%`, height: '100%', background: 'var(--accent-gradient)', borderRadius: '3px', transition: 'width 0.5s ease' }} />
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            )}
        </div>
    );
}
