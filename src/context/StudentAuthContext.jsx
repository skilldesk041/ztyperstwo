import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { doc, onSnapshot, deleteDoc } from 'firebase/firestore';
import { signOut } from 'firebase/auth';
import { studentDb as db, studentAuth as auth } from '../lib/firebase';

const SESSION_KEY = 'ztypers_student_session';
const SESSION_DURATION = 60 * 60 * 1000; // 1 hour

const StudentAuthContext = createContext(null);

export function StudentAuthProvider({ children }) {
    const [student, setStudent] = useState(null);
    const [deviceToken, setDeviceToken] = useState(null);
    const [loginTime, setLoginTime] = useState(null);
    const [loading, setLoading] = useState(true);

    const studentLogout = useCallback(async (cleanRemote = true) => {
        let studentIdToClean = null;
        try {
            const raw = localStorage.getItem(SESSION_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                studentIdToClean = parsed?.student?.id || null;
            }
        } catch {
            // ignore parse error
        }

        localStorage.removeItem(SESSION_KEY);
        setStudent(null);
        setDeviceToken(null);
        setLoginTime(null);
        window.dispatchEvent(new Event('ztypers-student-auth-change'));

        if (cleanRemote && studentIdToClean) {
            await deleteDoc(doc(db, 'student_sessions', studentIdToClean)).catch(() => {});
        }
        if (auth.currentUser?.isAnonymous) await signOut(auth).catch(() => {});
    }, []);

    // Load and validate student session from localStorage
    useEffect(() => {
        const checkSession = () => {
            const saved = localStorage.getItem(SESSION_KEY);
            if (saved) {
                try {
                    const parsed = JSON.parse(saved);
                    const now = Date.now();
                    const lTime = Number(parsed.loginTime) || 0;
                    const age = now - lTime;

                    if (lTime > 0 && age < SESSION_DURATION && parsed.student) {
                        setStudent(parsed.student);
                        setDeviceToken(parsed.deviceToken || null);
                        setLoginTime(lTime);
                    } else {
                        localStorage.removeItem(SESSION_KEY);
                        setStudent(null);
                        setDeviceToken(null);
                        setLoginTime(null);
                    }
                } catch {
                    localStorage.removeItem(SESSION_KEY);
                    setStudent(null);
                    setDeviceToken(null);
                    setLoginTime(null);
                }
            } else {
                setStudent(null);
                setDeviceToken(null);
                setLoginTime(null);
            }
            setLoading(false);
        };

        checkSession();
        window.addEventListener('storage', checkSession);
        window.addEventListener('ztypers-student-auth-change', checkSession);
        return () => {
            window.removeEventListener('storage', checkSession);
            window.removeEventListener('ztypers-student-auth-change', checkSession);
        };
    }, []);

    // Strict 1-hour automatic logout across the ENTIRE app (handles tab sleep & focus wake)
    useEffect(() => {
        if (!student || !loginTime) return undefined;

        const enforceExpiry = () => {
            const remaining = SESSION_DURATION - (Date.now() - loginTime);
            if (remaining <= 0) {
                studentLogout(true);
                return true;
            }
            return false;
        };

        if (enforceExpiry()) return undefined;

        const remainingMs = Math.max(0, SESSION_DURATION - (Date.now() - loginTime));
        const expiryTimer = setTimeout(() => {
            studentLogout(true);
        }, remainingMs);
        const safetyInterval = setInterval(enforceExpiry, 15_000);

        const onWake = () => {
            if (!document.hidden) enforceExpiry();
        };
        window.addEventListener('focus', onWake);
        document.addEventListener('visibilitychange', onWake);

        return () => {
            clearTimeout(expiryTimer);
            clearInterval(safetyInterval);
            window.removeEventListener('focus', onWake);
            document.removeEventListener('visibilitychange', onWake);
        };
    }, [student, loginTime, studentLogout]);

    // Listen for remote session invalidation or revocation
    useEffect(() => {
        if (!student?.id || !deviceToken) return undefined;

        const unsub = onSnapshot(doc(db, 'student_sessions', student.id), (snap) => {
            // Never log out a freshly overridden device due to a stale cached snapshot.
            if (snap.metadata?.fromCache) return;
            if (!snap.exists()) {
                studentLogout(false);
                return;
            }
            const data = snap.data();
            if (loginTime && Number(data.loginAt || 0) < Number(loginTime)) return;
            if (data.deviceToken && data.deviceToken !== deviceToken) {
                // Session superseded by another device
                studentLogout(false);
            }
        }, error => {
            if (error.code === 'permission-denied') studentLogout(false);
        });

        return () => unsub();
    }, [student?.id, deviceToken, loginTime, studentLogout]);

    const saveSession = (studentData, token) => {
        const now = Date.now();
        const payload = {
            student: studentData,
            deviceToken: token,
            loginTime: now,
        };
        localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
        setStudent(studentData);
        setDeviceToken(token);
        setLoginTime(now);
        window.dispatchEvent(new Event('ztypers-student-auth-change'));
    };

    return (
        <StudentAuthContext.Provider value={{
            student,
            deviceToken,
            loginTime,
            loading,
            isStudentAuthenticated: !!student,
            saveSession,
            studentLogout,
        }}>
            {children}
        </StudentAuthContext.Provider>
    );
}

export function useStudentAuth() {
    const ctx = useContext(StudentAuthContext);
    if (!ctx) {
        throw new Error('useStudentAuth must be used within a StudentAuthProvider');
    }
    return ctx;
}
