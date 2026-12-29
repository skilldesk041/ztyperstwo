import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar } from 'react-chartjs-2';
import {
  FiActivity,
  FiAlertTriangle,
  FiArchive,
  FiAward,
  FiBarChart2,
  FiCalendar,
  FiCheckCircle,
  FiClock,
  FiDownload,
  FiExternalLink,
  FiFileText,
  FiGitBranch,
  FiList,
  FiLock,
  FiPlay,
  FiPlus,
  FiPrinter,
  FiRefreshCw,
  FiSave,
  FiSettings,
  FiShield,
  FiUnlock,
  FiUsers,
  FiX,
} from 'react-icons/fi';
import { useAuth } from '../../context/AuthContext';
import {
  MATCH_STATE_LABELS,
  calculateTournamentAwards,
  calculateTournamentStandings,
  detectDuplicateTeamStudents,
  detectScheduleConflicts,
  exportTournamentResultsCsv,
} from '../../lib/tournamentEngine';
import {
  changeMatchState,
  declareTournamentChampion,
  fetchTournamentBundle,
  fetchTournamentWorkspace,
  logDisputeResolution,
  pushQualifiedTeamsToKnockout,
  rescheduleMatch,
  saveTournamentTeam,
  toggleTeamRosterLock,
  updateTournamentRecord,
} from '../../lib/tournamentService';
import { DashboardSkeleton, EmptyState, ErrorState } from '../../components/admin/DashboardStates';
import TournamentWizard from '../../components/admin/TournamentWizard';
import TournamentLiveCenter from '../../components/admin/TournamentLiveCenter';
import './tournaments.css';

const TABS = [
  { id: 'overview', label: 'Tournament Overview', icon: FiActivity },
  { id: 'create', label: 'Create Tournament', icon: FiPlus },
  { id: 'teams', label: 'Team Management', icon: FiUsers },
  { id: 'fixtures', label: 'Fixtures & Scheduling', icon: FiCalendar },
  { id: 'brackets', label: 'Tournament Brackets', icon: FiGitBranch },
  { id: 'live', label: 'Live Match Center', icon: FiPlay },
  { id: 'points', label: 'Points Table', icon: FiList },
  { id: 'results', label: 'Match Results', icon: FiCheckCircle },
  { id: 'qualification', label: 'Qualification Manager', icon: FiShield },
  { id: 'winners', label: 'Winner Declaration', icon: FiAward },
  { id: 'analytics', label: 'Tournament Analytics', icon: FiBarChart2 },
  { id: 'awards', label: 'Awards & Certificates', icon: FiFileText },
  { id: 'history', label: 'Tournament History', icon: FiClock },
  { id: 'settings', label: 'Tournament Settings', icon: FiSettings },
];

function downloadCsv(filename, csvText) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Tournaments() {
  const { user, userData } = useAuth();
  const instituteId = userData?.instituteId || user?.uid || '';

  const [tab, setTab] = useState('overview');
  const [workspace, setWorkspace] = useState(null);
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [bundle, setBundle] = useState(null);
  const [selectedMatchId, setSelectedMatchId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);

  // Team quick add
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamCaptain, setNewTeamCaptain] = useState('');
  const [newTeamColor, setNewTeamColor] = useState('#2563eb');

  // Reschedule modal
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [rescheduleVenue, setRescheduleVenue] = useState('');

  // Dispute modal
  const [disputeTarget, setDisputeTarget] = useState(null);
  const [disputeNote, setDisputeNote] = useState('');
  const [disputeScoreA, setDisputeScoreA] = useState('');
  const [disputeScoreB, setDisputeScoreB] = useState('');

  // Winner declaration
  const [championId, setChampionId] = useState('');
  const [runnerUpId, setRunnerUpId] = useState('');
  const [thirdId, setThirdId] = useState('');

  // Settings form
  const [settingsForm, setSettingsForm] = useState(null);

  const loadWorkspace = useCallback(async (preferredId = '') => {
    if (!instituteId) return;
    setLoading(true);
    setError('');
    try {
      const ws = await fetchTournamentWorkspace(instituteId);
      setWorkspace(ws);
      const nextId = preferredId || selectedTournamentId || ws.tournaments[0]?.id || '';
      setSelectedTournamentId(nextId);
      if (nextId) {
        const b = await fetchTournamentBundle(nextId);
        setBundle(b);
        setSettingsForm(b?.tournament || null);
        if (b?.tournament?.championTeamId) setChampionId(b.tournament.championTeamId);
        if (b?.tournament?.runnerUpTeamId) setRunnerUpId(b.tournament.runnerUpTeamId);
        if (b?.tournament?.thirdPlaceTeamId) setThirdId(b.tournament.thirdPlaceTeamId);
      } else {
        setBundle(null);
      }
    } catch (err) {
      setError(err?.message || 'Unable to load Tournament Engine data.');
    } finally {
      setLoading(false);
    }
  }, [instituteId, selectedTournamentId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const refreshBundle = async () => {
    if (!selectedTournamentId) return;
    const b = await fetchTournamentBundle(selectedTournamentId);
    setBundle(b);
    setSettingsForm(b?.tournament || null);
  };

  const standings = useMemo(() => {
    if (!bundle) return [];
    return calculateTournamentStandings(bundle.teams, bundle.matches, bundle.tournament, 2);
  }, [bundle]);

  const conflicts = useMemo(() => {
    if (!bundle) return [];
    return detectScheduleConflicts(bundle.matches, bundle.tournament);
  }, [bundle]);

  const duplicatePlayers = useMemo(() => (bundle ? detectDuplicateTeamStudents(bundle.teams) : []), [bundle]);

  const roundsGrouped = useMemo(() => {
    if (!bundle) return [];
    const map = new Map();
    for (const m of bundle.matches) {
      const key = m.roundId || `R${m.roundOrder || 1}`;
      const list = map.get(key) || { id: key, name: m.roundName || key, order: m.roundOrder || 1, matches: [] };
      list.matches.push(m);
      map.set(key, list);
    }
    return [...map.values()].sort((a, b) => a.order - b.order);
  }, [bundle]);

  const computedAwards = useMemo(() => {
    if (!bundle) return null;
    if (bundle.awards) return bundle.awards;
    return calculateTournamentAwards(
      bundle.attempts,
      bundle.teams,
      bundle.tournament.championTeamId || standings[0]?.teamId || null,
      bundle.tournament.runnerUpTeamId || standings[1]?.teamId || null,
      bundle.tournament.thirdPlaceTeamId || standings[2]?.teamId || null,
    );
  }, [bundle, standings]);

  const analyticsChart = useMemo(() => {
    if (!standings.length) return null;
    return {
      labels: standings.map((s) => s.teamName),
      datasets: [
        { label: 'Score For', data: standings.map((s) => s.scoreFor), backgroundColor: '#2563eb', borderRadius: 6 },
        { label: 'Avg Accuracy %', data: standings.map((s) => s.avgAccuracy), backgroundColor: '#16a34a', borderRadius: 6 },
      ],
    };
  }, [standings]);

  const handleAddTeam = async (e) => {
    e.preventDefault();
    if (!bundle || !newTeamName.trim()) return;
    setBusy(true);
    try {
      await saveTournamentTeam(bundle.tournament.id, instituteId, {
        name: newTeamName.trim(),
        color: newTeamColor,
        captainId: newTeamCaptain,
        memberIds: newTeamCaptain ? [newTeamCaptain] : [],
        playingSquad: newTeamCaptain ? [newTeamCaptain] : [],
        substitutes: [],
      });
      setNewTeamName('');
      setNewTeamCaptain('');
      setNotice({ type: 'success', text: 'Team registered.' });
      await refreshBundle();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Failed to add team.' });
    } finally {
      setBusy(false);
    }
  };

  const handlePublishDraft = async () => {
    if (!bundle) return;
    setBusy(true);
    try {
      await updateTournamentRecord(bundle.tournament.id, { status: 'published', scoringFrozen: true }, user?.uid || 'admin', instituteId);
      setNotice({ type: 'success', text: 'Tournament published and scoring formula frozen.' });
      await refreshBundle();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Publish failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async (t) => {
    setBusy(true);
    try {
      await updateTournamentRecord(t.id, { status: 'archived', archivedAt: new Date().toISOString() }, user?.uid || 'admin', instituteId);
      setNotice({ type: 'success', text: `Archived "${t.name}".` });
      await loadWorkspace(t.id);
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Archive failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRescheduleSubmit = async (e) => {
    e.preventDefault();
    if (!rescheduleTarget || !bundle) return;
    setBusy(true);
    try {
      await rescheduleMatch({
        tournamentId: bundle.tournament.id,
        instituteId,
        matchId: rescheduleTarget.matchId || rescheduleTarget.id,
        scheduledAt: rescheduleTime ? new Date(rescheduleTime).toISOString() : rescheduleTarget.scheduledAt,
        venue: rescheduleVenue || rescheduleTarget.venue,
        actorUid: user?.uid || 'admin',
      });
      setRescheduleTarget(null);
      setNotice({ type: 'success', text: 'Match rescheduled and audited.' });
      await refreshBundle();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Reschedule failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDisputeSubmit = async (e) => {
    e.preventDefault();
    if (!disputeTarget || !bundle || !disputeNote.trim()) return;
    setBusy(true);
    try {
      await logDisputeResolution({
        tournamentId: bundle.tournament.id,
        instituteId,
        matchId: disputeTarget.matchId || disputeTarget.id,
        resolutionNote: disputeNote.trim(),
        adjustedTeamAScore: disputeScoreA === '' ? null : Number(disputeScoreA),
        adjustedTeamBScore: disputeScoreB === '' ? null : Number(disputeScoreB),
        actorUid: user?.uid || 'admin',
      });
      setDisputeTarget(null);
      setDisputeNote('');
      setNotice({ type: 'success', text: 'Dispute note recorded in audit log.' });
      await refreshBundle();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Dispute save failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleAdvanceQualified = async () => {
    if (!bundle) return;
    setBusy(true);
    try {
      await pushQualifiedTeamsToKnockout({ tournament: bundle.tournament, matches: bundle.matches, standings, actorUid: user?.uid || 'admin' });
      setNotice({ type: 'success', text: 'Top qualified teams pushed to knockout bracket.' });
      await refreshBundle();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Could not advance teams.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeclareChampion = async () => {
    if (!bundle || !championId) {
      setNotice({ type: 'error', text: 'Select the winning champion team first.' });
      return;
    }
    setBusy(true);
    try {
      await declareTournamentChampion({
        tournament: bundle.tournament,
        teams: bundle.teams,
        attempts: bundle.attempts,
        championTeamId: championId,
        runnerUpTeamId: runnerUpId || null,
        thirdPlaceTeamId: thirdId || null,
        actorUid: user?.uid || 'admin',
      });
      setNotice({ type: 'success', text: 'Champion declared and awards published!' });
      await refreshBundle();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Champion declaration failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    if (!bundle || !settingsForm) return;
    setBusy(true);
    try {
      await updateTournamentRecord(bundle.tournament.id, {
        pointsWin: Number(settingsForm.pointsWin),
        pointsDraw: Number(settingsForm.pointsDraw),
        pointsLoss: Number(settingsForm.pointsLoss),
        autoAdvance: Boolean(settingsForm.autoAdvance),
        manualResultApproval: Boolean(settingsForm.manualResultApproval),
        allowSubstitutionsBetweenRounds: Boolean(settingsForm.allowSubstitutionsBetweenRounds),
        restPeriodMinutes: Number(settingsForm.restPeriodMinutes),
        dailyMatchLimitPerTeam: Number(settingsForm.dailyMatchLimitPerTeam),
        defaultLabCapacity: Number(settingsForm.defaultLabCapacity),
      }, user?.uid || 'admin', instituteId);
      setNotice({ type: 'success', text: 'Tournament settings saved.' });
      await refreshBundle();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Failed to save settings.' });
    } finally {
      setBusy(false);
    }
  };

  if (loading && !workspace) {
    return (
      <div className="tr-page">
        <DashboardSkeleton height={34} width={300} />
        <div className="tr-kpi-grid"><DashboardSkeleton height={86} /><DashboardSkeleton height={86} /><DashboardSkeleton height={86} /><DashboardSkeleton height={86} /></div>
        <DashboardSkeleton height={340} />
      </div>
    );
  }
  if (error) return <ErrorState message={error} onRetry={loadWorkspace} />;

  const tournaments = workspace?.tournaments || [];
  const activeCount = tournaments.filter((t) => ['published', 'active'].includes(t.status)).length;
  const completedCount = tournaments.filter((t) => ['completed', 'archived'].includes(t.status)).length;

  return (
    <div className="tr-page">
      <div className="tr-header">
        <div>
          <h1 className="tr-title"><FiAward style={{ color: '#d97706' }} /> Tournament & Team Championship Engine</h1>
          <p className="tr-sub">Multi-round brackets, fair paragraph pools, live team scoreboard, standings, awards & verified results.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {tournaments.length > 0 && (
            <select className="tr-select" value={selectedTournamentId} onChange={(e) => void loadWorkspace(e.target.value)} aria-label="Select tournament">
              {tournaments.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.status})</option>)}
            </select>
          )}
          {bundle && (
            <Link to={`/tournaments/${bundle.tournament.id}/display`} className="btn btn-sm btn-secondary" target="_blank" rel="noreferrer">
              <FiExternalLink /> Public Display
            </Link>
          )}
          <button type="button" className="btn btn-sm btn-secondary" onClick={() => void loadWorkspace(selectedTournamentId)}><FiRefreshCw /> Refresh</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setTab('create')}><FiPlus /> Create Tournament</button>
        </div>
      </div>

      {notice && (
        <div className={`tr-notice ${notice.type}`}>
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}><FiX /></button>
        </div>
      )}

      <div className="tr-tabs" role="tablist">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`tr-tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
              <Icon size={13} /> {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. OVERVIEW */}
      {tab === 'overview' && (
        <>
          <div className="tr-kpi-grid">
            <div className="tr-kpi"><div className="tr-kpi-label">Total Tournaments</div><div className="tr-kpi-value">{tournaments.length}</div><div className="tr-kpi-sub">{activeCount} active / published</div></div>
            <div className="tr-kpi"><div className="tr-kpi-label">Completed / Archived</div><div className="tr-kpi-value">{completedCount}</div><div className="tr-kpi-sub">Immutable history</div></div>
            <div className="tr-kpi"><div className="tr-kpi-label">Selected Teams</div><div className="tr-kpi-value">{bundle?.teams.length || 0}</div><div className="tr-kpi-sub">{bundle?.tournament?.format?.replaceAll('_', ' ') || '—'}</div></div>
            <div className="tr-kpi"><div className="tr-kpi-label">Matches Scheduled</div><div className="tr-kpi-value">{bundle?.matches.length || 0}</div><div className="tr-kpi-sub">{bundle?.matches.filter((m) => m.state === 'completed').length || 0} completed</div></div>
            <div className="tr-kpi"><div className="tr-kpi-label">Schedule Conflicts</div><div className="tr-kpi-value">{conflicts.length}</div><div className="tr-kpi-sub">Auto-checked</div></div>
          </div>

          {!bundle ? (
            <EmptyState title="No tournament created yet" message="Click Create Tournament to launch a 6-step sports-style typing championship." />
          ) : (
            <div className="tr-card">
              <div className="tr-card-head">
                <div>
                  <h3 className="tr-card-title">{bundle.tournament.name} <span className={`tr-pill ${bundle.tournament.status === 'published' ? 'live' : 'info'}`}>{bundle.tournament.status}</span></h3>
                  <div style={{ fontSize: 12.5, color: 'var(--adm-text-secondary)', marginTop: 4 }}>
                    {bundle.tournament.startDate} → {bundle.tournament.endDate} · {bundle.tournament.language} ({bundle.tournament.keyboardLayout}) · Scoring: {bundle.tournament.scoringMethod?.replaceAll('_', ' ')}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {bundle.tournament.status === 'draft' && <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={handlePublishDraft}>Publish Tournament</button>}
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => setTab('brackets')}>View Brackets</button>
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => setTab('live')}>Open Live Center</button>
                  {bundle.tournament.status !== 'archived' && (
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => handleArchive(bundle.tournament)}><FiArchive /> Archive</button>
                  )}
                </div>
              </div>
              {bundle.tournament.championTeamName && (
                <div className="tr-trophy-card">
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#b45309' }}>CHAMPION</div>
                  <div style={{ fontSize: 24, fontWeight: 800, marginTop: 4 }}>{bundle.tournament.championTeamName}</div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* 2. CREATE TOURNAMENT */}
      {tab === 'create' && (
        <TournamentWizard
          instituteId={instituteId}
          actorUid={user?.uid || 'admin'}
          students={workspace?.students || []}
          batches={workspace?.batches || []}
          smartGroups={workspace?.smartGroups || []}
          memberships={workspace?.memberships || []}
          onSaved={(saved) => {
            setNotice({ type: 'success', text: `Tournament "${saved.tournament.name}" ${saved.tournament.status === 'published' ? 'published' : 'saved as draft'}!` });
            setTab('overview');
            void loadWorkspace(saved.tournament.id);
          }}
        />
      )}

      {/* 3. TEAM MANAGEMENT */}
      {tab === 'teams' && (
        <div className="tr-card">
          <div className="tr-card-head"><h3 className="tr-card-title">Team Management ({bundle?.teams.length || 0})</h3></div>
          {!bundle ? <EmptyState title="Select or create a tournament first" /> : (
            <>
              {duplicatePlayers.length > 0 && (
                <div className="tr-notice error" style={{ marginBottom: 12 }}>
                  <span><FiAlertTriangle /> {duplicatePlayers.length} duplicate student assignment(s) across teams detected.</span>
                </div>
              )}
              <form onSubmit={handleAddTeam} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                <input className="tr-input" required placeholder="Team name" value={newTeamName} onChange={(e) => setNewTeamName(e.target.value)} />
                <select className="tr-select" value={newTeamCaptain} onChange={(e) => setNewTeamCaptain(e.target.value)}>
                  <option value="">Optional Captain</option>
                  {(workspace?.students || []).map((s) => <option key={s.id} value={s.id}>{s.name || s.studentId}</option>)}
                </select>
                <input className="tr-input" type="color" value={newTeamColor} onChange={(e) => setNewTeamColor(e.target.value)} />
                <button type="submit" className="btn btn-sm btn-primary" disabled={busy}><FiPlus /> Register Team</button>
              </form>
              <div className="tr-grid-3">
                {bundle.teams.map((t) => (
                  <div key={t.id} className="tr-card" style={{ padding: 14, borderTop: `4px solid ${t.color || '#2563eb'}` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>{t.name}</strong>
                      <span className={`tr-pill ${t.locked ? 'warn' : 'live'}`}>{t.locked ? 'Locked' : 'Open'}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--adm-text-secondary)', margin: '6px 0' }}>
                      Squad: {t.playingSquad?.length || 0} · Substitutes: {t.substitutes?.length || 0}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={async () => {
                        await toggleTeamRosterLock(t.id, !t.locked);
                        await refreshBundle();
                      }}
                    >
                      {t.locked ? <><FiUnlock /> Unlock Roster</> : <><FiLock /> Lock Roster</>}
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* 4. FIXTURES & SCHEDULING */}
      {tab === 'fixtures' && (
        <div className="tr-card">
          <div className="tr-card-head"><h3 className="tr-card-title">Fixtures & Scheduling ({bundle?.matches.length || 0})</h3></div>
          {!bundle ? <EmptyState title="Select a tournament" /> : (
            <>
              {conflicts.length > 0 && (
                <div className="tr-notice warn" style={{ marginBottom: 12 }}>
                  <span><FiAlertTriangle /> {conflicts.length} schedule conflict(s) detected: {conflicts[0].type} ({conflicts[0].matchA} ↔ {conflicts[0].matchB})</span>
                </div>
              )}
              <div className="tr-table-wrap">
                <table className="tr-table">
                  <thead><tr><th>ID</th><th>Round</th><th>Matchup</th><th>Scheduled</th><th>Venue</th><th>Status</th><th>Actions</th></tr></thead>
                  <tbody>
                    {bundle.matches.map((m) => (
                      <tr key={m.matchId || m.id}>
                        <td><strong>{m.matchId || m.id}</strong></td>
                        <td>{m.roundName}</td>
                        <td>{m.teamAName || m.teamADependency} vs {m.teamBName || m.teamBDependency}</td>
                        <td>{m.scheduledAt ? new Date(m.scheduledAt).toLocaleString() : '—'}</td>
                        <td>{m.venue || '—'}</td>
                        <td><span className={`tr-pill ${m.state === 'live' ? 'live' : m.state === 'completed' ? 'info' : 'muted'}`}>{MATCH_STATE_LABELS[m.state] || m.state}</span></td>
                        <td style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="btn btn-sm btn-secondary" onClick={() => { setRescheduleTarget(m); setRescheduleTime(m.scheduledAt ? m.scheduledAt.slice(0, 16) : ''); setRescheduleVenue(m.venue || ''); }}>Reschedule</button>
                          {m.state !== 'completed' && m.state !== 'cancelled' && (
                            <button type="button" className="btn btn-sm btn-secondary" onClick={async () => {
                              await changeMatchState({ tournamentId: bundle.tournament.id, instituteId, match: m, nextState: 'postponed', actorUid: user?.uid || 'admin' });
                              await refreshBundle();
                            }}>Postpone</button>
                          )}
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => { setSelectedMatchId(m.matchId || m.id); setTab('live'); }}>Arena</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* 5. INTERACTIVE BRACKETS */}
      {tab === 'brackets' && (
        <div className="tr-card">
          <div className="tr-card-head"><h3 className="tr-card-title"><FiGitBranch /> Tournament Bracket Tree</h3></div>
          {!bundle || roundsGrouped.length === 0 ? <EmptyState title="No bracket generated yet" /> : (
            <div className="tr-bracket">
              {roundsGrouped.map((round) => (
                <div key={round.id} className="tr-bracket-col">
                  <div className="tr-bracket-head">{round.name}</div>
                  {round.matches.map((m) => (
                    <div key={m.matchId || m.id} className="tr-match-node" onClick={() => { setSelectedMatchId(m.matchId || m.id); setTab('live'); }}>
                      <div className="tr-match-meta">
                        <span>{m.matchId || m.id}</span>
                        <span>{MATCH_STATE_LABELS[m.state] || m.state}</span>
                      </div>
                      <div className={`tr-slot ${m.winnerTeamId && m.winnerTeamId === m.teamAId ? 'winner' : ''}`}>
                        <span>{m.teamAName || m.teamADependency || 'TBD'}</span>
                        <strong style={{ fontFamily: 'var(--font-mono)' }}>{m.teamAScore ?? '—'}</strong>
                      </div>
                      <div className={`tr-slot ${m.winnerTeamId && m.winnerTeamId === m.teamBId ? 'winner' : ''}`}>
                        <span>{m.teamBName || m.teamBDependency || 'TBD'}</span>
                        <strong style={{ fontFamily: 'var(--font-mono)' }}>{m.teamBScore ?? '—'}</strong>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6. LIVE MATCH CENTER */}
      {tab === 'live' && (
        !bundle ? <EmptyState title="Select a tournament first" /> : (
          <TournamentLiveCenter
            bundle={bundle}
            selectedMatchId={selectedMatchId}
            onSelectMatch={setSelectedMatchId}
            actorUid={user?.uid || 'admin'}
            onRefresh={refreshBundle}
            onNotice={setNotice}
          />
        )
      )}

      {/* 7. POINTS TABLE */}
      {tab === 'points' && (
        <div className="tr-card">
          <div className="tr-card-head"><h3 className="tr-card-title">League Points Table</h3></div>
          {standings.length === 0 ? <EmptyState title="No teams registered yet" /> : (
            <div className="tr-table-wrap">
              <table className="tr-table">
                <thead><tr><th>#</th><th>Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th>Pts</th><th>SF</th><th>SA</th><th>Diff</th><th>Avg Acc</th><th>Form</th><th>Status</th></tr></thead>
                <tbody>
                  {standings.map((r) => (
                    <tr key={r.teamId}>
                      <td><strong>{r.position}</strong></td>
                      <td><strong>{r.teamName}</strong></td>
                      <td>{r.played}</td><td>{r.wins}</td><td>{r.draws}</td><td>{r.losses}</td>
                      <td><strong>{r.points}</strong></td>
                      <td>{r.scoreFor}</td><td>{r.scoreAgainst}</td><td>{r.scoreDiff}</td>
                      <td>{r.avgAccuracy}%</td>
                      <td>{r.recentForm.join(' ') || '—'}</td>
                      <td><span className={`tr-pill ${r.qualificationStatus === 'Qualified' ? 'live' : 'muted'}`}>{r.qualificationStatus}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 8. MATCH RESULTS & DISPUTES */}
      {tab === 'results' && (
        <div className="tr-card">
          <div className="tr-card-head">
            <h3 className="tr-card-title">Verified Match Results</h3>
            {bundle && (
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => downloadCsv(`${bundle.tournament.id}-results.csv`, exportTournamentResultsCsv(bundle.matches))}>
                <FiDownload /> Export CSV
              </button>
            )}
          </div>
          {!bundle || bundle.results.length === 0 ? <EmptyState title="No finalized match results yet" /> : (
            <div className="tr-table-wrap">
              <table className="tr-table">
                <thead><tr><th>Match</th><th>Team A</th><th>Team B</th><th>Winner</th><th>Reason</th><th>Verified At</th><th>Dispute</th></tr></thead>
                <tbody>
                  {bundle.results.map((r) => (
                    <tr key={r.id}>
                      <td><strong>{r.matchId}</strong></td>
                      <td>{r.teamAName} ({r.teamAResult?.primaryScore ?? 0})</td>
                      <td>{r.teamBName} ({r.teamBResult?.primaryScore ?? 0})</td>
                      <td><strong>{r.winnerTeamName || 'Tie-breaker'}</strong></td>
                      <td>{r.decisionReason}</td>
                      <td>{r.verifiedAt ? new Date(r.verifiedAt).toLocaleString() : '—'}</td>
                      <td>
                        <button type="button" className="btn btn-sm btn-secondary" onClick={() => {
                          setDisputeTarget(r);
                          setDisputeScoreA(String(r.teamAResult?.primaryScore ?? ''));
                          setDisputeScoreB(String(r.teamBResult?.primaryScore ?? ''));
                        }}>Review</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 9. QUALIFICATION MANAGER */}
      {tab === 'qualification' && (
        <div className="tr-card">
          <div className="tr-card-head">
            <h3 className="tr-card-title">Qualification Manager</h3>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy || !bundle} onClick={handleAdvanceQualified}>Advance Qualified to Knockout</button>
          </div>
          {standings.length === 0 ? <EmptyState title="No standings available" /> : (
            <div className="tr-grid-3">
              {standings.map((r) => (
                <div key={r.teamId} className="tr-card" style={{ padding: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <strong>#{r.position} {r.teamName}</strong>
                    <span className={`tr-pill ${r.qualificationStatus === 'Qualified' ? 'live' : 'muted'}`}>{r.qualificationStatus}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--adm-text-secondary)', marginTop: 4 }}>{r.points} pts · Diff {r.scoreDiff}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 10. WINNER DECLARATION */}
      {tab === 'winners' && (
        <div className="tr-card">
          <h3 className="tr-card-title" style={{ marginBottom: 14 }}>Grand Final & Winner Declaration</h3>
          {!bundle ? <EmptyState title="Select a tournament first" /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="tr-form-grid">
                <div className="tr-field"><label>Champion Team *</label>
                  <select className="tr-select" value={championId} onChange={(e) => setChampionId(e.target.value)}>
                    <option value="">Select Champion</option>
                    {bundle.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </div>
                <div className="tr-field"><label>Runner-Up</label>
                  <select className="tr-select" value={runnerUpId} onChange={(e) => setRunnerUpId(e.target.value)}>
                    <option value="">Select Runner-Up</option>
                    {bundle.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </div>
                <div className="tr-field"><label>Third Place (Optional)</label>
                  <select className="tr-select" value={thirdId} onChange={(e) => setThirdId(e.target.value)}>
                    <option value="">Select Third Place</option>
                    {bundle.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </div>
              </div>
              <button type="button" className="btn btn-primary" style={{ width: 'fit-content' }} disabled={busy || !championId} onClick={handleDeclareChampion}>
                <FiAward /> Verify & Publish Champion
              </button>
              {bundle.tournament.championTeamName && (
                <div className="tr-trophy-card">
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#b45309' }}>OFFICIAL TOURNAMENT CHAMPION</div>
                  <div style={{ fontSize: 28, fontWeight: 800, marginTop: 4 }}>{bundle.tournament.championTeamName}</div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 11. ANALYTICS */}
      {tab === 'analytics' && (
        <div className="tr-card">
          <div className="tr-card-head">
            <h3 className="tr-card-title">Tournament Analytics</h3>
            <div style={{ display: 'flex', gap: 8 }}>
              {bundle && <button type="button" className="btn btn-sm btn-secondary" onClick={() => downloadCsv(`${bundle.tournament.id}-results.csv`, exportTournamentResultsCsv(bundle.matches))}><FiDownload /> CSV</button>}
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => window.print()}><FiPrinter /> Print / PDF</button>
            </div>
          </div>
          {!analyticsChart ? <EmptyState title="No analytics data yet" /> : (
            <div style={{ height: 280, position: 'relative' }}>
              <Bar data={analyticsChart} options={{ responsive: true, maintainAspectRatio: false }} />
            </div>
          )}
        </div>
      )}

      {/* 12. AWARDS & CERTIFICATES */}
      {tab === 'awards' && (
        <div className="tr-card">
          <div className="tr-card-head">
            <h3 className="tr-card-title">Awards & Printable Certificates</h3>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => window.print()}><FiPrinter /> Print Certificates</button>
          </div>
          {!computedAwards ? <EmptyState title="No award data yet" /> : (
            <div className="tr-grid-3">
              <div className="tr-cert-card"><div className="tr-pill warn">Champion</div><h4>{computedAwards.champion?.name || 'Pending'}</h4></div>
              <div className="tr-cert-card"><div className="tr-pill info">Runner-Up</div><h4>{computedAwards.runnerUp?.name || 'Pending'}</h4></div>
              <div className="tr-cert-card"><div className="tr-pill muted">Third Place</div><h4>{computedAwards.thirdPlace?.name || '—'}</h4></div>
              {Object.entries(computedAwards.individual || {}).map(([key, p]) => (
                <div key={key} className="tr-cert-card">
                  <div className="tr-pill live">{key.replace(/([A-Z])/g, ' $1').toUpperCase()}</div>
                  <h4 style={{ margin: '8px 0 4px' }}>{p?.studentName || 'Pending'}</h4>
                  <div style={{ fontSize: 12, color: 'var(--adm-text-secondary)' }}>{p ? `${p.teamName} · ${p.avgWpm} WPM · ${p.avgAcc}%` : 'Awaiting verified attempts'}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 13. TOURNAMENT HISTORY */}
      {tab === 'history' && (
        <div className="tr-card">
          <h3 className="tr-card-title" style={{ marginBottom: 12 }}>Tournament History</h3>
          {tournaments.length === 0 ? <EmptyState title="No tournaments recorded" /> : (
            <div className="tr-table-wrap">
              <table className="tr-table">
                <thead><tr><th>Name</th><th>Format</th><th>Dates</th><th>Teams</th><th>Champion</th><th>Status</th></tr></thead>
                <tbody>
                  {tournaments.map((t) => (
                    <tr key={t.id}>
                      <td><strong>{t.name}</strong></td>
                      <td>{t.format?.replaceAll('_', ' ')}</td>
                      <td>{t.startDate} → {t.endDate}</td>
                      <td>{t.teamCount || 0}</td>
                      <td>{t.championTeamName || '—'}</td>
                      <td><span className="tr-pill muted">{t.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 14. TOURNAMENT SETTINGS */}
      {tab === 'settings' && (
        <form className="tr-card" onSubmit={handleSaveSettings}>
          <div className="tr-card-head">
            <h3 className="tr-card-title">Tournament Settings</h3>
            <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !settingsForm}><FiSave /> Save Settings</button>
          </div>
          {!settingsForm ? <EmptyState title="Select a tournament first" /> : (
            <div className="tr-form-grid">
              <div className="tr-field"><label>Points per Win</label><input className="tr-input" type="number" value={settingsForm.pointsWin ?? 3} onChange={(e) => setSettingsForm((s) => ({ ...s, pointsWin: Number(e.target.value) }))} /></div>
              <div className="tr-field"><label>Points per Draw</label><input className="tr-input" type="number" value={settingsForm.pointsDraw ?? 1} onChange={(e) => setSettingsForm((s) => ({ ...s, pointsDraw: Number(e.target.value) }))} /></div>
              <div className="tr-field"><label>Points per Loss</label><input className="tr-input" type="number" value={settingsForm.pointsLoss ?? 0} onChange={(e) => setSettingsForm((s) => ({ ...s, pointsLoss: Number(e.target.value) }))} /></div>
              <div className="tr-field"><label>Rest Period (min)</label><input className="tr-input" type="number" value={settingsForm.restPeriodMinutes ?? 20} onChange={(e) => setSettingsForm((s) => ({ ...s, restPeriodMinutes: Number(e.target.value) }))} /></div>
              <div className="tr-field"><label>Daily Match Limit / Team</label><input className="tr-input" type="number" value={settingsForm.dailyMatchLimitPerTeam ?? 4} onChange={(e) => setSettingsForm((s) => ({ ...s, dailyMatchLimitPerTeam: Number(e.target.value) }))} /></div>
              <div className="tr-field"><label>Lab Capacity</label><input className="tr-input" type="number" value={settingsForm.defaultLabCapacity ?? 40} onChange={(e) => setSettingsForm((s) => ({ ...s, defaultLabCapacity: Number(e.target.value) }))} /></div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={settingsForm.autoAdvance !== false} onChange={(e) => setSettingsForm((s) => ({ ...s, autoAdvance: e.target.checked }))} /> Auto-advance winners
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={settingsForm.allowSubstitutionsBetweenRounds !== false} onChange={(e) => setSettingsForm((s) => ({ ...s, allowSubstitutionsBetweenRounds: e.target.checked }))} /> Allow subs between rounds
              </label>
            </div>
          )}
        </form>
      )}

      {/* Reschedule Modal */}
      {rescheduleTarget && (
        <div className="sg-modal-backdrop" onClick={() => setRescheduleTarget(null)}>
          <div className="sg-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <h3 className="tr-card-title" style={{ marginBottom: 12 }}>Reschedule {rescheduleTarget.matchId || rescheduleTarget.id}</h3>
            <form onSubmit={handleRescheduleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="tr-field"><label>New Date & Time</label><input className="tr-input" type="datetime-local" required value={rescheduleTime} onChange={(e) => setRescheduleTime(e.target.value)} /></div>
              <div className="tr-field"><label>Venue / Lab</label><input className="tr-input" value={rescheduleVenue} onChange={(e) => setRescheduleVenue(e.target.value)} /></div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setRescheduleTarget(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>Save</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dispute / Review Modal */}
      {disputeTarget && (
        <div className="sg-modal-backdrop" onClick={() => setDisputeTarget(null)}>
          <div className="sg-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
            <h3 className="tr-card-title" style={{ marginBottom: 12 }}>Review / Dispute Match {disputeTarget.matchId}</h3>
            <form onSubmit={handleDisputeSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="tr-form-grid">
                <div className="tr-field"><label>{disputeTarget.teamAName} Score</label><input className="tr-input" type="number" step="0.1" value={disputeScoreA} onChange={(e) => setDisputeScoreA(e.target.value)} /></div>
                <div className="tr-field"><label>{disputeTarget.teamBName} Score</label><input className="tr-input" type="number" step="0.1" value={disputeScoreB} onChange={(e) => setDisputeScoreB(e.target.value)} /></div>
              </div>
              <div className="tr-field"><label>Audit Reason *</label><textarea className="tr-textarea" required rows={3} value={disputeNote} onChange={(e) => setDisputeNote(e.target.value)} placeholder="Explain correction or dispute ruling..." /></div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setDisputeTarget(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>Log Resolution</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
