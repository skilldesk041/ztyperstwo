import { useArenaCheckpoint } from '../hooks/useArenaCheckpoint';
import { useState, useEffect, useRef, useCallback, useEffectEvent } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { doc, setDoc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { calculateWPM, calculateAccuracy, calculateFinalScore, formatTime } from '../lib/ranking';
import { blockCopyPaste, detectTabSwitch } from '../lib/antiCheat';
import { useCompetitionClock } from '../hooks/useCompetitionClock';
import { toEpochMilliseconds } from '../lib/serverTimer';
import { FiZap, FiTarget, FiClock, FiAward, FiAlertTriangle } from 'react-icons/fi';

export default function Compete() {
    const { compId } = useParams();
    const { user } = useAuth();
    const navigate = useNavigate();
    const inputRef = useRef(null);
    const typingAreaRef = useRef(null);

    // Competition state
    const [competition, setCompetition] = useState(null);
    const { now, ready } = useCompetitionClock(compId, competition?.status);
    const [paragraph, setParagraph] = useState('');
    const [status, setStatus] = useState('loading'); // loading, waiting, countdown, active, finished

    // Typing state
    const [charIndex, setCharIndex] = useState(0);
    const [charStates, setCharStates] = useState([]); // 'correct' | 'incorrect' | 'pending'
    const parsedStart = toEpochMilliseconds(competition?.startTime);
    const startTime = Number.isFinite(parsedStart) ? parsedStart : null;
    const [timeLeft, setTimeLeft] = useState(0);
    const [duration, setDuration] = useState(60);

    // Stats
    const [correctChars, setCorrectChars] = useState(0);
    const [totalTyped, setTotalTyped] = useState(0);
    const [mistakes, setMistakes] = useState(0);
    const [backspaceCount, setBackspaceCount] = useState(0);

    // Logging
    const [keystrokeLog, setKeystrokeLog] = useState([]);
    const checkpointError = useArenaCheckpoint(functions, Boolean(status === 'active' && ready && user && competition?.eventId),
        { competitionId: compId }, keystrokeLog);
    useEffect(() => {
        if (checkpointError) console.error("Checkpoint rejected:", checkpointError);
    }, [checkpointError]);
    const [tabSwitches, setTabSwitches] = useState(0);
    const [countdown, setCountdown] = useState(3);
    const submittedRef = useRef(false);
    const [submission, setSubmission] = useState(null);

    // Load competition data
    useEffect(() => {
        if (!compId) return;
        let loadedPassage;
        const unsub = onSnapshot(doc(db, 'competitions', compId), (snap) => {
            if (snap.exists()) {
                const data = snap.data();
                setCompetition(data);
                const passage = typeof data.paragraph === 'string' ? data.paragraph : '';
                if (loadedPassage !== passage) {
                    loadedPassage = passage;
                    setParagraph(passage);
                    setCharStates(passage.split('').map(() => 'pending'));
                }
                setDuration(Number(data.duration) > 0 ? Number(data.duration) : 60);
            }
        });
        return () => unsub();
    }, [compId]);

    // Anti-cheat
    useEffect(() => {
        const cleanupPaste = typingAreaRef.current ? blockCopyPaste(typingAreaRef.current) : null;
        const cleanupTab = detectTabSwitch(
            () => setTabSwitches(prev => prev + 1),
            null
        );
        return () => {
            cleanupPaste?.();
            cleanupTab?.();
        };
    }, []);

    const storedDeadline = toEpochMilliseconds(competition?.endsAt);
    const deadline = Number.isFinite(storedDeadline) ? storedDeadline : startTime === null ? null : startTime + duration * 1000;
    useEffect(() => {
        if (!competition) return;
        const tick = () => {
            if (competition.status === 'ended' || competition.status === 'completed') {
                setStatus('finished');
                setTimeLeft(0);
                return;
            }
            if (!ready || competition.status !== 'active' || deadline === null || !paragraph) {
                setStatus('waiting');
                return;
            }
            const timestamp = now();
            setTimeLeft(Math.max(0, Math.ceil((deadline - timestamp) / 1000)));
            setCountdown(Math.max(0, Math.ceil((startTime - timestamp) / 1000)));
            setStatus(previous => {
                if (previous === 'finished' || timestamp >= deadline) return 'finished';
                return timestamp < startTime ? 'countdown' : 'active';
            });
        };
        tick();
        const interval = setInterval(tick, 100);
        return () => clearInterval(interval);
    }, [competition, ready, deadline, paragraph, startTime, now]);

    const elapsedSeconds = Math.max(0.1, duration - timeLeft);
    const wpm = calculateWPM(correctChars, elapsedSeconds);
    const accuracy = calculateAccuracy(correctChars, totalTyped);
    const score = calculateFinalScore(wpm, accuracy);

    const pushLiveData = useEffectEvent(async () => {
        if (!user || !compId || deadline === null || now() >= deadline) return;
        try {
            await setDoc(doc(db, 'competitions', compId, 'participants', user.uid), {
                name: user.displayName || 'Anonymous',
                wpm,
                accuracy,
                score,
                totalKeystrokes: totalTyped,
                mistakes,
                backspaceCount,
                tabSwitches,
                lastUpdate: serverTimestamp(),
                progress: Math.round(charIndex / paragraph.length * 100),
            }, { merge: true });
        } catch (err) {
            console.error('Error pushing live data:', err);
        }
    });

    useEffect(() => {
        if (status !== 'active' || !user || !compId) return;
        pushLiveData();
        const interval = setInterval(() => pushLiveData(), 3000);
        return () => clearInterval(interval);
    }, [status, user, compId]);

    const submitResults = useEffectEvent(async () => {
        if (!user || !compId) return;
        try {
            const submitCompetitionResult = httpsCallable(functions, 'submitCompetitionResult');
            setSubmission('pending');
            await submitCompetitionResult({ competitionId: compId, sessionId: sessionStorage.getItem("arena-session:" + compId), keystrokes: keystrokeLog });
            setSubmission('saved');
        } catch (err) {
            setSubmission('failed');
            console.error('Error submitting verified competition result:', err);
        }
    });

    useEffect(() => {
        if (status !== 'finished' || !startTime || !user || !competition || !keystrokeLog.length || submittedRef.current) return;
        submittedRef.current = true;
        submitResults();
    }, [status, startTime, user, competition, keystrokeLog]);

    const handleKeyDown = useCallback((e) => {
        if (status !== 'active') return;
        const key = e.key;
        const timestamp = now();
        if (!ready || deadline === null || timestamp < startTime || timestamp >= deadline) return;

        if (key === 'Tab') {
            e.preventDefault();
            return;
        }

        if (key === 'Backspace') {
            e.preventDefault();
            if (competition?.backspaceEnabled === false) {
                return; // Backspace disabled by admin
            }
            setBackspaceCount(prev => prev + 1);
            if (charIndex > 0) {
                const prevIdx = charIndex - 1;
                const prevCharState = charStates[prevIdx];
                if (prevCharState === 'correct') {
                    setCorrectChars(prev => Math.max(0, prev - 1));
                }
                setCharIndex(prevIdx);
                setCharStates(prev => {
                    const newStates = [...prev];
                    newStates[prevIdx] = 'pending';
                    return newStates;
                });
            }
            setKeystrokeLog(prev => [...prev, { key: 'Backspace', timestamp, correct: null }]);
            return;
        }

        if (key.length !== 1) return; // Ignore modifier keys
        e.preventDefault();

        if (charIndex >= paragraph.length) return;

        const expected = paragraph[charIndex];
        const isCorrect = key === expected;

        setCharStates(prev => {
            const newStates = [...prev];
            newStates[charIndex] = isCorrect ? 'correct' : 'incorrect';
            return newStates;
        });

        setTotalTyped(prev => prev + 1);
        if (isCorrect) {
            setCorrectChars(prev => prev + 1);
        } else {
            setMistakes(prev => prev + 1);
        }

        setCharIndex(prev => prev + 1);
        setKeystrokeLog(prev => [...prev, { key, expected, timestamp, correct: isCorrect }]);

        // Check if finished typing all text
        if (charIndex + 1 >= paragraph.length) {
            setStatus('finished');
        }
    }, [status, charIndex, paragraph, charStates, competition, deadline, now, ready, startTime]);

    const timerClass = timeLeft <= 10 ? 'danger' : timeLeft <= 30 ? 'warning' : '';

    if (status === 'loading') {
        return (
            <div className="page-container" style={{ textAlign: 'center', paddingTop: '100px' }}>
                <div className="timer" style={{ animation: 'pulse 1.5s infinite' }}>Loading...</div>
            </div>
        );
    }

    return (
        <div className="page-container fade-in">
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
                <div>
                    <h1 className="page-title" style={{ fontSize: '24px' }}>
                        {competition?.title || 'Typing Competition'}
                    </h1>
                    <p className="page-subtitle">Type the text below as fast and accurately as you can</p>
                </div>
                {competition?.prize && (
                    <div className="glass-card" style={{ padding: '12px 20px', textAlign: 'center' }}>
                        <div style={{ color: 'var(--rank-gold)', fontWeight: 600, fontSize: '20px' }}>₹{competition.prize}</div>
                        <div className="stat-label">Prize</div>
                    </div>
                )}
            </div>

            {/* Warning for tab switches */}
            {tabSwitches > 0 && (
                <div style={{
                    padding: '12px 16px', borderRadius: 'var(--radius-md)', marginBottom: '16px',
                    background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.3)',
                    color: 'var(--accent-warning)', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px',
                }}>
                    <FiAlertTriangle /> You switched tabs {tabSwitches} time(s). This is flagged for review.
                </div>
            )}

            {/* Timer */}
            <div className={`timer ${timerClass}`} style={{ marginBottom: '24px' }}>
                {status === 'countdown' ? (
                    <span style={{ animation: 'countUp 0.5s ease' }}>{countdown}</span>
                ) : status === 'active' ? (
                    formatTime(timeLeft)
                ) : status === 'waiting' ? (
                    'Ready?' ) : (
                    '00:00' )}
            </div>

            {/* Live Stats */}
            {(status === 'active' || status === 'finished') && (
                <div className="live-stats" style={{ marginBottom: '24px', justifyContent: 'center' }}>
                    <div className="live-stat-item">
                        <div className="live-stat-value" style={{ color: 'var(--accent-primary)' }}>
                            <FiZap style={{ marginRight: '4px' }} />{wpm}
                        </div>
                        <div className="live-stat-label">WPM</div>
                    </div>
                    <div className="live-stat-item">
                        <div className="live-stat-value" style={{ color: accuracy >= 90 ? 'var(--accent-success)' : accuracy >= 70 ? 'var(--accent-warning)' : 'var(--accent-danger)' }}>
                            <FiTarget style={{ marginRight: '4px' }} />{accuracy}%
                        </div>
                        <div className="live-stat-label">Accuracy</div>
                    </div>
                    <div className="live-stat-item">
                        <div className="live-stat-value" style={{ color: 'var(--rank-gold)' }}>
                            <FiAward style={{ marginRight: '4px' }} />{score}
                        </div>
                        <div className="live-stat-label">Score</div>
                    </div>
                    <div className="live-stat-item">
                        <div className="live-stat-value" style={{ color: 'var(--accent-danger)' }}>{mistakes}</div>
                        <div className="live-stat-label">Mistakes</div>
                    </div>
                    <div className="live-stat-item">
                        <div className="live-stat-value" style={{ color: 'var(--text-secondary)' }}>{backspaceCount}</div>
                        <div className="live-stat-label">Backspaces</div>
                    </div>
                </div>
            )}

            {/* High-Performance Run-Length Windowed Typing Area */}
            <div
                ref={typingAreaRef}
                className="typing-area" tabIndex={0}
                onKeyDown={handleKeyDown}
                onClick={() => status === 'active' && typingAreaRef.current?.focus()}
                style={{ marginBottom: '24px', cursor: status === 'active' ? 'text' : 'default', outline: 'none' }}
            >
                {(() => {
                    const windowStart = Math.max(0, charIndex - 60);
                    const windowEnd = Math.min(paragraph.length, charIndex + 140);
                    const pastRuns = [];
                    if (windowStart > 0) {
                        let runStart = 0;
                        let runState = charStates[0] === 'incorrect' ? 'incorrect' : 'correct';
                        for (let i = 1; i < windowStart; i++) {
                            const s = charStates[i] === 'incorrect' ? 'incorrect' : 'correct';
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
                            {pastRuns.map(run => (
                                <span key={run.start} className={`char ${run.state}`}>
                                    {paragraph.slice(run.start, run.end)}
                                </span>
                            ))}
                            {paragraph.slice(windowStart, windowEnd).split('').map((char, relIdx) => {
                                const i = windowStart + relIdx;
                                return (
                                    <span
                                        key={i}
                                        className={`char ${charStates[i] || 'pending'} ${i === charIndex && status === 'active' ? 'current' : ''}`}
                                    >
                                        {char}
                                    </span>
                                );
                            })}
                            {windowEnd < paragraph.length && (
                                <span className="char pending" style={{ opacity: 0.72 }}>
                                    {paragraph.slice(windowEnd)}
                                </span>
                            )}
                        </>
                    );
                })()}

                {/* Hidden input for mobile keyboard */}
                <input
                    ref={inputRef}
                    type="text" style={{ position: 'absolute', opacity: 0, width: 0, height: 0 }}
                    onKeyDown={handleKeyDown}
                    autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
                />
            </div>

            {/* Action Buttons */}
            {status === 'waiting' && (
                <div style={{ textAlign: 'center' }}>
                    <p role="status">{!ready ? 'Synchronizing competition clock…' : 'Waiting for the competition to start.'}</p>
                </div>
            )}

            {status === 'finished' && (
                <div className="glass-card" style={{ textAlign: 'center', padding: '40px' }}>
                    <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '28px', fontWeight: 600, marginBottom: '8px' }}> Competition Complete!
                    </h2>
                    <p style={{ color: 'var(--text-secondary)', marginBottom: '24px' }}>{submission === 'saved' ? 'Your results have been submitted.' : submission === 'pending' ? 'Submitting your results…' : submission === 'failed' ? 'Your result could not be saved.' : 'No result was submitted.'}</p>
                    <div className="live-stats" style={{ justifyContent: 'center', marginBottom: '24px' }}>
                        <div className="live-stat-item">
                            <div className="live-stat-value" style={{ color: 'var(--accent-primary)' }}>{wpm}</div>
                            <div className="live-stat-label">Final WPM</div>
                        </div>
                        <div className="live-stat-item">
                            <div className="live-stat-value" style={{ color: 'var(--accent-success)' }}>{accuracy}%</div>
                            <div className="live-stat-label">Accuracy</div>
                        </div>
                        <div className="live-stat-item">
                            <div className="live-stat-value" style={{ color: 'var(--rank-gold)' }}>{score}</div>
                            <div className="live-stat-label">Final Score</div>
                        </div>
                    </div>
                    <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
                        <button onClick={() => navigate(`/leaderboard/${compId}`)} className="btn btn-primary">
                            <FiAward /> View Leaderboard
                        </button>
                        <button onClick={() => navigate('/')} className="btn btn-secondary"> Back to Home
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
