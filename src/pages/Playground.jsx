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
import { FiZap, FiTarget, FiClock, FiHash, FiDelete, FiAward, FiLogIn, FiRadio, FiLogOut, FiShield, FiWifiOff, FiUser, FiLock, FiEye, FiEyeOff, FiCheckCircle, FiUsers, FiBarChart2, FiArrowRight, FiAlertCircle } from 'react-icons/fi';
import AccountDisabled from './AccountDisabled';


const SESSION_DURATION = 60 * 60 * 1000; // 1 hour in ms
const SESSION_KEY = 'ztypers_student_session';
const PG_BACKUP_PREFIX = 'ztypers_pg_state_';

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
    const [studentId, setStudentId] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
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
                setStudent(profile);
                setDeviceToken(sessionToken);
                setLoginTime(timestamp);
                setSessionTimeLeft(SESSION_DURATION);
                localStorage.setItem(SESSION_KEY, JSON.stringify({ student: profile, loginTime: timestamp, deviceToken: sessionToken }));
                window.dispatchEvent(new Event('ztypers-student-auth-change'));
            } else {
                setLoginError('Login failed. Check your account status.');
            }
        } catch (err) {
            const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
            setLoginError(timedOut ? 'Connection is slow. Please retry joining.' : (err.message || 'Please try again.'));
        }
        setLoggingIn(false);
    };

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

                        // Pick whichever persisted snapshot has the most progress (prefer remote on tie)
                        const remoteTyped = typeof remoteData?.typedText === 'string' ? remoteData.typedText : '';
                        const localTyped = typeof localData?.typedText === 'string' ? localData.typedText : '';
                        const best =
                            (localData && (!remoteData || localTyped.length > remoteTyped.length))
                                ? localData
                                : remoteData;

                        const nowCheck = calculateDeadlineTimer(settings.startedAt, settings.duration, settings.endsAt, serverNow());
                        const remNow = nowCheck.timeLeft;

                        if (best) {
                            const rebuilt = rebuildFromTypedText(para, best.typedText || '');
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
    const checkpointError = useArenaCheckpoint(functions, Boolean(typingActive && clockReady && settings?.roundStartedAt && student?.id && deviceToken),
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
            const sStart = st.studentStartTime || st.startTime || startedAtMs;
            const elapsed = Math.max(0.5, (nowMs - sStart) / 1000);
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

            const payload = {
                name: student.name,
                studentId: student.id,
                instituteId: student.instituteId || '',
                typedText: typedTextRef.current,
                studentStartTime: st.studentStartTime || startedAtMs,
                joinedAt: joinedAtRef.current || new Date().toISOString(),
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

            // Save compact local backup synchronously for instant refresh/offline recovery
            try {
                localStorage.setItem(
                    getPgBackupKey(student.id, settings.startedAt),
                    JSON.stringify({
                        roundStartedAt: settings.startedAt,
                        typedText: payload.typedText,
                        studentStartTime: payload.studentStartTime,
                        joinedAt: payload.joinedAt,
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

        // Only send immediate snapshot once restoration is done & student has typed OR is genuinely entering live round
        if (typedTextRef.current.length > 0 || liveStatsRef.current.totalTyped > 0) {
            sendTelemetry(false);
        }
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
        const sStart = studentStartTime || startTime || toEpochMilliseconds(settings.startedAt) || (Date.now() - 60000);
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

    // ---------- LOGIN SCREEN (3-Column Professional Layout — Student ID & Password Only) ----------
    if (!student) {
        return (
            <div style={{
                minHeight: 'calc(100vh - 61px)',
                background: 'var(--bg-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '36px 24px 56px',
            }}>
                <div style={{
                    width: '100%',
                    maxWidth: '1160px',
                    display: 'grid',
                    gridTemplateColumns: 'minmax(0, 1.05fr) minmax(340px, 430px) minmax(0, 0.72fr)',
                    gap: '32px',
                    alignItems: 'center',
                }} className="pg-login-grid">
                    {/* LEFT COLUMN: Title + Feature Checklist */}
                    <div className="pg-login-left">
                        <div style={{
                            display: 'inline-flex', alignItems: 'center', gap: '7px',
                            padding: '6px 14px', borderRadius: '999px',
                            background: 'var(--accent-gradient-light)',
                            border: '1px solid rgba(37, 99, 235, 0.18)',
                            color: 'var(--accent-primary)', fontSize: '12.5px', fontWeight: 500,
                            marginBottom: '20px',
                        }}>
                            <FiAward size={14} /> Live Typing Playground
                        </div>

                        <h1 style={{
                            fontFamily: 'var(--font-display)',
                            fontSize: 'clamp(30px, 3.6vw, 44px)',
                            fontWeight: 600,
                            lineHeight: 1.12,
                            letterSpacing: '-0.025em',
                            color: 'var(--text-primary)',
                            margin: '0 0 14px',
                        }}>
                            Join the{' '}
                            <span style={{ color: 'var(--accent-primary)' }}>Typing Playground</span>
                        </h1>

                        <p style={{
                            color: 'var(--text-secondary)',
                            fontSize: '15px',
                            lineHeight: 1.65,
                            maxWidth: '400px',
                            margin: '0 0 24px',
                        }}>
                            Practice, test your speed, and compete with students in live typing competitions.
                        </p>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            {[
                                'Real-time Typing Competition',
                                'Live Leaderboard & Rankings',
                                'Track Speed (WPM) & Accuracy',
                                'Win Badges, Certificates & Rewards',
                            ].map((item, idx) => (
                                <div key={idx} style={{
                                    display: 'flex', alignItems: 'center', gap: '10px',
                                    fontSize: '14px', color: 'var(--text-primary)', fontWeight: 400,
                                }}>
                                    <span style={{
                                        width: '20px', height: '20px', borderRadius: '50%', flexShrink: 0,
                                        background: 'var(--accent-primary)', color: '#fff',
                                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                    }}>
                                        <FiCheckCircle size={12} />
                                    </span>
                                    <span>{item}</span>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* CENTER COLUMN: Student ID + Password Login Card */}
                    <div style={{
                        width: '100%',
                        background: 'var(--bg-secondary)',
                        border: '1px solid var(--bg-glass-border)',
                        borderRadius: '20px',
                        padding: '32px 28px',
                        boxShadow: 'var(--shadow-md)',
                    }}>
                        {/* Logo */}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', marginBottom: '16px' }}>
                            <span style={{
                                width: '38px', height: '38px', borderRadius: '10px',
                                background: 'var(--accent-primary)', color: '#fff',
                                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            }}>
                                <FiZap size={20} />
                            </span>
                            <span style={{ fontFamily: 'var(--font-display)', fontSize: '21px', fontWeight: 600, color: 'var(--text-primary)' }}>
                                Z Typers
                            </span>
                        </div>

                        <div style={{ textAlign: 'center', marginBottom: '24px' }}>
                            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '22px', fontWeight: 600, margin: 0, color: 'var(--text-primary)' }}>
                                Playground <span style={{ color: 'var(--accent-primary)' }}>Login</span>
                            </h2>
                            <p style={{ color: 'var(--text-secondary)', marginTop: '6px', fontSize: '13.5px', lineHeight: 1.5 }}>
                                Enter your Student ID and Password to join the live typing arena.
                            </p>
                        </div>

                        {loginError && (
                            <div style={{
                                display: 'flex', alignItems: 'flex-start', gap: '8px',
                                padding: '11px 13px', borderRadius: '10px', marginBottom: '16px',
                                background: 'rgba(220,38,38,0.08)', border: '1px solid rgba(220,38,38,0.28)',
                                color: 'var(--accent-danger)', fontSize: '13px', fontWeight: 500,
                            }}>
                                <FiAlertCircle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
                                <span>{loginError}</span>
                            </div>
                        )}

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                            {/* Student ID */}
                            <div>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '7px' }}>
                                    <FiUser size={14} style={{ color: 'var(--text-secondary)' }} /> Student ID
                                </label>
                                <div style={{ position: 'relative' }}>
                                    <FiUser size={15} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                                    <input
                                        type="text"
                                        className="input"
                                        placeholder="e.g., ZT1234"
                                        value={studentId}
                                        onChange={e => {
                                            if (!studentId && e.target.value) prepareLogin();
                                            setStudentId(e.target.value);
                                        }}
                                        onKeyDown={e => e.key === 'Enter' && handleLogin()}
                                        style={{ paddingLeft: '40px', height: '44px', borderRadius: '10px', fontFamily: 'var(--font-mono)' }}
                                    />
                                </div>
                            </div>

                            {/* Password */}
                            <div>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '7px' }}>
                                    <FiLock size={14} style={{ color: 'var(--text-secondary)' }} /> Password
                                </label>
                                <div style={{ position: 'relative' }}>
                                    <FiLock size={15} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                                    <input
                                        type={showPassword ? 'text' : 'password'}
                                        className="input"
                                        placeholder="Enter your password"
                                        value={password}
                                        onChange={e => setPassword(e.target.value)}
                                        onKeyDown={e => e.key === 'Enter' && handleLogin()}
                                        style={{ paddingLeft: '40px', paddingRight: '42px', height: '44px', borderRadius: '10px' }}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword(v => !v)}
                                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                                        style={{
                                            position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)',
                                            background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer',
                                            display: 'flex', padding: '4px',
                                        }}
                                    >
                                        {showPassword ? <FiEyeOff size={16} /> : <FiEye size={16} />}
                                    </button>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={() => handleLogin()}
                                className="btn btn-primary"
                                disabled={loggingIn || !studentId || !password}
                                style={{ width: '100%', height: '46px', borderRadius: '10px', fontSize: '14.5px', marginTop: '4px' }}
                            >
                                {loggingIn ? 'Logging in...' : <><FiLogIn size={16} /> Join Playground</>}
                            </button>
                        </div>

                        {/* Force Login Prompt */}
                        {forceLoginPrompt && (
                            <div style={{
                                marginTop: '16px', padding: '14px', borderRadius: '12px',
                                background: 'rgba(217,119,6,0.08)', border: '1px solid rgba(217,119,6,0.28)',
                            }}>
                                <div style={{ fontWeight: 500, fontSize: '13.5px', color: 'var(--accent-warning)', marginBottom: '6px' }}>
                                    Already Logged In on Another Device
                                </div>
                                <p style={{ fontSize: '12.5px', color: 'var(--text-secondary)', marginBottom: '12px', lineHeight: 1.5 }}>
                                    Continuing will log out the session on your other device.
                                </p>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <button type="button" disabled={loggingIn} onClick={() => handleLogin(true)} className="btn btn-primary btn-sm" style={{ flex: 1 }}>
                                        {loggingIn ? 'Logging in...' : 'Login Here'}
                                    </button>
                                    <button type="button" onClick={() => setForceLoginPrompt(false)} className="btn btn-secondary btn-sm">
                                        Cancel
                                    </button>
                                </div>
                            </div>
                        )}

                        <div style={{
                            textAlign: 'center', marginTop: '20px', paddingTop: '16px',
                            borderTop: '1px solid var(--bg-glass-border)',
                            fontSize: '13px', color: 'var(--text-secondary)',
                        }}>
                            New here?{' '}
                            <Link to="/enroll" style={{ color: 'var(--accent-primary)', textDecoration: 'none', fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                Enroll Now <FiArrowRight size={13} />
                            </Link>
                        </div>
                    </div>

                    {/* RIGHT COLUMN: 3 Clean Stat Cards */}
                    <div className="pg-login-stats" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                        {[
                            { icon: <FiUsers size={19} />, value: '10,000+', label: 'Active Students', color: 'var(--accent-primary)' },
                            { icon: <FiAward size={19} />, value: '500+', label: 'Competitions', color: 'var(--rank-gold)' },
                            { icon: <FiBarChart2 size={19} />, value: '95%', label: 'Student Satisfaction', color: 'var(--accent-success)' },
                        ].map((s, i) => (
                            <div key={i} style={{
                                display: 'flex', alignItems: 'center', gap: '14px',
                                padding: '18px 20px',
                                background: 'var(--bg-secondary)',
                                border: '1px solid var(--bg-glass-border)',
                                borderRadius: '14px',
                                boxShadow: 'var(--shadow-sm)',
                            }}>
                                <div style={{
                                    width: '42px', height: '42px', borderRadius: '10px', flexShrink: 0,
                                    background: 'var(--bg-input)', color: s.color,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                }}>
                                    {s.icon}
                                </div>
                                <div>
                                    <div style={{ fontFamily: 'var(--font-display)', fontSize: '20px', fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1.2 }}>
                                        {s.value}
                                    </div>
                                    <div style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                                        {s.label}
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                <style>{`
                    @media (max-width: 1024px) {
                        .pg-login-grid {
                            grid-template-columns: 1fr !important;
                            max-width: 440px !important;
                            gap: 24px !important;
                        }
                        .pg-login-left { text-align: center; }
                        .pg-login-left p { margin-left: auto; margin-right: auto; }
                        .pg-login-left > div:last-child { align-items: flex-start; max-width: 300px; margin: 0 auto; }
                        .pg-login-stats { display: grid !important; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)) !important; }
                    }
                `}</style>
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
