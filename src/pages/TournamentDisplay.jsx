import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { FiAward, FiMaximize, FiRefreshCw } from 'react-icons/fi';
import { MATCH_STATE_LABELS, calculateTournamentStandings } from '../lib/tournamentEngine';
import { fetchTournamentBundle } from '../lib/tournamentService';
import './admin/tournaments.css';

export default function TournamentDisplay() {
  const { tournamentId } = useParams();
  const hostRef = useRef(null);
  const [bundle, setBundle] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!tournamentId) return;
    try {
      const b = await fetchTournamentBundle(tournamentId);
      setBundle(b);
    } finally {
      setLoading(false);
    }
  }, [tournamentId]);

  useEffect(() => {
    void load();
    const id = setInterval(load, 15000);
    return () => clearInterval(id);
  }, [load]);

  const standings = useMemo(
    () => (bundle ? calculateTournamentStandings(bundle.teams, bundle.matches, bundle.tournament, 2) : []),
    [bundle],
  );

  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else hostRef.current?.requestFullscreen?.().catch(() => {});
  };

  if (loading) return <div className="tr-display-root">Loading tournament display...</div>;
  if (!bundle) return <div className="tr-display-root">Tournament not found.</div>;

  const liveMatches = bundle.matches.filter((m) => m.state === 'live');
  const recentResults = bundle.matches.filter((m) => m.state === 'completed').slice(-6);

  return (
    <div className="tr-display-root" ref={hostRef}>
      <div className="tr-header" style={{ marginBottom: 20 }}>
        <div>
          <h1 className="tr-title" style={{ color: '#fff' }}><FiAward style={{ color: '#f59e0b' }} /> {bundle.tournament.name}</h1>
          <p className="tr-sub" style={{ color: '#94a3b8' }}>
            Public Championship Board · {bundle.tournament.format?.replaceAll('_', ' ')} · Team Standings
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-sm btn-secondary" onClick={load}><FiRefreshCw /> Refresh</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={toggleFull}><FiMaximize /> Fullscreen</button>
        </div>
      </div>

      {bundle.tournament.championTeamName && (
        <div className="tr-trophy-card" style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#fbbf24' }}>TOURNAMENT CHAMPION</div>
          <div style={{ fontSize: 36, fontWeight: 800, color: '#fff', marginTop: 4 }}>{bundle.tournament.championTeamName}</div>
        </div>
      )}

      {liveMatches.length > 0 && (
        <div className="tr-grid-2" style={{ marginBottom: 20 }}>
          {liveMatches.map((m) => (
            <div key={m.id} className="tr-arena-board" style={{ background: 'rgba(30,41,59,0.85)', borderColor: 'rgba(255,255,255,0.12)' }}>
              <div className="tr-team-banner">
                <span style={{ fontWeight: 700, color: '#fff' }}>{m.teamAName}</span>
                <div className="tr-team-score" style={{ color: '#60a5fa' }}>{m.teamAScore ?? 0}</div>
              </div>
              <div className="tr-center-vs">
                <span className="tr-pill live">LIVE</span>
                <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 4 }}>{m.roundName}</div>
              </div>
              <div className="tr-team-banner right">
                <span style={{ fontWeight: 700, color: '#fff' }}>{m.teamBName}</span>
                <div className="tr-team-score" style={{ color: '#f87171' }}>{m.teamBScore ?? 0}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="tr-grid-2">
        <div className="tr-card" style={{ background: 'rgba(15,23,42,0.85)', borderColor: 'rgba(255,255,255,0.12)', color: '#f8fafc' }}>
          <h3 className="tr-card-title" style={{ marginBottom: 12, color: '#fff' }}>Points Table</h3>
          <div className="tr-table-wrap">
            <table className="tr-table">
              <thead><tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>L</th><th>Pts</th><th>Diff</th></tr></thead>
              <tbody>
                {standings.map((r) => (
                  <tr key={r.teamId}>
                    <td>{r.position}</td><td><strong>{r.teamName}</strong></td>
                    <td>{r.played}</td><td>{r.wins}</td><td>{r.losses}</td>
                    <td><strong>{r.points}</strong></td><td>{r.scoreDiff}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="tr-card" style={{ background: 'rgba(15,23,42,0.85)', borderColor: 'rgba(255,255,255,0.12)', color: '#f8fafc' }}>
          <h3 className="tr-card-title" style={{ marginBottom: 12, color: '#fff' }}>Fixtures & Recent Results</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {(recentResults.length > 0 ? recentResults : bundle.matches.slice(0, 6)).map((m) => (
              <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '8px 10px', borderRadius: 8, background: 'rgba(255,255,255,0.05)' }}>
                <span><strong>{m.teamAName || m.teamADependency}</strong> vs <strong>{m.teamBName || m.teamBDependency}</strong></span>
                <span className="tr-pill muted">{m.winnerTeamName ? `Winner: ${m.winnerTeamName}` : (MATCH_STATE_LABELS[m.state] || m.state)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
