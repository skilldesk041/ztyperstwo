import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import {
  FiArrowLeft,
  FiAward,
  FiLock,
  FiPlay,
  FiRefreshCw,
  FiSearch,
  FiTrendingDown,
  FiTrendingUp,
  FiUnlock,
  FiUsers,
  FiX,
} from 'react-icons/fi';
import { useAuth } from '../../context/AuthContext';
import { assignStudentGroup, fetchSmartGroupsWorkspace } from '../../lib/smartGroupsService';
import { generateCompetitorMatches } from '../../lib/smartGroupsEngine';
import { DashboardSkeleton, EmptyState, ErrorState } from '../../components/admin/DashboardStates';
import SmartGroupsCompetitionModal from '../../components/admin/SmartGroupsCompetitionModal';
import './smartGroups.css';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend, Filler);

const PAGE_SIZE = 10;

export default function SmartGroupDetail() {
  const { groupId } = useParams();
  const { user, userData } = useAuth();
  const instituteId = userData?.instituteId || user?.uid || '';

  const [workspace, setWorkspace] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);

  const [search, setSearch] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [sortBy, setSortBy] = useState('skillScore');
  const [sortDir, setSortDir] = useState('desc');
  const [page, setPage] = useState(1);

  const [selectedMember, setSelectedMember] = useState(null);
  const [overrideGroupId, setOverrideGroupId] = useState('');
  const [overrideReason, setOverrideReason] = useState('Admin balance adjustment');
  const [manualLock, setManualLock] = useState(false);
  const [lockedUntil, setLockedUntil] = useState('');
  const [savingOverride, setSavingOverride] = useState(false);
  const [showCompModal, setShowCompModal] = useState(false);

  const load = useCallback(async () => {
    if (!instituteId) return;
    setLoading(true);
    setError('');
    try {
      const data = await fetchSmartGroupsWorkspace(instituteId, 'english');
      setWorkspace(data);
    } catch (err) {
      setError(err?.message || 'Unable to load group details.');
    } finally {
      setLoading(false);
    }
  }, [instituteId]);

  useEffect(() => {
    void load();
  }, [load]);

  const group = useMemo(() => workspace?.groups.find((g) => g.id === groupId) || null, [workspace, groupId]);

  const groupMembers = useMemo(() => {
    if (!workspace || !group) return [];
    const profileMap = new Map(workspace.profiles.map((p) => [`${p.studentId}__${p.trackKey}`, p]));
    return workspace.memberships
      .filter((m) => m.groupId === group.id)
      .map((m) => {
        const p = profileMap.get(`${m.studentId}__${m.trackKey}`) || {};
        return {
          ...m,
          avgNetWpm: p.avgNetWpm ?? m.avgNetWpm ?? 0,
          bestVerifiedWpm: p.bestVerifiedWpm ?? m.bestVerifiedWpm ?? 0,
          avgAccuracy: p.avgAccuracy ?? m.avgAccuracy ?? 0,
          consistency: p.consistency ?? m.consistency ?? 0,
          skillScore: p.skillScore ?? m.skillScore ?? 0,
          improvementTrend: p.improvementTrend ?? m.improvementTrend ?? 0,
          recentSamples: p.recentSamples || [],
        };
      });
  }, [workspace, group]);

  const batches = useMemo(() => [...new Set(groupMembers.map((m) => m.originalBatch).filter(Boolean))], [groupMembers]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = groupMembers.filter((m) => {
      if (batchFilter && m.originalBatch !== batchFilter) return false;
      if (q && ![m.studentName, m.studentId, m.originalBatch].some((v) => String(v || '').toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
    list.sort((a, b) => {
      const av = sortBy === 'studentName' || sortBy === 'joinedAt' ? String(a[sortBy] || '') : Number(a[sortBy] || 0);
      const bv = sortBy === 'studentName' || sortBy === 'joinedAt' ? String(b[sortBy] || '') : Number(b[sortBy] || 0);
      const cmp = typeof av === 'string' ? av.localeCompare(bv) : av - bv;
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [groupMembers, search, batchFilter, sortBy, sortDir]);

  const pageCount = Math.max(1, Math.ceil(filteredMembers.length / PAGE_SIZE));
  const pagedMembers = filteredMembers.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const avgWpm = groupMembers.length
    ? Math.round((groupMembers.reduce((s, m) => s + Number(m.avgNetWpm || 0), 0) / groupMembers.length) * 10) / 10
    : 0;
  const avgAcc = groupMembers.length
    ? Math.round((groupMembers.reduce((s, m) => s + Number(m.avgAccuracy || 0), 0) / groupMembers.length) * 10) / 10
    : 0;

  const suggestedPairs = useMemo(() => {
    if (!workspace || !group) return [];
    const ids = new Set(groupMembers.map((m) => m.studentId));
    const profs = workspace.profiles.filter((p) => p.trackKey === group.trackKey && ids.has(p.studentId));
    return generateCompetitorMatches(profs, workspace.settings, { mode: '1v1', trackKey: group.trackKey }).slice(0, 6);
  }, [workspace, group, groupMembers]);

  const recentlyJoined = useMemo(
    () => [...groupMembers].sort((a, b) => String(b.joinedAt || '').localeCompare(String(a.joinedAt || ''))).slice(0, 5),
    [groupMembers],
  );

  const upcomingCompetitions = useMemo(
    () => (workspace?.competitions || []).filter((c) => c.groupId === groupId && ['upcoming', 'active'].includes(c.status)),
    [workspace, groupId],
  );

  const trendChartData = useMemo(() => {
    const sampleLengths = groupMembers.map((m) => m.recentSamples.length);
    const maxLen = sampleLengths.length ? Math.max(...sampleLengths) : 0;
    const labels = [];
    const data = [];
    for (let i = maxLen - 1; i >= 0; i--) {
      const vals = groupMembers.map((m) => m.recentSamples[i]?.wpm).filter(Number.isFinite);
      if (vals.length) {
        labels.push(`T-${i + 1}`);
        data.push(Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10);
      }
    }
    return {
      labels,
      datasets: [{
        label: 'Group Avg WPM',
        data,
        borderColor: group?.color || '#2563eb',
        backgroundColor: `${group?.color || '#2563eb'}22`,
        fill: true,
        tension: 0.35,
      }],
    };
  }, [groupMembers, group]);

  const toggleSort = (col) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir(col === 'studentName' ? 'asc' : 'desc');
    }
  };

  const openMemberDrawer = (m) => {
    setSelectedMember(m);
    setOverrideGroupId(m.groupId);
    setManualLock(Boolean(m.manualLock));
    setLockedUntil(m.lockedUntil ? String(m.lockedUntil).slice(0, 16) : '');
    setOverrideReason('Admin balance adjustment');
  };

  const handleSaveOverride = async () => {
    if (!selectedMember || !overrideGroupId) return;
    setSavingOverride(true);
    setNotice(null);
    try {
      await assignStudentGroup({
        instituteId,
        studentId: selectedMember.studentId,
        studentName: selectedMember.studentName,
        originalBatch: selectedMember.originalBatch,
        trackKey: selectedMember.trackKey,
        targetGroupId: overrideGroupId,
        reason: overrideReason,
        manualLock,
        lockedUntil: lockedUntil ? new Date(lockedUntil).toISOString() : null,
        actorUid: user?.uid || 'admin',
      });
      setNotice({ type: 'success', text: `Updated ${selectedMember.studentName}'s group assignment.` });
      setSelectedMember(null);
      await load();
    } catch (err) {
      setNotice({ type: 'error', text: err?.message || 'Unable to update assignment.' });
    } finally {
      setSavingOverride(false);
    }
  };

  if (loading) {
    return (
      <div className="sg-page">
        <DashboardSkeleton height={34} width={280} />
        <div className="sg-kpi-grid">
          <DashboardSkeleton height={92} /><DashboardSkeleton height={92} /><DashboardSkeleton height={92} /><DashboardSkeleton height={92} />
        </div>
        <DashboardSkeleton height={320} />
      </div>
    );
  }

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!group) {
    return (
      <div className="sg-page">
        <Link to="/admin/smart-groups" className="btn btn-sm btn-secondary" style={{ width: 'fit-content' }}><FiArrowLeft /> Back to Smart Groups</Link>
        <EmptyState title="Group not found" message="This performance group does not exist or belongs to another institute." />
      </div>
    );
  }

  const memberTimeline = (workspace?.history || []).filter((h) => h.studentId === selectedMember?.studentId && h.trackKey === selectedMember?.trackKey);
  const trackGroups = workspace.groups.filter((g) => !g.archived && g.trackKey === group.trackKey);

  return (
    <div className="sg-page">
      <div className="sg-header">
        <div>
          <Link to="/admin/smart-groups" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5, color: 'var(--adm-primary)', marginBottom: 6, textDecoration: 'none', fontWeight: 600 }}>
            <FiArrowLeft /> Back to Smart Groups
          </Link>
          <h1 className="sg-title">
            <span style={{ width: 12, height: 12, borderRadius: '50%', background: group.color || '#2563eb' }} />
            {group.name}
            <span className="sg-group-band" style={{ background: `${group.color || '#2563eb'}18`, color: group.color || '#2563eb' }}>
              {group.isProvisional ? 'Provisional' : `${group.minWpm}${group.maxWpm == null ? '+' : `–${group.maxWpm}`} WPM`}
            </span>
          </h1>
          <p className="sg-subtitle">
            {group.description || 'Performance-based virtual competitor tier.'} · Track: {group.trackKey.replace('_', ' ')}
          </p>
        </div>

        <div className="sg-header-actions">
          <button type="button" className="btn btn-sm btn-secondary" onClick={load}><FiRefreshCw /> Refresh</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowCompModal(true)}><FiPlay /> Create Competition</button>
        </div>
      </div>

      {notice && (
        <div className={`sg-notice ${notice.type}`}>
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}><FiX /></button>
        </div>
      )}

      <div className="sg-kpi-grid">
        <div className="sg-kpi"><div className="sg-kpi-label">Total Members <FiUsers /></div><div className="sg-kpi-value">{groupMembers.length}</div><div className="sg-kpi-sub">Active in tier</div></div>
        <div className="sg-kpi"><div className="sg-kpi-label">Average WPM <FiTrendingUp /></div><div className="sg-kpi-value">{avgWpm}</div><div className="sg-kpi-sub">Verified average</div></div>
        <div className="sg-kpi"><div className="sg-kpi-label">Average Accuracy <FiAward /></div><div className="sg-kpi-value">{avgAcc}%</div><div className="sg-kpi-sub">Across eligible tests</div></div>
        <div className="sg-kpi"><div className="sg-kpi-label">Suggested Pairs</div><div className="sg-kpi-value">{suggestedPairs.length}</div><div className="sg-kpi-sub">Ready for 1 vs 1</div></div>
      </div>

      <div className="sg-grid-2">
        <div className="sg-card">
          <div className="sg-card-head"><h3 className="sg-card-title"><FiTrendingUp /> Performance Trend</h3></div>
          {trendChartData.labels.length === 0 ? (
            <EmptyState title="No trend samples yet" message="Trend chart populates as members complete verified typing tests." />
          ) : (
            <div className="sg-chart-box">
              <Line data={trendChartData} options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }} />
            </div>
          )}
        </div>

        <div className="sg-card">
          <div className="sg-card-head"><h3 className="sg-card-title">Suggested Competitor Pairs</h3></div>
          {suggestedPairs.length === 0 ? (
            <EmptyState title="No suitable pairs yet" message="Pairs appear automatically when at least two active members fall within tolerance." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {suggestedPairs.map((pair) => (
                <div key={pair.id} className="sg-match-card">
                  <div className="sg-match-vs">
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{pair.participants[0]?.studentName} ({pair.participants[0]?.avgNetWpm})</span>
                    <span className="sg-pill ok">{pair.compatibilityScore}% match</span>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{pair.participants[1]?.studentName} ({pair.participants[1]?.avgNetWpm})</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="sg-card">
        <div className="sg-card-head">
          <h3 className="sg-card-title">Group Members & Leaderboard ({filteredMembers.length})</h3>
          <div className="sg-toolbar">
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <FiSearch size={14} style={{ position: 'absolute', left: 9, color: 'var(--adm-text-secondary)' }} />
              <input className="sg-input" style={{ paddingLeft: 28 }} placeholder="Search student or batch" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            </div>
            <select className="sg-select" value={batchFilter} onChange={(e) => { setBatchFilter(e.target.value); setPage(1); }}>
              <option value="">All Original Batches</option>
              {batches.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
        </div>

        {pagedMembers.length === 0 ? (
          <EmptyState title="No students in this group" message="Adjust your filters or run automatic group assignment." />
        ) : (
          <div className="sg-table-wrap">
            <table className="sg-table">
              <thead>
                <tr>
                  <th onClick={() => toggleSort('studentName')} style={{ cursor: 'pointer' }}>Student Name</th>
                  <th>Original Batch</th>
                  <th onClick={() => toggleSort('avgNetWpm')} style={{ cursor: 'pointer' }}>Avg WPM</th>
                  <th onClick={() => toggleSort('bestVerifiedWpm')} style={{ cursor: 'pointer' }}>Best WPM</th>
                  <th onClick={() => toggleSort('avgAccuracy')} style={{ cursor: 'pointer' }}>Accuracy</th>
                  <th onClick={() => toggleSort('consistency')} style={{ cursor: 'pointer' }}>Consistency</th>
                  <th onClick={() => toggleSort('skillScore')} style={{ cursor: 'pointer' }}>Skill Score</th>
                  <th onClick={() => toggleSort('joinedAt')} style={{ cursor: 'pointer' }}>Joined</th>
                  <th>Trend</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pagedMembers.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <strong>{m.studentName}</strong>
                        {m.manualLock && <FiLock size={12} title="Manually locked" style={{ color: '#b45309' }} />}
                      </div>
                    </td>
                    <td>{m.originalBatch || '—'}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{m.avgNetWpm}</td>
                    <td style={{ fontFamily: 'var(--font-mono)' }}>{m.bestVerifiedWpm}</td>
                    <td>{m.avgAccuracy}%</td>
                    <td>{m.consistency}%</td>
                    <td><span className="sg-pill info">{m.skillScore}</span></td>
                    <td>{m.joinedAt ? new Date(m.joinedAt).toLocaleDateString() : '—'}</td>
                    <td>
                      {m.improvementTrend > 0
                        ? <span className="sg-pill ok"><FiTrendingUp /> +{m.improvementTrend}</span>
                        : m.improvementTrend < 0
                          ? <span className="sg-pill warn"><FiTrendingDown /> {m.improvementTrend}</span>
                          : <span className="sg-pill muted">0</span>}
                    </td>
                    <td>
                      <button type="button" className="btn btn-sm btn-secondary" onClick={() => openMemberDrawer(m)}>Manage</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {pageCount > 1 && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginTop: 12 }}>
            <button type="button" className="btn btn-sm btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</button>
            <span style={{ fontSize: 12, color: 'var(--adm-text-secondary)' }}>Page {page} / {pageCount}</span>
            <button type="button" className="btn btn-sm btn-secondary" disabled={page >= pageCount} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        )}
      </div>

      <div className="sg-grid-2">
        <div className="sg-card">
          <div className="sg-card-head"><h3 className="sg-card-title">Recently Joined</h3></div>
          {recentlyJoined.length === 0 ? <EmptyState title="No recent joins" /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {recentlyJoined.map((m) => (
                <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span><strong>{m.studentName}</strong> · {m.originalBatch || 'No batch'}</span>
                  <span style={{ color: 'var(--adm-text-secondary)' }}>{m.joinedAt ? new Date(m.joinedAt).toLocaleDateString() : '—'}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="sg-card">
          <div className="sg-card-head"><h3 className="sg-card-title">Upcoming Competitions</h3></div>
          {upcomingCompetitions.length === 0 ? <EmptyState title="No upcoming competitions" message="Click Create Competition to launch a match for this tier." /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {upcomingCompetitions.map((c) => (
                <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                  <span><strong>{c.title}</strong> · {c.status}</span>
                  <Link to={`/admin/manage/${c.id}`} className="btn btn-sm btn-secondary">Manage</Link>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {selectedMember && (
        <div className="sg-drawer-backdrop" onClick={() => setSelectedMember(null)}>
          <div className="sg-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Student Group Override">
            <div className="sg-card-head" style={{ marginBottom: 0 }}>
              <h3 className="sg-card-title">{selectedMember.studentName}</h3>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => setSelectedMember(null)}><FiX /></button>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--adm-text-secondary)' }}>
              ID: {selectedMember.studentId} · Original Batch: {selectedMember.originalBatch || '—'}
            </div>
            <div className="sg-kpi-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <div className="sg-kpi"><div className="sg-kpi-label">Avg WPM</div><div className="sg-kpi-value">{selectedMember.avgNetWpm}</div></div>
              <div className="sg-kpi"><div className="sg-kpi-label">Skill Score</div><div className="sg-kpi-value">{selectedMember.skillScore}</div></div>
            </div>

            <div className="sg-field">
              <label>Assign to Performance Group</label>
              <select className="sg-select" value={overrideGroupId} onChange={(e) => setOverrideGroupId(e.target.value)}>
                {trackGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
            <div className="sg-field">
              <label>Override Reason</label>
              <input className="sg-input" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
              <input type="checkbox" checked={manualLock} onChange={(e) => setManualLock(e.target.checked)} />
              {manualLock ? <FiLock size={14} /> : <FiUnlock size={14} />} Lock student in this group (skip auto moves)
            </label>
            <div className="sg-field">
              <label>Temporary Lock Until (Optional)</label>
              <input className="sg-input" type="datetime-local" value={lockedUntil} onChange={(e) => setLockedUntil(e.target.value)} />
            </div>
            <button type="button" className="btn btn-primary" disabled={savingOverride} onClick={handleSaveOverride}>
              {savingOverride ? 'Saving...' : 'Save Group Assignment'}
            </button>

            <div>
              <h4 style={{ fontSize: 13, margin: '8px 0' }}>Movement Timeline</h4>
              {memberTimeline.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--adm-text-secondary)' }}>No movement history recorded yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {memberTimeline.map((h) => (
                    <div key={h.id} className="sg-match-card" style={{ padding: 10 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>{h.previousGroupName} → {h.newGroupName}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--adm-text-secondary)' }}>
                        {h.assignmentMode} · {h.reason} · {h.timestamp ? new Date(h.timestamp).toLocaleString() : '—'}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showCompModal && (
        <SmartGroupsCompetitionModal
          open={showCompModal}
          onClose={() => setShowCompModal(false)}
          instituteId={instituteId}
          actorUid={user?.uid || 'admin'}
          groups={workspace.groups}
          batches={workspace.batches}
          profiles={workspace.profiles}
          memberships={workspace.memberships}
          initialGroup={group}
          initialTrackKey={group.trackKey}
          onCreated={() => {
            setNotice({ type: 'success', text: 'Group competition created and skill snapshots frozen.' });
            void load();
          }}
        />
      )}
    </div>
  );
}
