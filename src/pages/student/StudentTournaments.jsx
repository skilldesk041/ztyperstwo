import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { collection, doc, getDoc, getDocs, limit, query, setDoc, where } from 'firebase/firestore';
import { FiAward, FiCheckCircle, FiClock, FiPlay, FiRefreshCw, FiUsers } from 'react-icons/fi';
import { studentDb as db } from '../../lib/firebase';
import { useStudentAuth } from '../../context/StudentAuthContext';
import { calculateAccuracy, calculateWPM } from '../../lib/ranking';
import { MATCH_STATE_LABELS, calculateTeamScore } from '../../lib/tournamentEngine';
import StudentPortalLayout from '../../components/StudentPortalLayout';
import '../admin/tournaments.css';

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export default function StudentTournaments() {
  const { student, isStudentAuthenticated, loading } = useStudentAuth();
  const [tournaments, setTournaments] = useState([]);
  const [selectedT, setSelectedT] = useState(null);
  const [myTeam, setMyTeam] = useState(null);
  const [matches, setMatches] = useState([]);
  const [activeMatch, setActiveMatch] = useState(null);
  const [assignment, setAssignment] = useState(null);
  const [attempts, setAttempts] = useState([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  // Typing state with refresh recovery
  const [typed, setTyped] = useState('');
  const [timeLeft, setTimeLeft] = useState(0);
  const [finished, setFinished] = useState(false);
  const lastSyncRef = useRef(0);

  const loadList = useCallback(async () => {
    if (!student?.id) return;
    setBusy(true);
    try {
      const teamSnap = await getDocs(query(collection(db, 'tournamentTeams'), limit(100)));
      const myTeams = teamSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((t) => (t.memberIds || []).includes(student.id) || (t.playingSquad || []).includes(student.id));
      const tIds = [...new Set(myTeams.map((t) => t.tournamentId))];
      const tList = [];
      for (const tid of tIds) {
        const snap = await getDoc(doc(db, 'tournaments', tid));
        if (snap.exists()) tList.push({ id: snap.id, ...snap.data(), myTeam: myTeams.find((mt) => mt.tournamentId === tid) });
      }
      setTournaments(tList);
      if (tList.length > 0 && !selectedT) {
        setSelectedT(tList[0]);
        setMyTeam(tList[0].myTeam);
      }
    } catch {
      setNotice('Unable to load tournaments right now.');
    } finally {
      setBusy(false);
    }
  }, [student?.id, selectedT]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadTournamentDetails = useCallback(async (t) => {
    if (!t?.id || !student?.id) return;
    const mSnap = await getDocs(query(collection(db, 'tournamentMatches'), where('tournamentId', '==', t.id)));
    const mList = mSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.matchNumber ?? 0) - (b.matchNumber ?? 0));
    setMatches(mList);
    const mine = mList.find((m) => m.teamAId === t.myTeam?.id || m.teamBId === t.myTeam?.id);
    if (mine) {
      setActiveMatch(mine);
      const mId = mine.matchId || mine.id;
      const aSnap = await getDoc(doc(db, 'paragraphAssignments', `${t.id}__${mId}__${t.myTeam.id}__${student.id}`)).catch(() => null);
      if (aSnap?.exists()) {
        const data = aSnap.data();
        setAssignment(data);
        // Restore local progress on refresh/reconnection
        try {
          const saved = localStorage.getItem(`ztypers_tm_${t.id}_${mId}_${student.id}`);
          if (saved) {
            const parsed = JSON.parse(saved);
            if (typeof parsed.typed === 'string') setTyped(parsed.typed);
            if (parsed.finished) setFinished(true);
          }
        } catch { /* ignore storage errors */ }
      }
      const attSnap = await getDocs(query(collection(db, 'matchAttempts'), where('tournamentId', '==', t.id), where('matchId', '==', mId)));
      setAttempts(attSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
    }
  }, [student?.id]);

  useEffect(() => {
    if (selectedT) void loadTournamentDetails(selectedT);
  }, [selectedT, loadTournamentDetails]);

  useEffect(() => {
    if (!activeMatch?.endsAt || activeMatch.state !== 'live') return;
    const tick = () => {
      const rem = Math.max(0, Math.ceil((Date.parse(activeMatch.endsAt) - Date.now()) / 1000));
      setTimeLeft(rem);
      if (rem <= 0) setFinished(true);
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [activeMatch?.endsAt, activeMatch?.state]);

  const syncAttempt = useCallback(async (typedValue, isFinal = false) => {
    if (!activeMatch || !assignment || !myTeam || !student?.id) return;
    const now = Date.now();
    if (!isFinal && now - lastSyncRef.current < 4000) return;
    lastSyncRef.current = now;

    const para = assignment.text || '';
    let correct = 0;
    for (let i = 0; i < typedValue.length && i < para.length; i++) {
      if (typedValue[i] === para[i]) correct++;
    }
    const totalTyped = typedValue.length;
    const startMs = activeMatch.startedAt ? Date.parse(activeMatch.startedAt) : now - 1000;
    const elapsedSec = Math.max(1, (now - startMs) / 1000);
    const wpm = calculateWPM(correct, elapsedSec);
    const accuracy = calculateAccuracy(correct, totalTyped);
    const mId = activeMatch.matchId || activeMatch.id;

    try {
      localStorage.setItem(`ztypers_tm_${selectedT.id}_${mId}_${student.id}`, JSON.stringify({ typed: typedValue, finished: isFinal }));
    } catch { /* ignore */ }

    await setDoc(doc(db, 'matchAttempts', `${selectedT.id}__${mId}__${student.id}`), {
      tournamentId: selectedT.id,
      matchId: mId,
      teamId: myTeam.id,
      studentId: student.id,
      studentName: student.name || student.studentId,
      assignmentId: assignment.assignmentId,
      correctChars: correct,
      totalTyped,
      wpm,
      accuracy,
      finished: isFinal,
      updatedAt: new Date().toISOString(),
    }, { merge: true }).catch(() => {});
  }, [activeMatch, assignment, myTeam, selectedT?.id, student]);

  const handleTypingChange = (e) => {
    if (finished || activeMatch?.state !== 'live') return;
    const val = e.target.value;
    setTyped(val);
    const done = val.length >= (assignment?.text?.length || Infinity);
    if (done) setFinished(true);
    void syncAttempt(val, done);
  };

  if (loading) return <div className="page-container" style={{ textAlign: 'center', paddingTop: 80 }}>Loading...</div>;
  if (!isStudentAuthenticated) return <Navigate to="/playground" replace />;

  const opponentTeamId = activeMatch ? (activeMatch.teamAId === myTeam?.id ? activeMatch.teamBId : activeMatch.teamAId) : null;
  const myScore = calculateTeamScore(attempts.filter((a) => a.teamId === myTeam?.id));
  const oppScore = calculateTeamScore(attempts.filter((a) => a.teamId === opponentTeamId));

  return (
    <StudentPortalLayout>
      <div className="tr-page">
        <div className="tr-header">
          <div>
            <h1 className="tr-title"><FiAward style={{ color: '#d97706' }} /> My Tournaments & Team Battles</h1>
            <p className="tr-sub">Compete together with your squad — every player gets a fair, locked paragraph.</p>
          </div>
          <button type="button" className="btn btn-sm btn-secondary" onClick={loadList} disabled={busy}><FiRefreshCw /> Refresh</button>
        </div>

        {notice && <div className="tr-notice warn"><span>{notice}</span></div>}

        {tournaments.length === 0 ? (
          <div className="tr-card" style={{ textAlign: 'center', padding: 36 }}>
            <FiUsers size={28} style={{ color: 'var(--text-muted)', marginBottom: 8 }} />
            <h3 style={{ margin: '0 0 6px' }}>No tournament team assigned yet</h3>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>When your institute registers your squad for a tournament, it will appear right here!</p>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {tournaments.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`btn btn-sm ${selectedT?.id === t.id ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => { setSelectedT(t); setMyTeam(t.myTeam); }}
                >
                  {t.name} ({t.myTeam?.name})
                </button>
              ))}
            </div>

            {selectedT && myTeam && (
              <div className="tr-card">
                <div className="tr-card-head">
                  <div>
                    <h3 className="tr-card-title">{selectedT.name}</h3>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Team: <strong>{myTeam.name}</strong> · Format: {selectedT.format?.replaceAll('_', ' ')}</div>
                  </div>
                  <span className="tr-pill info">{myTeam.playingSquad?.length || 0} Playing Squad</span>
                </div>

                {activeMatch && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="tr-arena-board">
                      <div className="tr-team-banner">
                        <span className="tr-pill muted">{myTeam.name} (Your Team)</span>
                        <div className="tr-team-score" style={{ color: myTeam.color || '#2563eb' }}>{myScore.primaryScore}</div>
                      </div>
                      <div className="tr-center-vs">
                        <div className="tr-pill live">{MATCH_STATE_LABELS[activeMatch.state] || activeMatch.state}</div>
                        <div className="tr-clock" style={{ marginTop: 4 }}>{activeMatch.state === 'live' ? formatClock(timeLeft) : formatClock(activeMatch.duration || 0)}</div>
                      </div>
                      <div className="tr-team-banner right">
                        <span className="tr-pill muted">Opponent</span>
                        <div className="tr-team-score" style={{ color: '#dc2626' }}>{oppScore.primaryScore}</div>
                      </div>
                    </div>

                    {activeMatch.state === 'live' && assignment ? (
                      <div className="tr-card" style={{ background: 'var(--bg-input)' }}>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 8 }}>
                          Locked Paragraph: <strong>{assignment.paragraphId}</strong> · Hash #{assignment.contentHash?.slice(0, 6)}
                        </div>
                        <div style={{ lineHeight: 1.75, fontSize: 15, marginBottom: 12, userSelect: 'none' }}>{assignment.text}</div>
                        <textarea
                          className="tr-textarea"
                          style={{ width: '100%', minHeight: 110, fontFamily: 'var(--font-mono)' }}
                          value={typed}
                          onChange={handleTypingChange}
                          onPaste={(e) => e.preventDefault()}
                          disabled={finished}
                          placeholder="Start typing your assigned paragraph here..."
                        />
                        {finished && (
                          <div className="tr-notice success" style={{ marginTop: 10 }}>
                            <span><FiCheckCircle /> Great teamwork! Your attempt has been submitted for team scoring.</span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="tr-card" style={{ background: 'var(--bg-input)', textAlign: 'center', padding: 24 }}>
                        <FiClock size={22} />
                        <div style={{ fontWeight: 600, marginTop: 6 }}>Match Waiting Room ({MATCH_STATE_LABELS[activeMatch.state] || activeMatch.state})</div>
                        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                          {assignment ? `Your slot paragraph (${assignment.paragraphId}) is locked and ready.` : 'Waiting for admin to open the match and assign paragraphs.'}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <h4 style={{ margin: '16px 0 8px', fontSize: 14 }}>Schedule & Matches</h4>
                <div className="tr-table-wrap">
                  <table className="tr-table">
                    <thead><tr><th>Match</th><th>Round</th><th>Matchup</th><th>Status</th><th>Result</th></tr></thead>
                    <tbody>
                      {matches.map((m) => (
                        <tr key={m.id}>
                          <td><strong>{m.matchId || m.id}</strong></td>
                          <td>{m.roundName}</td>
                          <td>{m.teamAName || m.teamADependency} vs {m.teamBName || m.teamBDependency}</td>
                          <td><span className="tr-pill muted">{MATCH_STATE_LABELS[m.state] || m.state}</span></td>
                          <td>{m.winnerTeamName ? `Winner: ${m.winnerTeamName}` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </StudentPortalLayout>
  );
}
