import { useEffect, useMemo, useState } from 'react';
import { Bar } from 'react-chartjs-2';
import {
  FiCheckCircle,
  FiFileText,
  FiPlay,
  FiRefreshCw,
  FiShield,
} from 'react-icons/fi';
import {
  ALLOWED_MATCH_TRANSITIONS,
  MATCH_STATE_LABELS,
  calculateTeamScore,
} from '../../lib/tournamentEngine';
import {
  assignParagraphsToMatch,
  changeMatchState,
  finalizeMatchAndAdvance,
} from '../../lib/tournamentService';

function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export default function TournamentLiveCenter({ bundle, selectedMatchId, onSelectMatch, actorUid, onRefresh, onNotice }) {
  const { tournament, teams, matches, attempts, paragraphAssignments } = bundle;
  const activeMatch = matches.find((m) => (m.matchId || m.id) === selectedMatchId)
    || matches.find((m) => m.state === 'live')
    || matches.find((m) => m.teamAId && m.teamBId && m.state !== 'completed')
    || matches[0]
    || null;

  const [busy, setBusy] = useState(false);
  const [timeLeft, setTimeLeft] = useState(0);

  useEffect(() => {
    if (!activeMatch?.endsAt || activeMatch.state !== 'live') {
      setTimeLeft(activeMatch?.duration || 0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((Date.parse(activeMatch.endsAt) - Date.now()) / 1000));
      setTimeLeft(rem);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [activeMatch?.endsAt, activeMatch?.state, activeMatch?.duration]);

  const matchAttempts = useMemo(
    () => (activeMatch ? attempts.filter((a) => a.matchId === (activeMatch.matchId || activeMatch.id)) : []),
    [attempts, activeMatch],
  );

  const teamA = teams.find((t) => t.id === activeMatch?.teamAId) || null;
  const teamB = teams.find((t) => t.id === activeMatch?.teamBId) || null;

  const teamAAttempts = matchAttempts.filter((a) => a.teamId === activeMatch?.teamAId);
  const teamBAttempts = matchAttempts.filter((a) => a.teamId === activeMatch?.teamBId);

  const scoringOpts = {
    scoringMethod: tournament.scoringMethod || 'combined_net_wpm',
    expectedSquadSize: Number(activeMatch?.playingSquadSize) || 5,
    normalizeUnequalSquads: Boolean(tournament.normalizeUnequalSquads),
  };
  const scoreA = calculateTeamScore(teamAAttempts, scoringOpts);
  const scoreB = calculateTeamScore(teamBAttempts, scoringOpts);

  const chartData = {
    labels: ['Team Score', 'Avg WPM', 'Accuracy %'],
    datasets: [
      { label: teamA?.name || 'Team A', data: [scoreA.primaryScore, scoreA.averageNetWpm, scoreA.teamAccuracy], backgroundColor: teamA?.color || '#2563eb', borderRadius: 6 },
      { label: teamB?.name || 'Team B', data: [scoreB.primaryScore, scoreB.averageNetWpm, scoreB.teamAccuracy], backgroundColor: teamB?.color || '#dc2626', borderRadius: 6 },
    ],
  };

  if (!activeMatch) {
    return <div className="tr-card">No matches scheduled in this tournament yet.</div>;
  }

  const mId = activeMatch.matchId || activeMatch.id;
  const nextStates = ALLOWED_MATCH_TRANSITIONS[activeMatch.state] || [];
  const assignmentsHere = paragraphAssignments.filter((a) => a.matchId === mId);

  const handleAssignParagraphs = async () => {
    setBusy(true);
    try {
      const usedHashes = paragraphAssignments.map((p) => p.contentHash).filter(Boolean);
      const res = await assignParagraphsToMatch({
        tournament,
        match: activeMatch,
        teams,
        usedHashes,
        actorUid,
      });
      onNotice?.({ type: 'success', text: `Assigned ${res.pool.length} unique fair paragraphs (spread: ${res.complexitySpread}).` });
      await onRefresh?.();
    } catch (err) {
      onNotice?.({ type: 'error', text: err?.message || 'Paragraph assignment failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleTransition = async (nextState) => {
    setBusy(true);
    try {
      await changeMatchState({ tournamentId: tournament.id, instituteId: tournament.instituteId, match: activeMatch, nextState, actorUid });
      onNotice?.({ type: 'success', text: `Match ${mId} moved to ${MATCH_STATE_LABELS[nextState]}.` });
      await onRefresh?.();
    } catch (err) {
      onNotice?.({ type: 'error', text: err?.message || 'State transition rejected.' });
    } finally {
      setBusy(false);
    }
  };

  const handleFinalize = async () => {
    setBusy(true);
    try {
      const res = await finalizeMatchAndAdvance({ tournament, match: activeMatch, teams, allMatches: matches, actorUid });
      onNotice?.({ type: 'success', text: `Match ${mId} finalized! Winner: ${res.winnerTeamName || 'Tie-breaker required'} (${res.decision?.decisionReason}).` });
      await onRefresh?.();
    } catch (err) {
      onNotice?.({ type: 'error', text: err?.message || 'Finalization failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="tr-card">
        <div className="tr-card-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <select className="tr-select" value={mId} onChange={(e) => onSelectMatch(e.target.value)}>
              {matches.map((m) => (
                <option key={m.matchId || m.id} value={m.matchId || m.id}>
                  {m.matchId || m.id}: {m.teamAName || 'TBD'} vs {m.teamBName || 'TBD'} ({MATCH_STATE_LABELS[m.state] || m.state})
                </option>
              ))}
            </select>
            <span className={`tr-pill ${activeMatch.state === 'live' ? 'live' : activeMatch.state === 'completed' ? 'info' : 'warn'}`}>
              {MATCH_STATE_LABELS[activeMatch.state] || activeMatch.state}
            </span>
            <span className="tr-pill muted">
              {activeMatch.state === 'completed' ? 'VERIFIED FINAL' : 'PROVISIONAL LIVE'}
            </span>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!activeMatch.paragraphPoolAssigned && activeMatch.teamAId && activeMatch.teamBId && (
              <button type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={handleAssignParagraphs}>
                <FiFileText /> Assign Fair Paragraphs
              </button>
            )}
            <button type="button" className="btn btn-sm btn-secondary" onClick={onRefresh} disabled={busy}><FiRefreshCw /> Sync</button>
          </div>
        </div>

        {/* Sports-Style Central Scoreboard */}
        <div className="tr-arena-board">
          <div className="tr-team-banner">
            <span className="tr-pill muted" style={{ borderLeft: `4px solid ${teamA?.color || '#2563eb'}` }}>{activeMatch.teamAName || 'TBD'}</span>
            <div className="tr-team-score" style={{ color: teamA?.color || '#2563eb' }}>{scoreA.primaryScore}</div>
            <div style={{ fontSize: 12, color: 'var(--adm-text-secondary)' }}>
              Avg {scoreA.averageNetWpm} WPM · {scoreA.teamAccuracy}% Acc · {scoreA.completedCount}/{scoreA.expectedSlots} Done
            </div>
          </div>

          <div className="tr-center-vs">
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--adm-text-secondary)' }}>{activeMatch.roundName || mId}</div>
            <div className="tr-clock">{activeMatch.state === 'live' ? formatClock(timeLeft) : formatClock(activeMatch.duration || 0)}</div>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--adm-text-secondary)' }}>
              Diff: {Math.abs(scoreA.primaryScore - scoreB.primaryScore).toFixed(1)}
            </div>
          </div>

          <div className="tr-team-banner right">
            <span className="tr-pill muted" style={{ borderRight: `4px solid ${teamB?.color || '#dc2626'}` }}>{activeMatch.teamBName || 'TBD'}</span>
            <div className="tr-team-score" style={{ color: teamB?.color || '#dc2626' }}>{scoreB.primaryScore}</div>
            <div style={{ fontSize: 12, color: 'var(--adm-text-secondary)' }}>
              Avg {scoreB.averageNetWpm} WPM · {scoreB.teamAccuracy}% Acc · {scoreB.completedCount}/{scoreB.expectedSlots} Done
            </div>
          </div>
        </div>

        {/* State Machine Controls */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
          {nextStates.slice(0, 4).map((ns) => (
            <button key={ns} type="button" className="btn btn-sm btn-secondary" disabled={busy} onClick={() => handleTransition(ns)}>
              <FiPlay size={12} /> Move to {MATCH_STATE_LABELS[ns]}
            </button>
          ))}
          {activeMatch.state !== 'completed' && activeMatch.teamAId && activeMatch.teamBId && (
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={handleFinalize}>
              <FiCheckCircle size={12} /> Finalize & Advance Winner
            </button>
          )}
        </div>
      </div>

      {/* Individual Team Player Cards */}
      <div className="tr-grid-2">
        {[{ team: teamA, list: teamAAttempts, fallbackName: activeMatch.teamAName }, { team: teamB, list: teamBAttempts, fallbackName: activeMatch.teamBName }].map((side, idx) => (
          <div key={idx} className="tr-card">
            <h4 className="tr-card-title" style={{ marginBottom: 10 }}>
              <FiShield style={{ color: side.team?.color || '#2563eb' }} /> {side.team?.name || side.fallbackName || 'TBD'} Squad
            </h4>
            {side.list.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--adm-text-secondary)' }}>
                No verified or provisional telemetry received yet for this squad.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {side.list.map((p) => (
                  <div key={p.id || p.studentId} className="tr-player-card">
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{p.studentName || p.studentId}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--adm-text-secondary)' }}>
                        {p.correctChars || 0} correct · {p.finished ? 'Completed' : 'In progress'}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{p.wpm || 0} WPM</div>
                      <div style={{ fontSize: 11.5, color: '#15803d' }}>{p.accuracy ?? 0}%</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="tr-grid-2">
        <div className="tr-card">
          <h4 className="tr-card-title" style={{ marginBottom: 10 }}>Team Score Comparison</h4>
          <div style={{ height: 220, position: 'relative' }}>
            <Bar data={chartData} options={{ responsive: true, maintainAspectRatio: false }} />
          </div>
        </div>
        <div className="tr-card">
          <h4 className="tr-card-title" style={{ marginBottom: 10 }}>Fair Paragraph Pool Audit ({assignmentsHere.length} slots)</h4>
          {assignmentsHere.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--adm-text-secondary)' }}>Click "Assign Fair Paragraphs" before starting the match to lock equal difficulty paragraphs per slot.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
              {assignmentsHere.map((a) => (
                <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '6px 8px', background: 'var(--adm-surface-alt)', borderRadius: 8 }}>
                  <span><strong>Slot {a.slotIndex + 1}</strong> · {a.studentId}</span>
                  <span className="tr-pill muted">{a.paragraphId} · #{a.contentHash?.slice(0, 6)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
