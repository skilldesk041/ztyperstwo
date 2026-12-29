import { useCompetitionClock } from '../../hooks/useCompetitionClock';
import { useState, useEffect } from 'react';
import { confirmDialog } from '../../components/ConfirmDialog';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { doc, setDoc, onSnapshot, collection, getDocs, addDoc, updateDoc, writeBatch, query, where, arrayUnion } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../lib/firebase';

const usePlaygroundFunctions = import.meta.env.MODE === 'emulator' ||
    (import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true');
import { useAuth } from '../../context/AuthContext';
import { getShuffledParagraph, getParagraphForDuration, getTargetWordsForDuration, PARAGRAPH_CATEGORIES, PARAGRAPH_LENGTHS, countWords } from '../../constants/theme';
import { calculateDeadlineTimer, calculateCountdownRemaining } from '../../lib/serverTimer';
import { FiArrowLeft, FiPlay, FiSquare, FiClock, FiDelete, FiFileText, FiUsers, FiRefreshCw, FiAward, FiRadio, FiDollarSign, FiCheck, FiX, FiLock, FiUnlock, FiPlus, FiMinus, FiZap, FiShuffle } from 'react-icons/fi';

export default function PlaygroundControl() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { userData } = useAuth();
    const [settings, setSettings] = useState(null);
    const { now: serverNow, ready: clockReady } = useCompetitionClock('playground', settings?.status);
    const [participantRecords, setParticipants] = useState([]);
    const participants = participantRecords
        .filter(participant => !settings?.roundStartedAt || participant.roundStartedAt === settings.roundStartedAt)
        .map((participant, index) => ({ ...participant, rank: index + 1 }));
    const [batches, setBatches] = useState([]);
    const [students, setStudents] = useState([]);
    const [form, setForm] = useState({
        paragraph: '',
        duration: 60,
        countdownSeconds: 10,
        backspaceEnabled: true,
        difficulty: 'medium',
        prize: 0,
        batchId: searchParams.get('batch') || '',
        typingFont: "'Inter', system-ui, -apple-system, sans-serif",
        typingFontSize: 20,
    });
    const [pendingJoinRequests, setPendingJoinRequests] = useState([]);
    const [selectedLength, setSelectedLength] = useState('any');
    const [selectedCategory, setSelectedCategory] = useState('all');
    const [selectedStudentIds, setSelectedStudentIds] = useState([]);
    const [showStudentPicker, setShowStudentPicker] = useState(false);
    const [frozenIds, setFrozenIds] = useState(new Set()); // frozen participants
    const [leaderboardFrozen, setLeaderboardFrozen] = useState(false);
    const [adminTimeLeft, setAdminTimeLeft] = useState(0);
    const [adminCountdownLeft, setAdminCountdownLeft] = useState(0);
    const [selectedAuditParticipant, setSelectedAuditParticipant] = useState(null);
    const [reviewLoading, setReviewLoading] = useState(false);
    const [studentPickerSearch, setStudentPickerSearch] = useState('');
    const [winnerDeclareMode, setWinnerDeclareMode] = useState(false);
    const [payoutDate, setPayoutDate] = useState(new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10));
    const [declareProcessing, setDeclareProcessing] = useState(false);
    const [declareMsg, setDeclareMsg] = useState('');
    const [actionLoading, setActionLoading] = useState('');
    const [actionNotice, setActionNotice] = useState(null); // { type: 'success' | 'error', text: string }

    const showActionNotice = (type, text) => {
        setActionNotice({ type, text });
        setTimeout(() => {
            setActionNotice(prev => (prev?.text === text ? null : prev));
        }, 5000);
    };

    const instituteId = userData?.instituteId || '';

    useEffect(() => {
        const unsub = onSnapshot(doc(db, 'settings', 'playground'), (snap) => {
            if (snap.exists()) {
                const data = snap.data();
                setSettings(data);
                // Keep form aligned with active competition if ongoing
                if (data.status === 'active' || data.status === 'countdown') {
                    setForm(prev => ({
                        ...prev,
                        paragraph: data.paragraph || prev.paragraph,
                        duration: data.duration || prev.duration,
                        difficulty: data.difficulty || prev.difficulty,
                        prize: data.prize || prev.prize,
                        batchId: data.batchId || prev.batchId,
                        typingFont: data.typingFont || prev.typingFont,
                        typingFontSize: data.typingFontSize || prev.typingFontSize,
                    }));
                }
            }
        });
        return () => unsub();
    }, []);

    // Authoritative competition timer for Admin (resilient to tab reload or closure)
    useEffect(() => {
        if (!clockReady || settings?.status !== 'active' || !settings?.startedAt) {
            setAdminTimeLeft(0);
            return;
        }

        const updateTime = () => {
            const { timeLeft: rem } = calculateDeadlineTimer(settings.startedAt, settings.duration, settings.endsAt, serverNow());
            setAdminTimeLeft(rem);
        };

        updateTime();
        const interval = setInterval(updateTime, 250);
        return () => clearInterval(interval);
    }, [settings?.status, settings?.startedAt, settings?.duration, settings?.endsAt, clockReady, serverNow]);

    useEffect(() => {
        if (settings?.status !== 'countdown' || !settings?.countdownStartedAt) {
            setAdminCountdownLeft(0);
            return undefined;
        }
        const updateCountdown = () => setAdminCountdownLeft(calculateCountdownRemaining(
            settings.countdownStartedAt,
            settings.countdownSeconds || 10
        ));
        updateCountdown();
        const interval = setInterval(updateCountdown, 250);
        return () => clearInterval(interval);
    }, [settings?.status, settings?.countdownStartedAt, settings?.countdownSeconds]);

    useEffect(() => {
        const unsub = onSnapshot(collection(db, 'playground_participants'), (snap) => {
            const parts = snap.docs.map(d => ({ id: d.id, ...d.data() }))
                .sort((a, b) => (b.score || 0) - (a.score || 0))
                .map((p, i) => ({ ...p, rank: i + 1 }));
            setParticipants(parts);
        });
        return () => unsub();
    }, []);

    // Real-time listener for late-join approval requests during active competition
    useEffect(() => {
        const q = query(collection(db, 'playground_join_requests'), where('status', '==', 'pending'));
        const unsub = onSnapshot(q, (snap) => {
            const reqs = snap.docs.map(d => ({ id: d.id, ...d.data() }))
                .filter(r => !settings?.roundStartedAt || !r.roundStartedAt || r.roundStartedAt === settings.roundStartedAt);
            setPendingJoinRequests(reqs);
        }, () => {});
        return () => unsub();
    }, [settings?.roundStartedAt]);

    const handleJoinRequestDecision = async (req, approve) => {
        try {
            if (approve) {
                await setDoc(doc(db, 'settings', 'playground'), {
                    selectedStudentIds: arrayUnion(req.studentId || req.id),
                    updatedAt: new Date().toISOString(),
                }, { merge: true });
            }
            await updateDoc(doc(db, 'playground_join_requests', req.id), {
                status: approve ? 'approved' : 'rejected',
                decidedAt: new Date().toISOString(),
            });
            showActionNotice(
                'success',
                approve
                    ? `Approved ${req.name || req.studentId} to join the live competition.`
                    : `Rejected ${req.name || req.studentId}'s request to join.`
            );
        } catch (err) {
            showActionNotice('error', err.message || 'Could not process join request.');
        }
    };

    useEffect(() => {
        if (!instituteId) return;
        const q1 = query(collection(db, 'batches'), where('instituteId', '==', instituteId));
        const unsub1 = onSnapshot(q1, (snap) => {
            setBatches(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        });
        const q2 = query(collection(db, 'students'), where('instituteId', '==', instituteId));
        const unsub2 = onSnapshot(q2, (snap) => {
            setStudents(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        });
        return () => { unsub1(); unsub2(); };
    }, [instituteId]);

    // Auto-select students when batch changes
    useEffect(() => {
        if (form.batchId) {
            const batch = batches.find(b => b.id === form.batchId);
            if (batch?.studentIds) {
                setSelectedStudentIds(batch.studentIds);
            }
        } else {
            setSelectedStudentIds(students.map(s => s.id));
        }
    }, [form.batchId, batches, students]);

    const updateSettings = async (data) => {
        try {
            await setDoc(doc(db, 'settings', 'playground'), data, { merge: true });
        } catch (err) {
            console.error('Error:', err);
            alert('Error updating settings');
        }
    };

    const startRound = async (delaySeconds) => {
        if (actionLoading) return;
        const label = delaySeconds > 0 ? `Start Countdown (${delaySeconds}s)` : 'Start Instantly';
        const durLabel = form.duration >= 60 ? `${Math.round(form.duration / 60)} min` : `${form.duration}s`;
        const ok = await confirmDialog(
            `Start the live competition now?\nDuration: ${durLabel} â€¢ Difficulty: ${String(form.difficulty || 'medium').toUpperCase()} â€¢ ${selectedStudentIds.length > 0 ? `${selectedStudentIds.length} selected student(s)` : 'All students'}.`,
            {
                title: label,
                confirmText: delaySeconds > 0 ? 'Start Countdown' : 'Start Now',
            }
        );
        if (!ok) return;

        setActionLoading('start');
        try {
            const paragraph = form.paragraph || getShuffledParagraph({
                difficulty: form.difficulty, length: selectedLength, category: selectedCategory,
            });
            if (usePlaygroundFunctions) {
                const start = httpsCallable(functions, 'startPlaygroundRound');
                await start({ ...form, paragraph, selectedStudentIds, delaySeconds });
            } else {
                // Direct Firestore mode (Firebase Spark free plan â€” requires admin auth per firestore.rules)
                if (!clockReady) throw new Error('Waiting for clock sync. Please retry in a moment.');
                const nowMs = Math.round(serverNow());
                const startMs = nowMs + delaySeconds * 1000;
                const durationSec = Number(form.duration) || 60;
                const startedAt = new Date(startMs).toISOString();
                const endsAt = new Date(startMs + durationSec * 1000).toISOString();
                await setDoc(doc(db, 'settings', 'playground'), {
                    paragraph,
                    duration: durationSec,
                    selectedStudentIds,
                    startedAt,
                    endsAt,
                    roundStartedAt: startedAt,
                    startDeadlineAt: new Date(startMs),
                    endDeadlineAt: new Date(startMs + durationSec * 1000),
                    status: 'active',
                    finalizedAt: null,
                    instituteId: instituteId || null,
                    countdownSeconds: delaySeconds,
                    countdownStartedAt: new Date(nowMs).toISOString(),
                    backspaceEnabled: form.backspaceEnabled !== false,
                    difficulty: typeof form.difficulty === 'string' ? form.difficulty : 'medium',
                    prize: Number.isFinite(Number(form.prize)) ? Number(form.prize) : 0,
                    batchId: typeof form.batchId === 'string' ? form.batchId : '',
                    typingFont: form.typingFont || "'Inter', system-ui, -apple-system, sans-serif",
                    typingFontSize: Number(form.typingFontSize) || 20,
                    updatedAt: new Date().toISOString(),
                }, { merge: true });
            }

            showActionNotice(
                'success',
                delaySeconds > 0
                    ? `Countdown started (${delaySeconds}s)! All students will begin together.`
                    : 'Competition started live for all eligible students!'
            );
        } catch (error) {
            showActionNotice('error', error.message || 'Could not start the competition.');
        } finally {
            setActionLoading('');
        }
    };

    const startCountdown = () => startRound(Number(form.countdownSeconds) || 10);
    const startNow = () => startRound(0);

    const stopCompetition = async () => {
        if (actionLoading) return;
        const ok = await confirmDialog(
            `Stop the live competition now? Typing will immediately pause for all ${participants.length} participant(s) and final standings will be saved.`,
            {
                title: 'Stop Competition',
                confirmText: 'Stop Competition',
                danger: true,
            }
        );
        if (!ok) return;

        setActionLoading('stop');
        try {
            await updateSettings({ status: 'ended', endedAt: new Date().toISOString() });
            // Save to competition_history for batch history
            try {
                const selectedBatch = batches.find(b => b.id === form.batchId);
                await addDoc(collection(db, 'competition_history'), {
                    batchId: form.batchId || '',
                    batchName: selectedBatch?.name || 'No Batch',
                    duration: form.duration || 60,
                    difficulty: form.difficulty || 'medium',
                    prize: form.prize || 0,
                    instituteId,
                    participants: participants.map(p => ({
                        id: p.id,
                        studentId: p.studentId || p.id,
                        name: p.name,
                        wpm: p.wpm || 0,
                        accuracy: p.accuracy || 0,
                        score: p.score || 0,
                        mistakes: p.mistakes || 0,
                        backspaceCount: p.backspaceCount || 0,
                        finished: p.finished || false,
                        wpmHistory: p.wpmHistory || [],
                        accuracyHistory: p.accuracyHistory || [],
                        peakWpm: p.peakWpm || Math.max(0, ...(p.wpmHistory || []).map(h => h.wpm || 0)),
                    })),
                    endedAt: new Date().toISOString(),
                    winnerDeclared: false,
                });
            } catch (err) {
                console.error('Error saving competition history:', err);
            }
            // Show winner declaration panel
            setWinnerDeclareMode(true);
            showActionNotice('success', 'Competition stopped! Typing is paused for all students and results are saved.');
        } catch (err) {
            showActionNotice('error', err.message || 'Could not stop the competition.');
        } finally {
            setActionLoading('');
        }
    };

    // Declare Winners with certificates, payout date, and publish to Hall of Fame
    const declareWinners = async () => {
        if (participants.length === 0) {
            setDeclareMsg('No participants to declare winners from.');
            return;
        }
        setDeclareProcessing(true);
        setDeclareMsg('');
        try {
            const sorted = [...participants].sort((a, b) => (b.score || 0) - (a.score || 0));
            const allContendersSnapshot = sorted.map((p, i) => ({
                rank: i + 1,
                name: p.name,
                studentId: p.studentId || p.id,
                wpm: p.wpm || 0,
                accuracy: p.accuracy || 0,
                score: p.score || 0,
                mistakes: p.mistakes || 0,
                backspaceCount: p.backspaceCount || 0,
                finished: p.finished || false,
                prize: i < 3 ? Math.round((form.prize || 0) * [0.5, 0.3, 0.2][i]) : 0,
            }));

            const selectedBatch = batches.find(b => b.id === form.batchId);
            const compTitle = `Live Competition â€“ ${selectedBatch?.name || 'Open'} â€“ ${new Date().toLocaleDateString('en-IN')}`;

            // Create winner docs for top 3 (or fewer)
            const podiumCount = Math.min(3, sorted.length);
            for (let i = 0; i < podiumCount; i++) {
                const p = sorted[i];
                const prizeAmount = allContendersSnapshot[i]?.prize || 0;
                const certId = `ZT-${new Date().getFullYear()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

                await addDoc(collection(db, 'winners'), {
                    competitionTitle: compTitle,
                    name: p.name,
                    studentId: p.studentId || p.id,
                    studentNameSnapshot: p.name,
                    rank: i + 1,
                    wpm: p.wpm || 0,
                    accuracy: p.accuracy || 0,
                    score: p.score || 0,
                    mistakes: p.mistakes || 0,
                    prize: prizeAmount,
                    paymentStatus: 'pending',
                    certificateId: certId,
                    certificateStatus: 'issued',
                    winnerStatus: 'published',
                    winnerPublished: true,
                    payoutDate: payoutDate,
                    difficulty: form.difficulty || 'medium',
                    duration: form.duration || 60,
                    batchId: form.batchId || '',
                    batchName: selectedBatch?.name || '',
                    totalParticipants: participants.length,
                    instituteId,
                    date: new Date().toISOString(),
                    publishedAt: new Date().toISOString(),
                    allContendersSnapshot,
                    runnerUp: sorted[1] ? { name: sorted[1].name, wpm: sorted[1].wpm, score: sorted[1].score } : null,
                    thirdPlace: sorted[2] ? { name: sorted[2].name, wpm: sorted[2].wpm, score: sorted[2].score } : null,
                });
            }

            setDeclareMsg(`Winners declared! Top ${podiumCount} champions published to Hall of Fame.`);
        } catch (err) {
            console.error('Error declaring winners:', err);
            setDeclareMsg('Error declaring winners: ' + err.message);
        }
        setDeclareProcessing(false);
    };

    const resetPlayground = async () => {
        if (actionLoading) return;
        const ok = await confirmDialog(
            'Reset Playground and clear ALL live participants from the current room? Make sure results are saved before resetting.',
            {
                title: 'Reset All',
                confirmText: 'Reset Playground',
                danger: true,
            }
        );
        if (!ok) return;

        setActionLoading('reset');
        try {
            const snap = await getDocs(collection(db, 'playground_participants'));
            if (snap.docs.length > 0) {
                const batch = writeBatch(db);
                snap.docs.forEach(d => batch.delete(d.ref));
                await batch.commit();
            }
            await updateSettings({
                status: 'waiting', paragraph: '', duration: 60, countdownSeconds: 10,
                backspaceEnabled: true, difficulty: 'medium', prize: 0, batchId: '', selectedStudentIds: [],
            });
            setForm({ paragraph: '', duration: 60, countdownSeconds: 10, backspaceEnabled: true, difficulty: 'medium', prize: 0, batchId: '' });
            setSelectedStudentIds([]);
            setWinnerDeclareMode(false);
            showActionNotice('success', 'Playground reset! Room is cleared and ready for the next round.');
        } catch (err) {
            showActionNotice('error', err.message || 'Could not reset playground.');
        } finally {
            setActionLoading('');
        }
    };

    const shuffleParagraph = (customDiff, customLen, customCat) => {
        const diff = customDiff || form.difficulty;
        const len = customLen !== undefined ? customLen : selectedLength;
        const cat = customCat !== undefined ? customCat : selectedCategory;

        // Default ('any') always generates a fresh shuffled paragraph sized to the selected duration
        const newPara = len === 'any'
            ? getParagraphForDuration({
                durationSeconds: form.duration,
                difficulty: diff,
                category: cat,
                excludeText: form.paragraph,
            })
            : getShuffledParagraph({
                difficulty: diff,
                length: len,
                category: cat,
                excludeText: form.paragraph,
            });
        setForm(prev => ({ ...prev, paragraph: newPara, difficulty: diff }));
    };

    const toggleStudentSelection = (sid) => {
        setSelectedStudentIds(prev => prev.includes(sid) ? prev.filter(s => s !== sid) : [...prev, sid]
        );
    };

    // â”€â”€ Competition controls â”€â”€
    const adjustScore = async (participantId, delta) => {
        const p = participants.find(p => p.id === participantId);
        if (!p) return;
        const newScore = Math.max(0, (p.score || 0) + delta);
        try {
            await updateDoc(doc(db, 'playground_participants', participantId), { score: newScore });
        } catch (err) { alert('Error: ' + err.message); }
    };

    const toggleFreezeParticipant = (pid) => {
        setFrozenIds(prev => {
            const next = new Set(prev);
            if (next.has(pid)) next.delete(pid); else next.add(pid);
            return next;
        });
    };

    const resetLeaderboard = async () => {
        if (!await confirmDialog('Reset ALL scores to 0? Participants stay in the room.')) return;
        for (const p of participants) {
            try { await updateDoc(doc(db, 'playground_participants', p.id), { score: 0, wpm: 0, accuracy: 0, mistakes: 0, backspaceCount: 0, finished: false }); }
            catch (err) { console.error(err); }
        }
    };
    const handleReviewAction = async (decision) => {
        if (!selectedAuditParticipant) return;
        setReviewLoading(true);
        try {
            const reviewFn = httpsCallable(functions, 'reviewParticipantAntiCheat');
            await reviewFn({
                participantId: selectedAuditParticipant.id,
                decision,
                reviewNote: `Admin ${userData?.email || 'admin'} marked ${decision}`,
            });
            setSelectedAuditParticipant(null);
        } catch (err) {
            console.error('Error reviewing participant:', err);
            alert(`Review action failed: ${err.message}`);
        } finally {
            setReviewLoading(false);
        }
    };

    const isActive = settings?.status === 'active';
    const isCountdown = settings?.status === 'countdown';
    const batchStudents = form.batchId ? students.filter(s => (batches.find(b => b.id === form.batchId)?.studentIds || []).includes(s.id)) : students;
    const filteredBatchStudents = batchStudents.filter(s => {
        const q = (studentPickerSearch || '').toLowerCase().trim();
        if (!q) return true;
        return (s.name || '').toLowerCase().includes(q) ||
               (s.studentId || s.id || '').toLowerCase().includes(q) ||
               (s.phone || '').toLowerCase().includes(q);
    });
    return (
        <div className="page-container fade-in">
            <div className="page-header">
                <h1 className="page-title"> Playground Control</h1>
                <p className="page-subtitle">Set up and control live typing for all students</p>
            </div>

            {/* Status */}
            <div className="glass-card" style={{ marginBottom: '24px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px', flexWrap: 'wrap' }}>
                    <span style={{
                        padding: '6px 16px', borderRadius: 'var(--radius-full)', fontWeight: 500, fontSize: '13px',
                        background: isActive ? 'rgba(5,150,105,0.15)' : isCountdown ? 'rgba(245,158,11,0.15)' : 'rgba(107,114,128,0.15)',
                        color: isActive ? 'var(--accent-success)' : isCountdown ? 'var(--accent-warning)' : 'var(--text-muted)',
                        border: `1px solid ${isActive ? 'rgba(5,150,105,0.3)' : isCountdown ? 'rgba(245,158,11,0.3)' : 'rgba(107,114,128,0.3)'}`,
                    }}>
                        {isActive ? 'LIVE' : isCountdown ? `COUNTDOWN ${adminCountdownLeft}` : ' WAITING'}
                    </span>
                    {isActive && (
                        <span style={{ fontSize: '14px', fontWeight: 500, color: adminTimeLeft <= 10 ? '#ef4444' : 'var(--accent-primary)', fontFamily: 'var(--font-mono)' }}> Remaining: {adminTimeLeft}s
                        </span>
                    )}
                </div>

                {actionNotice && (
                    <div role={actionNotice.type === 'error' ? 'alert' : 'status'} style={{
                        padding: '12px 16px',
                        borderRadius: '10px',
                        marginBottom: '14px',
                        fontSize: '13.5px',
                        fontWeight: 500,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        background: actionNotice.type === 'error' ? 'rgba(239,68,68,0.1)' : 'rgba(5,150,105,0.1)',
                        border: `1px solid ${actionNotice.type === 'error' ? 'rgba(239,68,68,0.3)' : 'rgba(5,150,105,0.3)'}`,
                        color: actionNotice.type === 'error' ? '#dc2626' : '#059669',
                    }}>
                        <span>{actionNotice.text}</span>
                        <button type="button" onClick={() => setActionNotice(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', display: 'flex' }}>
                            <FiX size={15} />
                        </button>
                    </div>
                )}

                <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                    {!isActive && !isCountdown && (
                        <>
                            <button onClick={startCountdown} disabled={!!actionLoading} className="btn btn-primary" style={{ padding: '10px 24px' }}>
                                <FiPlay /> {actionLoading === 'start' ? 'Starting...' : `Start Countdown (${form.countdownSeconds || 10}s)`}
                            </button>
                            <button onClick={startNow} disabled={!!actionLoading} className="btn btn-secondary" style={{ padding: '10px 20px' }}>
                                <FiZap /> {actionLoading === 'start' ? 'Starting...' : 'Start Instantly'}
                            </button>
                        </>
                    )}
                    {(isActive || isCountdown) && (
                        <button onClick={stopCompetition} disabled={!!actionLoading} className="btn btn-danger" style={{ padding: '10px 24px' }}>
                            <FiSquare /> {actionLoading === 'stop' ? 'Stopping...' : 'Stop Competition'}
                        </button>
                    )}
                    <button onClick={resetPlayground} disabled={!!actionLoading} className="btn btn-secondary">
                        <FiRefreshCw /> {actionLoading === 'reset' ? 'Resetting...' : 'Reset All'}
                    </button>
                </div>
            </div>

            {/* Settings Form */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '24px', marginBottom: '24px' }}>
                <div className="glass-card">
                    <h3 style={{ fontFamily: 'var(--font-display)', fontWeight: 500, marginBottom: '16px' }}> Competition Settings</h3>

                    {/* Batch filter */}
                    <div className="form-group">
                        <label className="input-label"> Select Batch</label>
                        <select className="input" value={form.batchId} onChange={e => {
                            setForm({ ...form, batchId: e.target.value });
                            setSelectedStudentIds([]);
                        }}>
                            <option value="">All Students (No batch filter)</option>
                            {batches.map(b => (
                                <option key={b.id} value={b.id}>{b.name} ({b.studentIds?.length || 0} students)</option>
                            ))}
                        </select>
                    </div>

                    {/* Student picker */}
                    <div className="form-group">
                        <button type="button" onClick={() => setShowStudentPicker(!showStudentPicker)} className="btn btn-sm btn-secondary" style={{ width: '100%', marginBottom: '8px' }}>
                            <FiUsers /> {selectedStudentIds.length === 0 ? 'All Students in Batch' : `${selectedStudentIds.length} Students Selected`}
                        </button>
                        {showStudentPicker && (
                            <div style={{ maxHeight: '220px', overflow: 'auto', borderRadius: 'var(--radius-md)', border: '1px solid var(--bg-glass-border)', padding: '8px' }}>
                                <input
                                    type="text" placeholder="Search by name or ID..." value={studentPickerSearch}
                                    onChange={e => setStudentPickerSearch(e.target.value)}
                                    className="input" style={{ padding: '5px 10px', fontSize: '12px', marginBottom: '8px' }}
                                />
                                <div style={{ display: 'flex', gap: '4px', marginBottom: '8px' }}>
                                    <button onClick={() => setSelectedStudentIds(filteredBatchStudents.map(s => s.id))} className="btn btn-sm btn-primary" style={{ fontSize: '11px' }}>Select All</button>
                                    <button onClick={() => setSelectedStudentIds([])} className="btn btn-sm btn-secondary" style={{ fontSize: '11px' }}>Clear</button>
                                </div>
                                {filteredBatchStudents.map(s => (
                                    <label key={s.id} style={{
                                        display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 8px', cursor: 'pointer',
                                        borderRadius: '6px', fontSize: '13px',
                                        background: selectedStudentIds.includes(s.id) ? 'rgba(0,212,255,0.08)' : 'transparent',
                                    }}>
                                        <input type="checkbox" checked={selectedStudentIds.includes(s.id)}
                                            onChange={() => toggleStudentSelection(s.id)} />
                                        <span style={{ fontWeight: 600 }}>{s.name}</span>
                                        <span style={{ color: 'var(--text-muted)', fontSize: '11px', fontFamily: 'var(--font-mono)' }}>{s.studentId || s.id}</span>
                                    </label>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Difficulty */}
                    <div className="form-group">
                        <label className="input-label"> Difficulty Level</label>
                        <div style={{ display: 'flex', gap: '8px' }}>
                            {['easy', 'medium', 'hard'].map(d => (
                                <button
                                    key={d}
                                    type="button"
                                    onClick={() => {
                                        const newPara = selectedLength === 'any'
                                            ? getParagraphForDuration({
                                                durationSeconds: form.duration,
                                                difficulty: d,
                                                category: selectedCategory,
                                                excludeText: form.paragraph,
                                            })
                                            : getShuffledParagraph({
                                                difficulty: d,
                                                length: selectedLength,
                                                category: selectedCategory,
                                                excludeText: form.paragraph,
                                            });
                                        setForm(prev => ({ ...prev, difficulty: d, paragraph: newPara }));
                                    }}
                                    className={`btn ${form.difficulty === d ? 'btn-primary' : 'btn-secondary'}`}
                                    style={{ flex: 1, textTransform: 'capitalize', fontSize: '13px' }}>
                                    {d}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="form-group">
                        <label className="input-label"><FiClock style={{ marginRight: '4px' }} /> Duration</label>
                        <select
                            className="input"
                            value={form.duration}
                            onChange={e => {
                                const newDur = parseInt(e.target.value);
                                const autoPara = getParagraphForDuration({
                                    durationSeconds: newDur,
                                    difficulty: form.difficulty,
                                    category: selectedCategory,
                                    excludeText: form.paragraph,
                                });
                                setForm(prev => ({ ...prev, duration: newDur, paragraph: autoPara }));
                            }}
                        >
                            <option value={15}>15 seconds (~35w)</option>
                            <option value={30}>30 seconds (~55w)</option>
                            <option value={60}>1 minute (~100w)</option>
                            <option value={120}>2 minutes (~170w)</option>
                            <option value={300}>5 minutes (~425w)</option>
                            <option value={600}>10 minutes (~850w)</option>
                            <option value={900}>15 minutes (~1275w)</option>
                            <option value={1800}>30 minutes (~2550w)</option>
                        </select>
                    </div>
                    <div className="form-group">
                        <label className="input-label"> Countdown</label>
                        <select className="input" value={form.countdownSeconds} onChange={e => setForm({ ...form, countdownSeconds: parseInt(e.target.value) })}>
                            <option value={3}>3 seconds</option>
                            <option value={5}>5 seconds</option>
                            <option value={10}>10 seconds</option>
                            <option value={15}>15 seconds</option>
                            <option value={30}>30 seconds</option>
                        </select>
                    </div>
                    <div className="form-group">
                        <label className="input-label"><FiDollarSign style={{ marginRight: '4px' }} /> Prize Amount (â‚¹)</label>
                        <input type="number" className="input" placeholder="e.g., 500 (0 = no prize)" value={form.prize} onChange={e => setForm({ ...form, prize: parseInt(e.target.value) || 0 })} />
                    </div>
                    <div className="form-group">
                        <label className="input-label"><FiDelete style={{ marginRight: '4px' }} /> Backspace</label>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <button className={`toggle-switch ${form.backspaceEnabled ? 'active' : ''}`}
                                onClick={() => setForm({ ...form, backspaceEnabled: !form.backspaceEnabled })}>
                                <div className="toggle-knob" />
                            </button>
                            <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                                {form.backspaceEnabled ? 'Allowed' : 'Disabled'}
                            </span>
                        </div>
                    </div>

                    <div className="form-group">
                        <label className="input-label">Typing Content Font</label>
                        <select
                            className="input"
                            value={form.typingFont || "'Inter', system-ui, -apple-system, sans-serif"}
                            onChange={e => {
                                const font = e.target.value;
                                setForm(prev => ({ ...prev, typingFont: font }));
                                updateSettings({ typingFont: font, updatedAt: new Date().toISOString() });
                            }}
                        >
                            <option value="'Inter', system-ui, -apple-system, sans-serif">Inter (Clean Sans)</option>
                            <option value="'Roboto', 'Segoe UI', Arial, sans-serif">Roboto (Modern Sans)</option>
                            <option value="'Poppins', system-ui, sans-serif">Poppins (Smooth)</option>
                            <option value="Georgia, 'Times New Roman', serif">Georgia (Classic Serif)</option>
                            <option value="'JetBrains Mono', ui-monospace, monospace">JetBrains Mono (Code)</option>
                            <option value="'Courier New', Courier, monospace">Courier New (Typewriter)</option>
                        </select>
                    </div>

                    <div className="form-group">
                        <label className="input-label">Typing Font Size</label>
                        <select
                            className="input"
                            value={form.typingFontSize || 20}
                            onChange={e => {
                                const sz = Number(e.target.value) || 20;
                                setForm(prev => ({ ...prev, typingFontSize: sz }));
                                updateSettings({ typingFontSize: sz, updatedAt: new Date().toISOString() });
                            }}
                        >
                            {[16, 18, 20, 22, 24, 26].map(sz => (
                                <option key={sz} value={sz}>{sz}px</option>
                            ))}
                        </select>
                    </div>
                </div>

                <div className="glass-card" style={{ display: 'flex', flexDirection: 'column' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
                        <h3 style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '17px', margin: 0 }}>Match Paragraph</h3>
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                onClick={() => {
                                    const autoPara = getParagraphForDuration({
                                        durationSeconds: form.duration,
                                        difficulty: form.difficulty,
                                        category: selectedCategory,
                                        excludeText: form.paragraph,
                                    });
                                    setForm(prev => ({ ...prev, paragraph: autoPara }));
                                }}
                                className="btn btn-sm btn-secondary"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 12px' }}
                            >
                                <FiClock size={13} /> Match Duration (~{getTargetWordsForDuration(form.duration)}w)
                            </button>
                            <button
                                type="button" onClick={() => shuffleParagraph()}
                                className="btn btn-sm btn-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 14px', fontWeight: 600 }}
                            >
                                <FiShuffle size={13} /> Shuffle New
                            </button>
                        </div>
                    </div>

                    {/* Topic / Category Filter */}
                    <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap' }}>
                        <label style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)' }}>Topic:</label>
                        <select
                            className="input" style={{ flex: 1, minWidth: '160px', padding: '6px 10px', fontSize: '12px' }}
                            value={selectedCategory}
                            onChange={e => {
                                const newCat = e.target.value;
                                setSelectedCategory(newCat);
                                shuffleParagraph(undefined, undefined, newCat);
                            }}
                        >
                            {PARAGRAPH_CATEGORIES.map(c => (
                                <option key={c.id} value={c.id}>{c.label}</option>
                            ))}
                        </select>
                    </div>

                    {/* Length Range Selector */}
                    <div style={{ marginBottom: '12px' }}>
                        <div style={{ fontSize: '11px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '6px' }}>LENGTH TARGET</div>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {PARAGRAPH_LENGTHS.map(l => (
                                <button
                                    key={l.id}
                                    type="button" onClick={() => {
                                        setSelectedLength(l.id);
                                        shuffleParagraph(undefined, l.id, undefined);
                                    }}
                                    className={`btn btn-sm ${selectedLength === l.id ? 'btn-primary' : 'btn-secondary'}`}
                                    style={{ fontSize: '11px', padding: '4px 10px' }}
                                >
                                    {l.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Paragraph Textarea */}
                    <textarea
                        className="input" value={form.paragraph}
                        onChange={e => setForm({ ...form, paragraph: e.target.value })}
                        placeholder={`Click  Shuffle New or type a custom paragraph...`}
                        style={{ minHeight: '160px', flex: 1, lineHeight: 1.7, fontSize: `${Math.min(22, Number(form.typingFontSize) || 16)}px`, fontFamily: form.typingFont || "'Inter', system-ui, -apple-system, sans-serif" }}
                    />

                    {/* Live Word & Character Counter Footer */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px', fontSize: '12px', color: 'var(--text-muted)', flexWrap: 'wrap', gap: '8px' }}>
                        <span>
                            <strong>{countWords(form.paragraph)}</strong> words â€¢ <strong>{form.paragraph ? form.paragraph.length : 0}</strong> characters
                        </span>
                        <span style={{ fontSize: '11.5px', color: countWords(form.paragraph) >= getTargetWordsForDuration(form.duration) * 0.85 ? 'var(--accent-success)' : 'var(--text-muted)' }}>
                            Target for {form.duration >= 60 ? `${Math.round(form.duration / 60)} min` : `${form.duration}s`}: ~{getTargetWordsForDuration(form.duration)} words
                        </span>
                    </div>
                </div>
            </div>

            {/* Live Late-Join Approval Popup */}
            {pendingJoinRequests.length > 0 && (
                <div style={{
                    position: 'fixed', inset: 0, zIndex: 10000,
                    background: 'rgba(15, 23, 42, 0.58)', backdropFilter: 'blur(4px)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
                }}>
                    <div className="glass-card" style={{ maxWidth: '460px', width: '100%', padding: '24px', borderRadius: '16px', boxShadow: '0 20px 45px rgba(0,0,0,0.22)' }}>
                        <h3 style={{ margin: '0 0 6px', fontSize: '18px', fontWeight: 600 }}>
                            Live Join Request ({pendingJoinRequests.length})
                        </h3>
                        <p style={{ margin: '0 0 16px', fontSize: '13px', color: 'var(--text-secondary)' }}>
                            Student(s) tried to log in while the competition is live. Approve or reject access:
                        </p>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '280px', overflowY: 'auto' }}>
                            {pendingJoinRequests.map(req => (
                                <div key={req.id} style={{
                                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px',
                                    padding: '12px', borderRadius: '10px', background: 'var(--bg-input)',
                                    border: '1px solid var(--bg-glass-border)',
                                }}>
                                    <div style={{ minWidth: 0 }}>
                                        <div style={{ fontWeight: 600, fontSize: '14px' }}>{req.name || 'Student'}</div>
                                        <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                                            ID: {req.studentId || req.id}
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                                        <button type="button" onClick={() => handleJoinRequestDecision(req, true)} className="btn btn-sm btn-primary" style={{ background: '#059669', borderColor: '#059669' }}>
                                            <FiCheck size={13} /> Approve
                                        </button>
                                        <button type="button" onClick={() => handleJoinRequestDecision(req, false)} className="btn btn-sm btn-danger">
                                            <FiX size={13} /> Reject
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {/* Audit Modal */}
            {selectedAuditParticipant && (
                <div style={{
                    position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, padding: '20px' }}>
                    <div className="glass-card" style={{ maxWidth: '560px', width: '100%', padding: '28px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                            <h3 style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '20px' }}> Anti-Cheat Security Audit
                            </h3>
                            <button onClick={() => setSelectedAuditParticipant(null)} className="btn btn-sm btn-secondary"><FiX /></button>
                        </div>

                        <div style={{ marginBottom: '16px', display: 'flex', gap: '16px' }}>
                            <div>
                                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Student</div>
                                <div style={{ fontWeight: 500 }}>{selectedAuditParticipant.name}</div>
                            </div>
                            <div>
                                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Risk Score</div>
                                <div style={{
                                    fontWeight: 600, fontFamily: 'var(--font-mono)', fontSize: '18px',
                                    color: (selectedAuditParticipant.antiCheatRiskScore || 0) >= 50 ? '#ef4444' : '#10b981' }}>
                                    {selectedAuditParticipant.antiCheatRiskScore || 0}/100 ({selectedAuditParticipant.antiCheatSeverity || 'LOW'})
                                </div>
                            </div>
                            <div>
                                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Review Status</div>
                                <div style={{ fontWeight: 500, textTransform: 'capitalize' }}>
                                    {selectedAuditParticipant.reviewStatus || 'auto_cleared'}
                                </div>
                            </div>
                        </div>

                        <div style={{ marginBottom: '20px' }}>
                            <h4 style={{ fontSize: '13px', fontWeight: 500, marginBottom: '8px' }}>Flagged Events:</h4>
                            {(!selectedAuditParticipant.antiCheatFlags || selectedAuditParticipant.antiCheatFlags.length === 0) ? (
                                <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>No behavioral anomalies or flags recorded.</p>
                            ) : (
                                <div style={{ maxHeight: '180px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                    {selectedAuditParticipant.antiCheatFlags.map((flag, i) => (
                                        <div key={i} style={{
                                            padding: '8px 12px', borderRadius: '6px', fontSize: '12px',
                                            background: flag.severity === 'CRITICAL' || flag.severity === 'HIGH' ? 'rgba(239,68,68,0.1)' : 'rgba(245,158,11,0.1)',
                                            border: `1px solid ${flag.severity === 'CRITICAL' || flag.severity === 'HIGH' ? 'rgba(239,68,68,0.3)' : 'rgba(245,158,11,0.3)'}` }}>
                                            <div style={{ fontWeight: 500, display: 'flex', justifyContent: 'space-between' }}>
                                                <span> {flag.type}</span>
                                                <span style={{ fontSize: '10px' }}>{flag.severity}</span>
                                            </div>
                                            <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>{flag.details}</div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                            <button
                                disabled={reviewLoading}
                                onClick={() => handleReviewAction('verified')}
                                className="btn btn-sm btn-primary" style={{ background: 'var(--accent-success)' }}>
                                <FiCheck style={{ marginRight: '4px' }} /> Verify & Clear
                            </button>
                            <button
                                disabled={reviewLoading}
                                onClick={() => handleReviewAction('disqualified')}
                                className="btn btn-sm" style={{ background: '#dc2626', color: '#fff' }}>
                                <FiX style={{ marginRight: '4px' }} /> Disqualify
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Active Students (connected to playground) */}
            <div className="glass-card" style={{ marginBottom: '24px' }}>
                <div style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                    <h3 style={{ fontFamily: 'var(--font-display)', fontWeight: 500 }}> Active Students in Playground
                    </h3>
                    <span style={{
                        padding: '4px 12px', borderRadius: 'var(--radius-full)', fontSize: '12px', fontWeight: 500,
                        background: participants.length > 0 ? 'rgba(5,150,105,0.1)' : 'rgba(107,114,128,0.1)',
                        color: participants.length > 0 ? 'var(--accent-success)' : 'var(--text-muted)',
                        border: `1px solid ${participants.length > 0 ? 'rgba(5,150,105,0.3)' : 'rgba(107,114,128,0.3)'}`,
                    }}>
                        {participants.length} online
                    </span>
                </div>
                {participants.length === 0 ? (
                    <p style={{ color: 'var(--text-muted)', fontSize: '13px' }}>No students are currently active in the playground.</p>
                ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                        {participants.map(p => (
                            <div key={p.id} style={{
                                display: 'flex', alignItems: 'center', gap: '10px',
                                padding: '8px 16px', borderRadius: 'var(--radius-full)',
                                background: 'var(--bg-input)', border: '1px solid var(--bg-glass-border)',
                            }}>
                                <div style={{
                                    width: '28px', height: '28px', borderRadius: '50%',
                                    background: 'var(--accent-gradient)', display: 'flex',
                                    alignItems: 'center', justifyContent: 'center',
                                    fontSize: '12px', fontWeight: 600, color: '#fff', flexShrink: 0,
                                }}>
                                    {(p.name || '?')[0].toUpperCase()}
                                </div>
                                <div>
                                    <div style={{ fontWeight: 500, fontSize: '13px' }}>{p.name}</div>
                                    <div style={{ fontSize: '10px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{p.studentId || p.id}</div>
                                </div>
                                {p.finished && (
                                    <span style={{ fontSize: '10px', color: 'var(--accent-success)', fontWeight: 500 }}></span>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Live Rankings & Anti-Cheat Audit */}
            <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
                <div style={{
                    padding: '16px 24px', borderBottom: '1px solid var(--bg-glass-border)',
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                    <h3 style={{ fontFamily: 'var(--font-display)', fontWeight: 500 }}>
                        <FiRadio style={{ marginRight: '8px' }} /> Live Rankings & Security Audit
                        {isActive && <span style={{ fontSize: '12px', color: 'var(--accent-success)', fontWeight: 600, marginLeft: '10px' }}>Live</span>}
                    </h3>
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                            onClick={() => setLeaderboardFrozen(f => !f)}
                            className={`btn btn-sm ${leaderboardFrozen ? 'btn-primary' : 'btn-secondary'}`}
                            title={leaderboardFrozen ? 'Unfreeze leaderboard' : 'Freeze leaderboard display'}>
                            {leaderboardFrozen ? <FiLock size={13} /> : <FiUnlock size={13} />} {leaderboardFrozen ? 'Frozen' : 'Freeze'}
                        </button>
                        <button onClick={resetLeaderboard} className="btn btn-sm" style={{ background: 'rgba(239,68,68,0.1)', color: '#ef4444', border: '1px solid rgba(239,68,68,0.3)' }}>
                            <FiRefreshCw size={13} /> Reset Scores
                        </button>
                    </div>
                </div>
                {participants.length === 0 ? (
                    <div className="empty-state" style={{ padding: '40px' }}>
                        <div className="empty-state-icon"></div>
                        <div className="empty-state-title">No participants yet</div>
                    </div>
                ) : (
                    <div style={{ overflowX: 'auto' }}>
                        <table className="data-table">
                            <thead>
                                <tr><th>Rank</th><th>Name</th><th>WPM</th><th>Score</th><th>Security</th><th>Actions</th></tr>
                            </thead>
                            <tbody>
                                {participants.map(p => (
                                    <tr key={p.id} style={{ opacity: p.disqualified ? 0.5 : 1 }}>
                                        <td style={{ fontWeight: 600 }}>{p.rank}</td>
                                        <td>{p.name} {p.disqualified && <span style={{ color: '#ef4444' }}>(DQ)</span>}</td>
                                        <td style={{ fontFamily: 'var(--font-mono)' }}>{p.wpm}</td>
                                        <td style={{ fontWeight: 500, color: 'var(--rank-gold)' }}>{p.score}</td>
                                        <td>
                                            <button onClick={() => setSelectedAuditParticipant(p)} className="btn btn-sm" style={{ background: (p.antiCheatRiskScore || 0) > 40 ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.1)', color: (p.antiCheatRiskScore || 0) > 40 ? '#ef4444' : '#10b981' }}>
                                                {p.antiCheatSeverity || 'Low'} ({p.antiCheatRiskScore || 0})
                                            </button>
                                        </td>
                                        <td>
                                            <button onClick={() => adjustScore(p.id, 10)} className="btn btn-sm"><FiPlus /></button>
                                            <button onClick={() => adjustScore(p.id, -10)} className="btn btn-sm"><FiMinus /></button>
                                            <button onClick={() => toggleFreezeParticipant(p.id)} className="btn btn-sm">
                                                {frozenIds.has(p.id) ? <FiLock /> : <FiUnlock />}
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* â•â•â•â•â•â• Winner Declaration Panel (shown after competition ends) â•â•â•â•â•â• */}
            {(settings?.status === 'ended' || winnerDeclareMode) && participants.length > 0 && (
                <div className="glass-card" style={{ marginTop: '24px', border: '2px solid rgba(251,191,36,0.3)', background: 'linear-gradient(180deg, rgba(251,191,36,0.04) 0%, transparent 100%)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
                        <h3 style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '18px', display: 'flex', alignItems: 'center', gap: '10px' }}> Winner Declaration Panel
                            <span style={{ padding: '4px 12px', borderRadius: 'var(--radius-full)', fontSize: '11px', fontWeight: 500, background: 'rgba(245,158,11,0.15)', color: '#f59e0b', border: '1px solid rgba(245,158,11,0.3)' }}> Competition Ended
                            </span>
                        </h3>
                        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                            <label style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-secondary)' }}> Payout Date:</label>
                            <input
                                type="date" value={payoutDate}
                                onChange={e => setPayoutDate(e.target.value)}
                                className="glass-input" style={{ padding: '8px 14px', fontSize: '13px', width: '170px' }}
                            />
                        </div>
                    </div>

                    {declareMsg && (
                        <div style={{
                            padding: '12px 18px', borderRadius: 'var(--radius-md)', marginBottom: '16px', fontSize: '14px', fontWeight: 500,
                            background: declareMsg.startsWith('') ? 'rgba(16,185,129,0.1)' : 'rgba(239,68,68,0.1)',
                            color: declareMsg.startsWith('') ? '#10b981' : '#ef4444',
                            border: `1px solid ${declareMsg.startsWith('') ? 'rgba(16,185,129,0.3)' : 'rgba(239,68,68,0.3)'}`,
                        }}>
                            {declareMsg}
                        </div>
                    )}

                    {/* Final Standings Table */}
                    <div style={{ overflowX: 'auto', marginBottom: '20px' }}>
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>Rank</th>
                                    <th>Student</th>
                                    <th>WPM</th>
                                    <th>Accuracy</th>
                                    <th>Score</th>
                                    <th>Mistakes</th>
                                    <th>Prize (â‚¹)</th>
                                    <th>Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {[...participants].sort((a, b) => (b.score || 0) - (a.score || 0)).map((p, i) => {
                                    const prizeAmount = i < 3 ? Math.round((form.prize || 0) * [0.5, 0.3, 0.2][i]) : 0;
                                    return (
                                        <tr key={p.id} style={{ background: i < 3 ? `rgba(251,191,36,${0.08 - i * 0.02})` : 'transparent' }}>
                                            <td style={{ fontWeight: 600, fontSize: '16px' }}>
                                                {i === 0 ? '#1' : i === 1 ? '#2' : i === 2 ? '#3' : `#${i + 1}`}
                                            </td>
                                            <td>
                                                <div style={{ fontWeight: 500 }}>{p.name}</div>
                                                <div style={{ fontSize: '10px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{p.studentId || p.id}</div>
                                            </td>
                                            <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 500, color: 'var(--accent-primary)' }}>{p.wpm || 0}</td>
                                            <td style={{ fontFamily: 'var(--font-mono)' }}>{p.accuracy || 0}%</td>
                                            <td style={{ fontWeight: 600, color: 'var(--rank-gold)' }}>{p.score || 0}</td>
                                            <td style={{ fontFamily: 'var(--font-mono)', color: '#ef4444' }}>{p.mistakes || 0}</td>
                                            <td style={{ fontWeight: 600, color: prizeAmount > 0 ? 'var(--accent-success)' : 'var(--text-muted)' }}>
                                                {prizeAmount > 0 ? `â‚¹${prizeAmount}` : 'â€”'}
                                            </td>
                                            <td>
                                                <span style={{
                                                    padding: '3px 10px', borderRadius: 'var(--radius-full)', fontSize: '11px', fontWeight: 500,
                                                    background: p.finished ? 'rgba(16,185,129,0.1)' : 'rgba(245,158,11,0.1)',
                                                    color: p.finished ? '#10b981' : '#f59e0b',
                                                }}>
                                                    {p.finished ? 'Done' : ' Pending'}
                                                </span>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Action Buttons */}
                    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', justifyContent: 'center' }}>
                        <button
                            onClick={declareWinners}
                            disabled={declareProcessing || declareMsg.startsWith('')}
                            className="btn btn-primary" style={{
                                padding: '12px 32px', fontSize: '15px', fontWeight: 600,
                                background: declareMsg.startsWith('') ? 'var(--accent-success)' : 'var(--accent-gradient)',
                                opacity: declareProcessing ? 0.6 : 1,
                            }}
                        >
                            {declareProcessing ? ' Publishing...' : declareMsg.startsWith('') ? 'Published!' : ' Declare Winners & Publish to Hall of Fame'}
                        </button>
                        <button
                            onClick={() => { setWinnerDeclareMode(false); setDeclareMsg(''); resetPlayground(); }}
                            className="btn btn-secondary" style={{ padding: '12px 24px' }}
                        >
                            <FiRefreshCw /> Reset & New Match
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
