import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, Doughnut } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  ArcElement,
  BarElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
} from 'chart.js';
import {
  FiActivity,
  FiArchive,
  FiAward,
  FiBarChart2,
  FiClock,
  FiEdit2,
  FiEye,
  FiGitMerge,
  FiLayers,
  FiPlay,
  FiPlus,
  FiRefreshCw,
  FiSave,
  FiSettings,
  FiShuffle,
  FiTrendingUp,
  FiUsers,
  FiX,
} from 'react-icons/fi';
import { useAuth } from '../../context/AuthContext';
import {
  LANGUAGE_TRACKS,
  generateCompetitorMatches,
  normalizeSettings,
  normalizeTrackKey,
  toMillis,
} from '../../lib/smartGroupsEngine';
import {
  fetchSmartGroupsWorkspace,
  fetchVerifiedResultsForInstitute,
  initializeDefaultGroupsForTrack,
  manageGroupAction,
  persistGeneratedMatches,
  reconcileTrack,
  saveMatchmakingSettings,
} from '../../lib/smartGroupsService';
import { DashboardSkeleton, EmptyState, ErrorState } from '../../components/admin/DashboardStates';
import SmartGroupsCompetitionModal from '../../components/admin/SmartGroupsCompetitionModal';
import './smartGroups.css';

ChartJS.register(ArcElement, BarElement, CategoryScale, LinearScale, Tooltip, Legend);

const TABS = [
  { id: 'overview', label: 'Overview', icon: FiActivity },
  { id: 'groups', label: 'Performance Groups', icon: FiLayers },
  { id: 'matching', label: 'Competitor Matching', icon: FiShuffle },
  { id: 'leaderboards', label: 'Group Leaderboards', icon: FiAward },
  { id: 'competitions', label: 'Group Competitions', icon: FiPlay },
  { id: 'history', label: 'Movement History', icon: FiClock },
  { id: 'analytics', label: 'Group Analytics', icon: FiBarChart2 },
  { id: 'settings', label: 'Automation Settings', icon: FiSettings },
];

export default function SmartGroups() {
  const { user, userData } = useAuth();
  const instituteId = userData?.instituteId || user?.uid || '';

  const [activeTab, setActiveTab] = useState('overview');
  const [trackKey, setTrackKey] = useState('english');
  const [workspace, setWorkspace] = useState(null);
  const [verifiedResults, setVerifiedResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);

  // Group CRUD modal state
  const [groupModal, setGroupModal] = useState(null); // { mode: 'create'|'edit'|'merge', group? }
  const [groupForm, setGroupForm] = useState({ name: '', minWpm: 0, maxWpm: '', minAccuracy: 0, color: '#2563eb', order: 10, description: '', targetGroupId: '' });

  // Matching tab state
  const [matchMode, setMatchMode] = useState('1v1');
  const [smallGroupSize, setSmallGroupSize] = useState(4);
  const [showCompModal, setShowCompModal] = useState(false);
  const [compModalSeed, setCompModalSeed] = useState({ group: null, participantIds: [], mode: 'full_group' });

  // Leaderboard tab state
  const [lbGroupId, setLbGroupId] = useState('');
  const [lbTimeframe, setLbTimeframe] = useState('all');
  const [lbStartDate, setLbStartDate] = useState('');
  const [lbEndDate, setLbEndDate] = useState('');
  const [lbSort, setLbSort] = useState('overall');

  // History filters
  const [histSearch, setHistSearch] = useState('');
  const [histMode, setHistMode] = useState('');
  const [histType, setHistType] = useState('');

  // Settings & dry-run state
  const [settingsDraft, setSettingsDraft] = useState(null);
  const [dryRunResult, setDryRunResult] = useState(null);

  const loadWorkspace = useCallback(async () => {
    if (!instituteId) return;
    setLoading(true);
    setError('');
    try {
      const [ws, results] = await Promise.all([
        fetchSmartGroupsWorkspace(instituteId, trackKey),
        fetchVerifiedResultsForInstitute(instituteId),
      ]);
      setWorkspace(ws);
      setVerifiedResults(results);
      setSettingsDraft(ws.settings);
      if (!lbGroupId && ws.trackGroups.length > 0) {
        const firstActive = ws.trackGroups.find((g) => !g.archived && !g.isProvisional) || ws.trackGroups[0];
        if (firstActive) setLbGroupId(firstActive.id);
      }
    } catch (err) {
      const isPerm = err?.code === 'permission-denied' || String(err?.message || '').toLowerCase().includes('permission');
      setError(
        isPerm
          ? 'permission-denied::Firestore rules for Smart Groups are not published yet. Copy firestore.spark.rules into Firebase Console (ztypers-testing → Firestore Database → Rules) and click Publish, then retry.'
          : (err?.message || 'Failed to load Smart Groups data.'),
      );
    } finally {
      setLoading(false);
    }
  }, [instituteId, trackKey, lbGroupId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const trackGroups = useMemo(
    () => (workspace?.groups || []).filter((g) => g.trackKey === trackKey).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [workspace, trackKey],
  );
  const activeTrackGroups = useMemo(() => trackGroups.filter((g) => !g.archived), [trackGroups]);
  const trackProfiles = useMemo(() => (workspace?.profiles || []).filter((p) => p.trackKey === trackKey), [workspace, trackKey]);
  const trackMemberships = useMemo(() => (workspace?.memberships || []).filter((m) => m.trackKey === trackKey), [workspace, trackKey]);
  const trackHistory = useMemo(() => (workspace?.history || []).filter((h) => h.trackKey === trackKey), [workspace, trackKey]);

  const liveSuggestions = useMemo(() => {
    if (!workspace) return [];
    if (['1v1', '2v2', 'small_group'].includes(matchMode)) {
      return generateCompetitorMatches(trackProfiles, workspace.settings, { mode: matchMode, trackKey, groupSize: smallGroupSize });
    }
    return [];
  }, [workspace, trackProfiles, matchMode, trackKey, smallGroupSize]);

  // Overview KPIs — 100% from real Firestore records
  const kpis = useMemo(() => {
    const totalStudents = workspace?.students?.length || 0;
    const classified = trackMemberships.filter((m) => {
      const grp = trackGroups.find((g) => g.id === m.groupId);
      return grp && !grp.isProvisional && !grp.archived;
    }).length;
    const unclassified = Math.max(0, totalStudents - classified);
    const promotions = trackHistory.filter((h) => h.changeType === 'promotion').length;
    const reassignments = trackHistory.filter((h) => h.changeType === 'reassignment').length;
    const activeProfiles = trackProfiles.filter((p) => !p.isProvisional && p.eligibleCount > 0);
    const avgWpm = activeProfiles.length
      ? Math.round((activeProfiles.reduce((s, p) => s + Number(p.avgNetWpm || 0), 0) / activeProfiles.length) * 10) / 10
      : 0;
    const avgAcc = activeProfiles.length
      ? Math.round((activeProfiles.reduce((s, p) => s + Number(p.avgAccuracy || 0), 0) / activeProfiles.length) * 10) / 10
      : 0;
    const pairCount = workspace
      ? generateCompetitorMatches(trackProfiles, workspace.settings, { mode: '1v1', trackKey }).length
      : 0;
    const inactiveCount = trackProfiles.filter((p) => p.isInactive).length;

    return { totalStudents, classified, unclassified, promotions, reassignments, avgWpm, avgAcc, pairCount, inactiveCount };
  }, [workspace, trackGroups, trackMemberships, trackProfiles, trackHistory, trackKey]);

  const distributionChartData = useMemo(() => {
    const labels = activeTrackGroups.map((g) => g.name);
    const counts = activeTrackGroups.map((g) => trackMemberships.filter((m) => m.groupId === g.id).length);
    const colors = activeTrackGroups.map((g) => g.color || '#2563eb');
    return {
      labels,
      datasets: [{ label: 'Students', data: counts, backgroundColor: colors, borderRadius: 6 }],
    };
  }, [activeTrackGroups, trackMemberships]);

  const avgStatsChartData = useMemo(() => {
    const labels = activeTrackGroups.map((g) => g.name);
    const wpmData = activeTrackGroups.map((g) => {
      const members = trackMemberships.filter((m) => m.groupId === g.id);
      return members.length ? Math.round((members.reduce((s, m) => s + Number(m.avgNetWpm || 0), 0) / members.length) * 10) / 10 : 0;
    });
    const accData = activeTrackGroups.map((g) => {
      const members = trackMemberships.filter((m) => m.groupId === g.id);
      return members.length ? Math.round((members.reduce((s, m) => s + Number(m.avgAccuracy || 0), 0) / members.length) * 10) / 10 : 0;
    });
    return {
      labels,
      datasets: [
        { label: 'Avg WPM', data: wpmData, backgroundColor: '#2563eb', borderRadius: 6 },
        { label: 'Avg Accuracy %', data: accData, backgroundColor: '#16a34a', borderRadius: 6 },
      ],
    };
  }, [activeTrackGroups, trackMemberships]);

  const movementMixData = useMemo(() => ({
    labels: ['Initial', 'Promotions', 'Reassignments', 'Manual'],
    datasets: [{
      data: [
        trackHistory.filter((h) => h.changeType === 'initial').length,
        trackHistory.filter((h) => h.changeType === 'promotion').length,
        trackHistory.filter((h) => h.changeType === 'reassignment').length,
        trackHistory.filter((h) => h.assignmentMode === 'manual').length,
      ],
      backgroundColor: ['#64748b', '#16a34a', '#d97706', '#2563eb'],
    }],
  }), [trackHistory]);

  // Leaderboard rows (verified results only + timeframe + historical membership preservation)
  const leaderboardRows = useMemo(() => {
    if (!workspace) return [];
    const now = Date.now();
    const minMs = lbTimeframe === 'daily'
      ? now - 86400000
      : lbTimeframe === 'weekly'
        ? now - 7 * 86400000
        : lbTimeframe === 'monthly'
          ? now - 30 * 86400000
          : lbTimeframe === 'custom' && lbStartDate
            ? Date.parse(lbStartDate)
            : 0;
    const maxMs = lbTimeframe === 'custom' && lbEndDate ? Date.parse(lbEndDate) + 86399999 : Infinity;

    const currentMemberIds = new Set(trackMemberships.filter((m) => !lbGroupId || m.groupId === lbGroupId).map((m) => m.studentId));
    const profileMap = new Map(trackProfiles.map((p) => [p.studentId, p]));

    const byStudent = new Map();
    for (const r of verifiedResults) {
      if (!r.verified || r.disqualified) continue;
      if (normalizeTrackKey(r.language, r.keyboardLayout) !== trackKey) continue;
      const ts = toMillis(r.completedAt);
      if (minMs > 0 && (!Number.isFinite(ts) || ts < minMs)) continue;
      if (Number.isFinite(maxMs) && Number.isFinite(ts) && ts > maxMs) continue;

      const belongsHistorically = lbGroupId && r.historicalGroupId
        ? r.historicalGroupId === lbGroupId
        : currentMemberIds.has(r.studentId);
      if (!belongsHistorically) continue;

      const existing = byStudent.get(r.studentId) || {
        studentId: r.studentId,
        studentName: r.studentName || profileMap.get(r.studentId)?.studentName || r.studentId,
        wpms: [],
        accs: [],
        tests: 0,
      };
      existing.wpms.push(Number(r.wpm) || 0);
      existing.accs.push(Number(r.accuracy) || 0);
      existing.tests++;
      byStudent.set(r.studentId, existing);
    }

    const rows = [...byStudent.values()].map((item) => {
      const avgWpm = item.wpms.reduce((a, b) => a + b, 0) / item.wpms.length;
      const avgAcc = item.accs.reduce((a, b) => a + b, 0) / item.accs.length;
      const prof = profileMap.get(item.studentId);
      return {
        studentId: item.studentId,
        studentName: item.studentName,
        avgWpm: Math.round(avgWpm * 10) / 10,
        bestWpm: Math.round(Math.max(...item.wpms) * 10) / 10,
        avgAcc: Math.round(avgAcc * 10) / 10,
        score: Math.round((avgWpm * (avgAcc / 100)) * 10) / 10,
        consistency: prof?.consistency ?? 0,
        improvement: prof?.improvementTrend ?? 0,
        tests: item.tests,
      };
    });

    if (lbSort === 'accuracy') rows.sort((a, b) => b.avgAcc - a.avgAcc || b.avgWpm - a.avgWpm);
    else if (lbSort === 'improved') rows.sort((a, b) => b.improvement - a.improvement || b.avgWpm - a.avgWpm);
    else if (lbSort === 'consistency') rows.sort((a, b) => b.consistency - a.consistency || b.avgWpm - a.avgWpm);
    else rows.sort((a, b) => b.score - a.score || b.avgAcc - a.avgAcc);
    return rows;
  }, [workspace, verifiedResults, trackKey, trackMemberships, trackProfiles, lbGroupId, lbTimeframe, lbStartDate, lbEndDate, lbSort]);

  const filteredHistory = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return trackHistory.filter((h) => {
      if (histMode && h.assignmentMode !== histMode) return false;
      if (histType && h.changeType !== histType) return false;
      if (q && ![h.studentName, h.studentId, h.previousGroupName, h.newGroupName, h.reason].some((v) => String(v || '').toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [trackHistory, histSearch, histMode, histType]);

  const groupCompetitions = useMemo(
    () => (workspace?.competitions || []).filter((c) => c.source === 'smart_groups' || c.groupId),
    [workspace],
  );

  // Actions
  const handleInitDefaults = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await initializeDefaultGroupsForTrack(instituteId, trackKey);
      setNotice({ type: 'success', text: `Default performance groups created for ${trackKey.replace('_', ' ')}.` });
      await loadWorkspace();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Failed to initialize default groups.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRunReconcile = async (dryRun = false) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await reconcileTrack({
        instituteId,
        trackKey,
        dryRun,
        settingsOverride: dryRun ? settingsDraft : null,
        actorUid: user?.uid || 'admin',
      });
      if (dryRun) {
        setDryRunResult(res.summary);
        setNotice({ type: 'info', text: `Dry-run complete: ${res.summary.initial} initial, ${res.summary.promotions} promotions, ${res.summary.reassignments} reassignments, ${res.summary.blocked} locked.` });
      } else {
        setDryRunResult(null);
        setNotice({ type: 'success', text: `Groups updated: ${res.summary.initial} initial, ${res.summary.promotions} promoted, ${res.summary.reassignments} reassigned, ${res.summary.blocked} protected.` });
        await loadWorkspace();
      }
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Reconciliation failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMatches = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await persistGeneratedMatches({
        instituteId,
        trackKey,
        mode: matchMode,
        groupSize: smallGroupSize,
        profiles: trackProfiles,
        settings: workspace.settings,
        actorUid: user?.uid || 'admin',
      });
      setNotice({ type: 'success', text: `Saved ${res.matches.length} fair match suggestion(s) for ${trackKey.replace('_', ' ')}.` });
      await loadWorkspace();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Unable to generate matches.' });
    } finally {
      setBusy(false);
    }
  };

  const handleGroupModalSubmit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      if (groupModal.mode === 'create') {
        await manageGroupAction({ instituteId, action: 'create', payload: { ...groupForm, trackKey }, actorUid: user?.uid || 'admin' });
        setNotice({ type: 'success', text: `Created group "${groupForm.name}".` });
      } else if (groupModal.mode === 'edit') {
        await manageGroupAction({ instituteId, action: 'update', groupId: groupModal.group.id, payload: groupForm, actorUid: user?.uid || 'admin' });
        setNotice({ type: 'success', text: `Updated group "${groupForm.name}".` });
      } else if (groupModal.mode === 'merge') {
        const res = await manageGroupAction({ instituteId, action: 'merge', groupId: groupModal.group.id, payload: { targetGroupId: groupForm.targetGroupId }, actorUid: user?.uid || 'admin' });
        setNotice({ type: 'success', text: `Merged ${res.movedCount || 0} member(s) and archived source group.` });
      }
      setGroupModal(null);
      await loadWorkspace();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Group operation failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveToggle = async (group) => {
    setBusy(true);
    setNotice(null);
    try {
      await manageGroupAction({ instituteId, action: 'archive', groupId: group.id, payload: { archived: !group.archived }, actorUid: user?.uid || 'admin' });
      setNotice({ type: 'success', text: group.archived ? `Restored "${group.name}".` : `Archived "${group.name}".` });
      await loadWorkspace();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Archive action failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const normalized = normalizeSettings(settingsDraft);
      await saveMatchmakingSettings(instituteId, normalized, user?.uid || 'admin');
      setSettingsDraft(normalized);
      setNotice({ type: 'success', text: 'Automation settings saved. Run Dry-Run Preview before reconciling groups.' });
      await loadWorkspace();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Failed to save settings.' });
    } finally {
      setBusy(false);
    }
  };

  const openCreateCompetition = (group = null, participantIds = [], mode = 'full_group') => {
    setCompModalSeed({ group, participantIds, mode });
    setShowCompModal(true);
  };

  if (loading && !workspace) {
    return (
      <div className="sg-page">
        <DashboardSkeleton height={34} width={300} />
        <div className="sg-kpi-grid">
          <DashboardSkeleton height={92} /><DashboardSkeleton height={92} /><DashboardSkeleton height={92} /><DashboardSkeleton height={92} />
        </div>
        <DashboardSkeleton height={340} />
      </div>
    );
  }

  if (error) {
    const isPermError = error.startsWith('permission-denied::');
    return (
      <ErrorState
        permissionDenied={isPermError}
        message={isPermError ? error.replace('permission-denied::', '') : error}
        onRetry={loadWorkspace}
      />
    );
  }

  return (
    <div className="sg-page">
      {/* Header */}
      <div className="sg-header">
        <div>
          <h1 className="sg-title"><FiLayers style={{ color: 'var(--adm-primary)' }} /> Smart Groups & Matchmaking</h1>
          <p className="sg-subtitle">Virtual performance tiers and fair competitor matching — original institute batches remain untouched.</p>
        </div>

        <div className="sg-header-actions">
          <select className="sg-select" value={trackKey} onChange={(e) => { setTrackKey(e.target.value); setLbGroupId(''); }} aria-label="Language and layout track">
            {LANGUAGE_TRACKS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
          <button type="button" className="btn btn-sm btn-secondary" onClick={loadWorkspace} disabled={busy}><FiRefreshCw /> Refresh</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => handleRunReconcile(false)} disabled={busy}>
            <FiShuffle /> {busy ? 'Working...' : 'Sync Groups'}
          </button>
        </div>
      </div>

      {notice && (
        <div className={`sg-notice ${notice.type}`}>
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}><FiX /></button>
        </div>
      )}

      {/* Tabs */}
      <div className="sg-tabs" role="tablist">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              className={`sg-tab ${activeTab === t.id ? 'active' : ''}`}
              onClick={() => setActiveTab(t.id)}
            >
              <Icon size={14} /> {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. OVERVIEW */}
      {activeTab === 'overview' && (
        <>
          <div className="sg-kpi-grid">
            <div className="sg-kpi"><div className="sg-kpi-label">Classified Students <FiUsers /></div><div className="sg-kpi-value">{kpis.classified}</div><div className="sg-kpi-sub">of {kpis.totalStudents} total students</div></div>
            <div className="sg-kpi"><div className="sg-kpi-label">Active Groups <FiLayers /></div><div className="sg-kpi-value">{activeTrackGroups.filter((g) => !g.isProvisional).length}</div><div className="sg-kpi-sub">{trackKey.replace('_', ' ')} track</div></div>
            <div className="sg-kpi"><div className="sg-kpi-label">Unclassified / Provisional</div><div className="sg-kpi-value">{kpis.unclassified}</div><div className="sg-kpi-sub">Awaiting verified tests</div></div>
            <div className="sg-kpi"><div className="sg-kpi-label">Promotions <FiTrendingUp /></div><div className="sg-kpi-value">{kpis.promotions}</div><div className="sg-kpi-sub">{kpis.reassignments} reassignments</div></div>
            <div className="sg-kpi"><div className="sg-kpi-label">Available Pairs <FiShuffle /></div><div className="sg-kpi-value">{kpis.pairCount}</div><div className="sg-kpi-sub">Equal-skill 1 vs 1</div></div>
            <div className="sg-kpi"><div className="sg-kpi-label">Avg WPM / Accuracy</div><div className="sg-kpi-value">{kpis.avgWpm}</div><div className="sg-kpi-sub">{kpis.avgAcc}% verified accuracy</div></div>
          </div>

          {activeTrackGroups.length === 0 && (
            <div className="sg-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <strong>No performance groups initialized for {trackKey.replace('_', ' ')} yet.</strong>
                <div style={{ fontSize: 12.5, color: 'var(--adm-text-secondary)' }}>Create the 6 default skill tiers (Foundation to Elite) plus Provisional Typers.</div>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={handleInitDefaults} disabled={busy}><FiPlus /> Initialize Default Groups</button>
            </div>
          )}

          <div className="sg-grid-2">
            <div className="sg-card">
              <div className="sg-card-head"><h3 className="sg-card-title"><FiBarChart2 /> Group Distribution</h3></div>
              {activeTrackGroups.length === 0 ? (
                <EmptyState title="No groups yet" message="Initialize default groups to view student distribution." />
              ) : (
                <div className="sg-chart-box">
                  <Bar data={distributionChartData} options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }} />
                </div>
              )}
            </div>

            <div className="sg-card">
              <div className="sg-card-head"><h3 className="sg-card-title"><FiClock /> Recent Group Movements</h3></div>
              {trackHistory.length === 0 ? (
                <EmptyState title="No movements recorded yet" message="Run Sync Groups once students complete verified typing tests." />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {trackHistory.slice(0, 6).map((h) => (
                    <div key={h.id} className="sg-match-card" style={{ padding: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: 12.5 }}>{h.studentName}</strong>
                        <span className={`sg-pill ${h.changeType === 'promotion' ? 'ok' : h.changeType === 'reassignment' ? 'warn' : 'info'}`}>{h.changeType}</span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--adm-text-secondary)' }}>
                        {h.previousGroupName} → {h.newGroupName} · Score {h.updatedSkillScore}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="sg-card">
            <div className="sg-card-head">
              <h3 className="sg-card-title"><FiPlay /> Suggested Competitions</h3>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => openCreateCompetition()}><FiPlus /> Create Competition</button>
            </div>
            {liveSuggestions.length === 0 ? (
              <EmptyState title="No equal-skill matches available" message="Matches appear automatically when eligible students fall within your WPM and accuracy tolerances." />
            ) : (
              <div className="sg-grid-2">
                {liveSuggestions.slice(0, 4).map((m) => (
                  <div key={m.id} className="sg-match-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span className="sg-pill ok">{m.compatibilityScore}% compatibility</span>
                      <span style={{ fontSize: 11.5, color: 'var(--adm-text-secondary)' }}>±{m.wpmDiff} WPM</span>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{m.participants.map((p) => p.studentName).join(' vs ')}</div>
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => openCreateCompetition(null, m.participantIds, m.mode)}>Launch Match</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* 2. PERFORMANCE GROUPS */}
      {activeTab === 'groups' && (
        <div className="sg-card">
          <div className="sg-card-head">
            <h3 className="sg-card-title">Performance Groups ({trackGroups.length})</h3>
            <div className="sg-toolbar">
              {activeTrackGroups.length === 0 && (
                <button type="button" className="btn btn-sm btn-secondary" onClick={handleInitDefaults} disabled={busy}>Initialize Defaults</button>
              )}
              <button type="button" className="btn btn-sm btn-primary" onClick={() => {
                setGroupForm({ name: '', minWpm: 0, maxWpm: '', minAccuracy: 0, color: '#2563eb', order: activeTrackGroups.length + 1, description: '', targetGroupId: '' });
                setGroupModal({ mode: 'create' });
              }}>
                <FiPlus /> New Group
              </button>
            </div>
          </div>

          {trackGroups.length === 0 ? (
            <EmptyState title="No groups created yet" message="Initialize default tiers or create a custom performance group." />
          ) : (
            <div className="sg-group-grid">
              {trackGroups.map((g) => {
                const members = trackMemberships.filter((m) => m.groupId === g.id);
                const avgWpm = members.length ? Math.round((members.reduce((s, m) => s + Number(m.avgNetWpm || 0), 0) / members.length) * 10) / 10 : 0;
                const avgAcc = members.length ? Math.round((members.reduce((s, m) => s + Number(m.avgAccuracy || 0), 0) / members.length) * 10) / 10 : 0;
                return (
                  <div key={g.id} className="sg-group-card" style={{ opacity: g.archived ? 0.6 : 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>{g.name}</div>
                        <span className="sg-group-band" style={{ background: `${g.color || '#2563eb'}1a`, color: g.color || '#2563eb', marginTop: 4 }}>
                          {g.isProvisional ? 'Provisional' : `${g.minWpm}${g.maxWpm == null ? '+' : `–${g.maxWpm}`} WPM`}
                        </span>
                      </div>
                      {g.archived && <span className="sg-pill muted">Archived</span>}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--adm-text-secondary)' }}>{g.description || 'Virtual skill-based group.'}</div>
                    <div style={{ display: 'flex', gap: 12, fontSize: 12.5 }}>
                      <span><strong>{members.length}</strong> members</span>
                      <span><strong>{avgWpm}</strong> WPM</span>
                      <span><strong>{avgAcc}%</strong> acc</span>
                    </div>
                    <div className="sg-toolbar" style={{ marginTop: 4 }}>
                      <Link to={`/admin/smart-groups/${g.id}`} className="btn btn-sm btn-primary"><FiEye /> View</Link>
                      <button type="button" className="btn btn-sm btn-secondary" onClick={() => {
                        setGroupForm({ name: g.name, minWpm: g.minWpm ?? 0, maxWpm: g.maxWpm ?? '', minAccuracy: g.minAccuracy ?? 0, color: g.color || '#2563eb', order: g.order ?? 1, description: g.description || '', targetGroupId: '' });
                        setGroupModal({ mode: 'edit', group: g });
                      }}><FiEdit2 /> Edit</button>
                      {!g.archived && !g.isProvisional && (
                        <button type="button" className="btn btn-sm btn-secondary" onClick={() => {
                          const target = activeTrackGroups.find((t) => t.id !== g.id && !t.isProvisional);
                          setGroupForm((f) => ({ ...f, targetGroupId: target?.id || '' }));
                          setGroupModal({ mode: 'merge', group: g });
                        }}><FiGitMerge /> Merge</button>
                      )}
                      <button type="button" className="btn btn-sm btn-secondary" onClick={() => handleArchiveToggle(g)}><FiArchive /> {g.archived ? 'Restore' : 'Archive'}</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 3. COMPETITOR MATCHING */}
      {activeTab === 'matching' && (
        <div className="sg-card">
          <div className="sg-card-head">
            <h3 className="sg-card-title"><FiShuffle /> Intelligent Competitor Matching</h3>
            <div className="sg-toolbar">
              <select className="sg-select" value={matchMode} onChange={(e) => setMatchMode(e.target.value)}>
                <option value="1v1">1 vs 1 Duel</option>
                <option value="2v2">2 vs 2 Team</option>
                <option value="small_group">Small Group</option>
                <option value="full_group">Entire Performance Group</option>
                <option value="group_vs_group">Group vs Group</option>
                <option value="custom">Custom Selected Competitors</option>
              </select>
              {matchMode === 'small_group' && (
                <input className="sg-input" type="number" min="2" max="8" style={{ width: 80 }} value={smallGroupSize} onChange={(e) => setSmallGroupSize(Number(e.target.value))} />
              )}
              {['1v1', '2v2', 'small_group'].includes(matchMode) && (
                <button type="button" className="btn btn-sm btn-secondary" onClick={handleSaveMatches} disabled={busy}>Save Suggestions</button>
              )}
              <button type="button" className="btn btn-sm btn-primary" onClick={() => openCreateCompetition(null, [], matchMode)}><FiPlay /> Custom Competition</button>
            </div>
          </div>

          <div className="sg-notice info" style={{ marginBottom: 14 }}>
            <span>
              Matching rules: max ±{workspace?.settings?.matchWpmTolerance} WPM difference, max ±{workspace?.settings?.matchAccuracyTolerance}% accuracy difference, identical language & layout track, zero duplicate participants.
            </span>
          </div>

          {['full_group', 'group_vs_group', 'custom'].includes(matchMode) ? (
            <div className="sg-card" style={{ background: 'var(--adm-surface-alt)' }}>
              <p style={{ margin: '0 0 10px', fontSize: 13 }}>
                Launch a <strong>{matchMode.replaceAll('_', ' ')}</strong> competition directly with frozen skill snapshots and live arena tracking.
              </p>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => openCreateCompetition(null, [], matchMode)}><FiPlay /> Configure & Launch</button>
            </div>
          ) : liveSuggestions.length === 0 ? (
            <EmptyState
              title="No suitable opponents found"
              message="No active classified students currently meet the WPM and accuracy matching tolerances for this track."
            />
          ) : (
            <div className="sg-grid-2">
              {liveSuggestions.map((m) => (
                <div key={m.id} className="sg-match-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <span className="sg-pill ok">{m.compatibilityScore}% Match Score</span>
                    <span style={{ fontSize: 11.5, color: 'var(--adm-text-secondary)' }}>Δ WPM: {m.wpmDiff} · Δ Acc: {m.accuracyDiff}%</span>
                  </div>
                  <div className="sg-match-vs">
                    {m.participants.map((p) => (
                      <div key={p.studentId} className="sg-player-chip">
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{p.studentName}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--adm-text-secondary)' }}>{p.avgNetWpm} WPM · {p.avgAccuracy}% · Skill {p.skillScore}</div>
                      </div>
                    ))}
                  </div>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => openCreateCompetition(null, m.participantIds, m.mode)}>
                    <FiPlay /> Create {m.mode.toUpperCase()} Competition
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. GROUP LEADERBOARDS */}
      {activeTab === 'leaderboards' && (
        <div className="sg-card">
          <div className="sg-card-head">
            <h3 className="sg-card-title"><FiAward /> Group Leaderboards (Verified Results)</h3>
            <div className="sg-toolbar">
              <select className="sg-select" value={lbGroupId} onChange={(e) => setLbGroupId(e.target.value)}>
                <option value="">All Groups ({trackKey.replace('_', ' ')})</option>
                {activeTrackGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
              <select className="sg-select" value={lbTimeframe} onChange={(e) => setLbTimeframe(e.target.value)}>
                <option value="all">All-time</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="custom">Custom Range</option>
              </select>
              {lbTimeframe === 'custom' && (
                <>
                  <input className="sg-input" type="date" value={lbStartDate} onChange={(e) => setLbStartDate(e.target.value)} />
                  <input className="sg-input" type="date" value={lbEndDate} onChange={(e) => setLbEndDate(e.target.value)} />
                </>
              )}
              <select className="sg-select" value={lbSort} onChange={(e) => setLbSort(e.target.value)}>
                <option value="overall">Overall Score</option>
                <option value="improved">Most Improved</option>
                <option value="accuracy">Highest Accuracy</option>
                <option value="consistency">Most Consistent</option>
              </select>
            </div>
          </div>

          {leaderboardRows.length === 0 ? (
            <EmptyState title="No verified results in this window" message="Leaderboards strictly show verified results and respect historical group snapshots." />
          ) : (
            <div className="sg-table-wrap">
              <table className="sg-table">
                <thead>
                  <tr><th>#</th><th>Student</th><th>Avg WPM</th><th>Best WPM</th><th>Accuracy</th><th>Consistency</th><th>Trend</th><th>Tests</th><th>Score</th></tr>
                </thead>
                <tbody>
                  {leaderboardRows.map((r, i) => (
                    <tr key={r.studentId}>
                      <td><strong>{i + 1}</strong></td>
                      <td><strong>{r.studentName}</strong></td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{r.avgWpm}</td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{r.bestWpm}</td>
                      <td>{r.avgAcc}%</td>
                      <td>{r.consistency}%</td>
                      <td><span className={`sg-pill ${r.improvement >= 0 ? 'ok' : 'warn'}`}>{r.improvement >= 0 ? `+${r.improvement}` : r.improvement}</span></td>
                      <td>{r.tests}</td>
                      <td><span className="sg-pill info">{r.score}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 5. GROUP COMPETITIONS */}
      {activeTab === 'competitions' && (
        <div className="sg-card">
          <div className="sg-card-head">
            <h3 className="sg-card-title"><FiPlay /> Group Competitions ({groupCompetitions.length})</h3>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => openCreateCompetition()}><FiPlus /> Create Group Competition</button>
          </div>
          {groupCompetitions.length === 0 ? (
            <EmptyState title="No group competitions yet" message="Create a competition from any performance group or suggested match pair." />
          ) : (
            <div className="sg-table-wrap">
              <table className="sg-table">
                <thead><tr><th>Title</th><th>Type</th><th>Group</th><th>Track</th><th>Duration</th><th>Players</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>
                  {groupCompetitions.map((c) => (
                    <tr key={c.id}>
                      <td><strong>{c.title}</strong></td>
                      <td>{String(c.competitionType || 'group').replaceAll('_', ' ')}</td>
                      <td>{c.groupName || 'All Track'}</td>
                      <td>{c.language || 'english'} ({c.keyboardLayout || 'qwerty'})</td>
                      <td>{Math.round((Number(c.duration) || 60) / 60)}m</td>
                      <td>{(c.frozenParticipantIds || c.targetStudents || []).length}</td>
                      <td><span className={`sg-pill ${c.status === 'active' ? 'ok' : c.status === 'upcoming' ? 'info' : 'muted'}`}>{c.status}</span></td>
                      <td><Link to={`/admin/manage/${c.id}`} className="btn btn-sm btn-secondary">Manage</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 6. MOVEMENT HISTORY */}
      {activeTab === 'history' && (
        <div className="sg-card">
          <div className="sg-card-head">
            <h3 className="sg-card-title"><FiClock /> Group Movement History ({filteredHistory.length})</h3>
            <div className="sg-toolbar">
              <input className="sg-input" placeholder="Search student or reason" value={histSearch} onChange={(e) => setHistSearch(e.target.value)} />
              <select className="sg-select" value={histMode} onChange={(e) => setHistMode(e.target.value)}>
                <option value="">All Modes</option>
                <option value="automatic">Automatic</option>
                <option value="manual">Manual</option>
              </select>
              <select className="sg-select" value={histType} onChange={(e) => setHistType(e.target.value)}>
                <option value="">All Types</option>
                <option value="initial">Initial</option>
                <option value="promotion">Promotion</option>
                <option value="reassignment">Reassignment</option>
                <option value="manual">Manual Override</option>
                <option value="merge">Group Merge</option>
              </select>
            </div>
          </div>
          {filteredHistory.length === 0 ? (
            <EmptyState title="No movement records found" message="Every automatic classification, promotion, reassignment, and manual override is audited here." />
          ) : (
            <div className="sg-table-wrap">
              <table className="sg-table">
                <thead><tr><th>Timestamp</th><th>Student</th><th>From → To</th><th>Skill Score</th><th>Type</th><th>Mode</th><th>Reason</th><th>Admin</th></tr></thead>
                <tbody>
                  {filteredHistory.map((h) => (
                    <tr key={h.id}>
                      <td>{h.timestamp ? new Date(h.timestamp).toLocaleString() : '—'}</td>
                      <td><strong>{h.studentName}</strong><div style={{ fontSize: 10.5, color: 'var(--adm-text-secondary)' }}>{h.studentId}</div></td>
                      <td>{h.previousGroupName} → <strong>{h.newGroupName}</strong></td>
                      <td style={{ fontFamily: 'var(--font-mono)' }}>{h.previousSkillScore ?? 0} → {h.updatedSkillScore ?? 0}</td>
                      <td><span className={`sg-pill ${h.changeType === 'promotion' ? 'ok' : h.changeType === 'reassignment' ? 'warn' : 'info'}`}>{h.changeType}</span></td>
                      <td>{h.assignmentMode}</td>
                      <td>{h.reason}</td>
                      <td style={{ fontSize: 11 }}>{h.adminId || 'system'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 7. GROUP ANALYTICS */}
      {activeTab === 'analytics' && (
        <div className="sg-grid-2">
          <div className="sg-card">
            <div className="sg-card-head"><h3 className="sg-card-title"><FiBarChart2 /> Group Avg WPM vs Accuracy</h3></div>
            {activeTrackGroups.length === 0 ? <EmptyState title="No groups yet" /> : (
              <div className="sg-chart-box">
                <Bar data={avgStatsChartData} options={{ responsive: true, maintainAspectRatio: false }} />
              </div>
            )}
          </div>
          <div className="sg-card">
            <div className="sg-card-head"><h3 className="sg-card-title">Movement Breakdown</h3></div>
            {trackHistory.length === 0 ? <EmptyState title="No movement data yet" /> : (
              <div className="sg-chart-box">
                <Doughnut data={movementMixData} options={{ responsive: true, maintainAspectRatio: false }} />
              </div>
            )}
          </div>
          <div className="sg-card">
            <h3 className="sg-card-title" style={{ marginBottom: 8 }}>Activity Health</h3>
            <div style={{ fontSize: 13, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div>Total profiles tracked ({trackKey.replace('_', ' ')}): <strong>{trackProfiles.length}</strong></div>
              <div>Inactive profiles (&ge;{workspace?.settings?.inactiveDays} days): <strong>{kpis.inactiveCount}</strong></div>
              <div>Locked manual memberships: <strong>{trackMemberships.filter((m) => m.manualLock).length}</strong></div>
            </div>
          </div>
        </div>
      )}

      {/* 8. AUTOMATION SETTINGS + DRY RUN */}
      {activeTab === 'settings' && settingsDraft && (
        <form className="sg-card" onSubmit={handleSaveSettings} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="sg-card-head" style={{ marginBottom: 0 }}>
            <h3 className="sg-card-title"><FiSettings /> Automation & Matchmaking Settings</h3>
            <div className="sg-toolbar">
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => handleRunReconcile(true)} disabled={busy}>
                <FiEye /> Dry-Run Preview
              </button>
              <button type="submit" className="btn btn-sm btn-primary" disabled={busy}><FiSave /> Save Settings</button>
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600, cursor: 'pointer' }}>
            <input type="checkbox" checked={settingsDraft.autoGroupingEnabled} onChange={(e) => setSettingsDraft((s) => ({ ...s, autoGroupingEnabled: e.target.checked }))} />
            Enable Automatic Performance Grouping
          </label>

          <div className="sg-form-grid">
            <div className="sg-field"><label>Speed Weight (%)</label><input className="sg-input" type="number" value={settingsDraft.weights.speed} onChange={(e) => setSettingsDraft((s) => ({ ...s, weights: { ...s.weights, speed: Number(e.target.value) } }))} /></div>
            <div className="sg-field"><label>Accuracy Weight (%)</label><input className="sg-input" type="number" value={settingsDraft.weights.accuracy} onChange={(e) => setSettingsDraft((s) => ({ ...s, weights: { ...s.weights, accuracy: Number(e.target.value) } }))} /></div>
            <div className="sg-field"><label>Consistency Weight (%)</label><input className="sg-input" type="number" value={settingsDraft.weights.consistency} onChange={(e) => setSettingsDraft((s) => ({ ...s, weights: { ...s.weights, consistency: Number(e.target.value) } }))} /></div>
            <div className="sg-field"><label>Competition Weight (%)</label><input className="sg-input" type="number" value={settingsDraft.weights.competition} onChange={(e) => setSettingsDraft((s) => ({ ...s, weights: { ...s.weights, competition: Number(e.target.value) } }))} /></div>
          </div>

          <div className="sg-form-grid">
            <div className="sg-field"><label>Calculation Window (Latest N Tests)</label><input className="sg-input" type="number" min="3" max="50" value={settingsDraft.windowSize} onChange={(e) => setSettingsDraft((s) => ({ ...s, windowSize: Number(e.target.value) }))} /></div>
            <div className="sg-field"><label>Min Eligible Tests</label><input className="sg-input" type="number" min="1" max="20" value={settingsDraft.minEligibleTests} onChange={(e) => setSettingsDraft((s) => ({ ...s, minEligibleTests: Number(e.target.value) }))} /></div>
            <div className="sg-field"><label>Min Accuracy (%)</label><input className="sg-input" type="number" min="0" max="100" value={settingsDraft.minAccuracy} onChange={(e) => setSettingsDraft((s) => ({ ...s, minAccuracy: Number(e.target.value) }))} /></div>
            <div className="sg-field"><label>Cooldown Hours Between Moves</label><input className="sg-input" type="number" min="0" value={settingsDraft.cooldownHours} onChange={(e) => setSettingsDraft((s) => ({ ...s, cooldownHours: Number(e.target.value) }))} /></div>
            <div className="sg-field"><label>Promotion Consecutive Tests</label><input className="sg-input" type="number" min="1" max="10" value={settingsDraft.promotionConsecutiveTests} onChange={(e) => setSettingsDraft((s) => ({ ...s, promotionConsecutiveTests: Number(e.target.value) }))} /></div>
            <div className="sg-field"><label>Reassignment Consecutive Tests</label><input className="sg-input" type="number" min="1" max="10" value={settingsDraft.reassignmentConsecutiveTests} onChange={(e) => setSettingsDraft((s) => ({ ...s, reassignmentConsecutiveTests: Number(e.target.value) }))} /></div>
            <div className="sg-field"><label>Match WPM Tolerance (±)</label><input className="sg-input" type="number" min="1" max="30" value={settingsDraft.matchWpmTolerance} onChange={(e) => setSettingsDraft((s) => ({ ...s, matchWpmTolerance: Number(e.target.value) }))} /></div>
            <div className="sg-field"><label>Match Accuracy Tolerance (±%)</label><input className="sg-input" type="number" min="1" max="30" value={settingsDraft.matchAccuracyTolerance} onChange={(e) => setSettingsDraft((s) => ({ ...s, matchAccuracyTolerance: Number(e.target.value) }))} /></div>
            <div className="sg-field"><label>Min Competition Size</label><input className="sg-input" type="number" min="2" value={settingsDraft.minCompetitionSize} onChange={(e) => setSettingsDraft((s) => ({ ...s, minCompetitionSize: Number(e.target.value) }))} /></div>
            <div className="sg-field"><label>Max Competition Size</label><input className="sg-input" type="number" min="2" value={settingsDraft.maxCompetitionSize} onChange={(e) => setSettingsDraft((s) => ({ ...s, maxCompetitionSize: Number(e.target.value) }))} /></div>
            <div className="sg-field"><label>Auto Matching Frequency (Hours)</label><input className="sg-input" type="number" min="1" value={settingsDraft.autoMatchFrequencyHours} onChange={(e) => setSettingsDraft((s) => ({ ...s, autoMatchFrequencyHours: Number(e.target.value) }))} /></div>
            <div className="sg-field"><label>Inactive Student Threshold (Days)</label><input className="sg-input" type="number" min="1" value={settingsDraft.inactiveDays} onChange={(e) => setSettingsDraft((s) => ({ ...s, inactiveDays: Number(e.target.value) }))} /></div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={settingsDraft.allowStudentCompetitorSuggestions} onChange={(e) => setSettingsDraft((s) => ({ ...s, allowStudentCompetitorSuggestions: e.target.checked }))} />
            Allow students to view equal-skill competitor suggestions in Student Dashboard
          </label>

          {dryRunResult && (
            <div className="sg-card" style={{ background: 'var(--adm-surface-alt)' }}>
              <h4 style={{ margin: '0 0 8px', fontSize: 13.5 }}>Dry-Run Preview ({dryRunResult.total} evaluated)</h4>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                <span className="sg-pill info">Initial: {dryRunResult.initial}</span>
                <span className="sg-pill ok">Promotions: {dryRunResult.promotions}</span>
                <span className="sg-pill warn">Reassignments: {dryRunResult.reassignments}</span>
                <span className="sg-pill muted">Blocked/Locked: {dryRunResult.blocked}</span>
                <span className="sg-pill muted">Deferred: {dryRunResult.deferred}</span>
              </div>
              {dryRunResult.changes?.length > 0 && (
                <div className="sg-table-wrap">
                  <table className="sg-table">
                    <thead><tr><th>Student</th><th>From → To</th><th>Type</th><th>WPM</th><th>Reason</th></tr></thead>
                    <tbody>
                      {dryRunResult.changes.slice(0, 20).map((c) => (
                        <tr key={c.studentId}>
                          <td>{c.studentName}</td>
                          <td>{c.fromGroupName} → <strong>{c.toGroupName}</strong></td>
                          <td><span className="sg-pill info">{c.changeType}</span></td>
                          <td>{c.avgNetWpm}</td>
                          <td>{c.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </form>
      )}

      {/* Group Create / Edit / Merge Modal */}
      {groupModal && (
        <div className="sg-modal-backdrop" onClick={() => setGroupModal(null)}>
          <div className="sg-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <div className="sg-card-head">
              <h3 className="sg-card-title">
                {groupModal.mode === 'create' ? 'Create Performance Group' : groupModal.mode === 'edit' ? 'Edit Performance Group' : `Merge "${groupModal.group.name}"`}
              </h3>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => setGroupModal(null)}><FiX /></button>
            </div>
            <form onSubmit={handleGroupModalSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {groupModal.mode === 'merge' ? (
                <div className="sg-field">
                  <label>Merge all members into</label>
                  <select className="sg-select" required value={groupForm.targetGroupId} onChange={(e) => setGroupForm((f) => ({ ...f, targetGroupId: e.target.value }))}>
                    <option value="">Select target group</option>
                    {activeTrackGroups.filter((g) => g.id !== groupModal.group.id).map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  <div className="sg-field"><label>Group Name *</label><input className="sg-input" required value={groupForm.name} onChange={(e) => setGroupForm((f) => ({ ...f, name: e.target.value }))} /></div>
                  <div className="sg-form-grid">
                    <div className="sg-field"><label>Min WPM</label><input className="sg-input" type="number" min="0" value={groupForm.minWpm} onChange={(e) => setGroupForm((f) => ({ ...f, minWpm: e.target.value }))} /></div>
                    <div className="sg-field"><label>Max WPM (empty = +)</label><input className="sg-input" type="number" min="0" value={groupForm.maxWpm} onChange={(e) => setGroupForm((f) => ({ ...f, maxWpm: e.target.value }))} /></div>
                    <div className="sg-field"><label>Min Accuracy %</label><input className="sg-input" type="number" min="0" max="100" value={groupForm.minAccuracy} onChange={(e) => setGroupForm((f) => ({ ...f, minAccuracy: e.target.value }))} /></div>
                    <div className="sg-field"><label>Badge Color</label><input className="sg-input" type="color" value={groupForm.color} onChange={(e) => setGroupForm((f) => ({ ...f, color: e.target.value }))} /></div>
                  </div>
                  <div className="sg-field"><label>Description</label><input className="sg-input" value={groupForm.description} onChange={(e) => setGroupForm((f) => ({ ...f, description: e.target.value }))} /></div>
                </>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setGroupModal(null)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving...' : 'Confirm'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showCompModal && (
        <SmartGroupsCompetitionModal
          open={showCompModal}
          onClose={() => setShowCompModal(false)}
          instituteId={instituteId}
          actorUid={user?.uid || 'admin'}
          groups={workspace?.groups || []}
          batches={workspace?.batches || []}
          profiles={workspace?.profiles || []}
          memberships={workspace?.memberships || []}
          initialGroup={compModalSeed.group}
          initialParticipantIds={compModalSeed.participantIds}
          initialMode={compModalSeed.mode}
          initialTrackKey={trackKey}
          onCreated={() => {
            setNotice({ type: 'success', text: 'Group competition created with frozen skill snapshots.' });
            void loadWorkspace();
          }}
        />
      )}
    </div>
  );
}
