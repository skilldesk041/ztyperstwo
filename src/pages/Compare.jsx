import { useCompetitionClock } from '../hooks/useCompetitionClock';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { collection, onSnapshot, doc, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  FiBarChart2, FiZap, FiTarget, FiAward, FiX, FiClock,
  FiUsers, FiCheckCircle, FiActivity, FiSearch, FiShare2,
  FiPlus, FiTrash2, FiCopy, FiCheck, FiFilter, FiCalendar,
  FiAlertCircle, FiRefreshCw, FiExternalLink, FiGlobe, FiShield
} from 'react-icons/fi';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { isParticipantStale, calculateAuthoritativeTimer, CONNECTION_STALE_MS, classifyParticipantPresence } from '../lib/serverTimer';
import { formatTime, compareParticipantsOverall } from '../lib/ranking';
import Seo from '../components/Seo';

// Register ChartJS modules
ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

// High-contrast, distinct 10-color palette for multi-competitor comparison
const COMPARE_PALETTE = [
  { stroke: '#4f46e5', bg: 'rgba(79, 70, 229, 0.12)', border: 'rgba(99, 102, 241, 0.35)', name: 'Indigo' },
  { stroke: '#059669', bg: 'rgba(5, 150, 105, 0.12)', border: 'rgba(16, 185, 129, 0.35)', name: 'Emerald' },
  { stroke: '#d97706', bg: 'rgba(217, 119, 6, 0.12)', border: 'rgba(245, 158, 11, 0.38)', name: 'Amber' },
  { stroke: '#dc2626', bg: 'rgba(220, 38, 38, 0.12)', border: 'rgba(239, 68, 68, 0.35)', name: 'Rose' },
  { stroke: '#7c3aed', bg: 'rgba(124, 58, 237, 0.12)', border: 'rgba(139, 92, 246, 0.35)', name: 'Purple' },
  { stroke: '#0284c7', bg: 'rgba(2, 132, 199, 0.12)', border: 'rgba(14, 165, 233, 0.35)', name: 'Sky' },
  { stroke: '#db2777', bg: 'rgba(219, 39, 119, 0.12)', border: 'rgba(236, 72, 153, 0.35)', name: 'Pink' },
  { stroke: '#14b8a6', bg: 'rgba(20, 184, 166, 0.12)', border: 'rgba(20, 184, 166, 0.35)', name: 'Teal' },
  { stroke: '#ea580c', bg: 'rgba(234, 88, 12, 0.12)', border: 'rgba(249, 115, 22, 0.38)', name: 'Orange' },
  { stroke: '#4338ca', bg: 'rgba(67, 56, 202, 0.12)', border: 'rgba(99, 102, 241, 0.35)', name: 'Violet' },
];

export default function Compare() {
  const [searchParams] = useSearchParams();

  // Mode: 'live' or 'history'
  const [compareMode, setCompareMode] = useState('live');
  const [settings, setSettings] = useState(null);
    const { now: serverNow, ready: clockReady } = useCompetitionClock('playground', settings?.status);
  const [liveParticipants, setLiveParticipants] = useState([]);
  const [historyCompetitions, setHistoryCompetitions] = useState([]);
  const [selectedHistoryCompId, setSelectedHistoryCompId] = useState('');

  // Local selection of IDs (Independent across devices)
  const [selectedParticipantIds, setSelectedParticipantIds] = useState(() => {
    const fromUrl = searchParams.get('p');
    if (fromUrl) {
      return fromUrl.split(',').filter(Boolean).slice(0, 10);
    }
    try {
      const cached = localStorage.getItem('ztypers_compare_selected');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.slice(0, 10);
        }
      }
    } catch { /* Optional operation failed. */ }
    return [];
  });

  // UI state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [modalSearch, setModalSearch] = useState('');
  const [modalFilter, setModalFilter] = useState('all');
  const [activeChartTab, setActiveChartTab] = useState('wpm');
  const [selectedDetailStudent, setSelectedDetailStudent] = useState(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [copiedToast, setCopiedToast] = useState(false);
  const [limitWarning, setLimitWarning] = useState('');
  const [timeRemaining, setTimeRemaining] = useState(0);

  // 1. Subscribe to Live Settings
  useEffect(() => {
    const unsub = onSnapshot(doc(db, 'settings', 'playground'), (snap) => {
      if (snap.exists()) {
        setSettings(snap.data());
      } else {
        setSettings(null);
      }
    }, () => {});
    return () => unsub();
  }, []);

  // 2. Subscribe to Live Participants (All participants for search and rankings)
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'playground_participants'), (snap) => {
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setLiveParticipants(docs);
    }, () => {});
    return () => unsub();
  }, []);

  // 3. Load Competition History for Historical Comparison Mode
  useEffect(() => {
    const fetchHistory = async () => {
      try {
        const histSnap = await getDocs(collection(db, 'competition_history'));
        const histList = histSnap.docs.map(d => ({ id: d.id, ...d.data(), _source: 'playground' }));

        const compSnap = await getDocs(collection(db, 'competitions'));
        const compList = compSnap.docs.map(d => ({ id: d.id, ...d.data(), _source: 'competition' }));

        const merged = [...compList, ...histList].sort((a, b) => {
          const dateA = a.date || a.endedAt || a.createdAt || '';
          const dateB = b.date || b.endedAt || b.createdAt || '';
          return dateB.localeCompare(dateA);
        });

        setHistoryCompetitions(merged);
        if (merged.length > 0 && !selectedHistoryCompId) {
          setSelectedHistoryCompId(merged[0].id);
        }
      } catch (err) {
        console.error('Failed to load history for compare:', err);
      }
    };
    fetchHistory();
  }, [selectedHistoryCompId]);

  const [fetchedHistory, setFetchedHistory] = useState({ compId: null, participants: [] });

  const historyParticipants = useMemo(() => {
    if (compareMode !== 'history' || !selectedHistoryCompId) return [];
    const comp = historyCompetitions.find(c => c.id === selectedHistoryCompId);
    if (!comp) return [];
    if (comp.participants && Array.isArray(comp.participants)) return comp.participants;
    if (comp.allContendersSnapshot && Array.isArray(comp.allContendersSnapshot)) return comp.allContendersSnapshot;
    return fetchedHistory.compId === comp.id ? fetchedHistory.participants : [];
  }, [compareMode, selectedHistoryCompId, historyCompetitions, fetchedHistory]);

  // 4. Load participants for the selected historical competition (fallback subcollection)
  useEffect(() => {
    if (compareMode !== 'history' || !selectedHistoryCompId) return;

    const comp = historyCompetitions.find(c => c.id === selectedHistoryCompId);
    if (!comp) return;
    if (Array.isArray(comp.participants) || Array.isArray(comp.allContendersSnapshot)) return;

    let cancelled = false;
    getDocs(collection(db, 'competitions', comp.id, 'participants')).then(snap => {
      if (!cancelled) {
        setFetchedHistory({ compId: comp.id, participants: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
      }
    }).catch(() => {
      if (!cancelled) {
        setFetchedHistory({ compId: comp.id, participants: [] });
      }
    });
    return () => { cancelled = true; };
  }, [compareMode, selectedHistoryCompId, historyCompetitions]);

  // 5. Authoritative Match Countdown Ticker
  useEffect(() => {
    const timer = setInterval(() => {
      if (clockReady && settings?.startedAt && settings?.duration && settings?.status === 'active') {
        const res = calculateAuthoritativeTimer(settings.startedAt, settings.duration, serverNow());
        setTimeRemaining(res.timeLeft);
      } else if (settings?.status === 'ended') {
        setTimeRemaining(0);
      } else {
        setTimeRemaining(0);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [settings, clockReady, serverNow]);

  // Sync selected participant IDs to localStorage & URL params
  const updateSelectedIds = useCallback((newIds) => {
    setSelectedParticipantIds(newIds);
    try {
      localStorage.setItem('ztypers_compare_selected', JSON.stringify(newIds));
    } catch { /* Optional operation failed. */ }
    const params = new URLSearchParams(window.location.search);
    if (newIds.length > 0) {
      params.set('p', newIds.join(','));
    } else {
      params.delete('p');
    }
    window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
  }, []);

  // Pool of all available contenders for current mode
  const allContenders = useMemo(() => {
    if (compareMode === 'history') {
      return historyParticipants;
    }
    const roundStartedAt = settings?.roundStartedAt;
    return liveParticipants.filter(participant =>
      !roundStartedAt || participant.roundStartedAt === roundStartedAt
    );
  }, [compareMode, liveParticipants, historyParticipants, settings]);

  // Deterministic Unified Ranking Engine (Consistent with LiveViewer, WinnerManager, and Cloud Functions)
  const rankedContenders = useMemo(() => {
    return [...allContenders].sort(compareParticipantsOverall).map((p, idx) => ({
      ...p,
      authoritativeRank: idx + 1,
      id: p.id || p.studentId || `p-${idx + 1}` }));
  }, [allContenders]);

  // Currently Selected Contenders for Comparison (2 to 10)
  const comparedParticipants = useMemo(() => {
    return selectedParticipantIds
      .map(id => rankedContenders.find(p => p.id === id || p.studentId === id))
      .filter(Boolean)
      .map((p, idx) => ({
        ...p,
        palette: COMPARE_PALETTE[idx % COMPARE_PALETTE.length]
      }));
  }, [selectedParticipantIds, rankedContenders]);

  // Add Participant Handler
  const handleAddParticipant = (p) => {
    const id = p.id || p.studentId;
    if (selectedParticipantIds.includes(id)) {
      // Toggle remove if already selected
      handleRemoveParticipant(id);
      return;
    }
    if (selectedParticipantIds.length >= 10) {
      setLimitWarning('Maximum 10 participants can be compared at once.');
      setTimeout(() => setLimitWarning(''), 3500);
      return;
    }
    updateSelectedIds([...selectedParticipantIds, id]);
  };

  // Remove Participant Handler
  const handleRemoveParticipant = (idToRemove) => {
    updateSelectedIds(selectedParticipantIds.filter(id => id !== idToRemove));
  };

  // Add multiple participants at once (up to 10 total)
  const handleAddMultiple = (list) => {
    const existing = new Set(selectedParticipantIds);
    const additions = [];
    for (const p of list) {
      const id = p.id || p.studentId;
      if (!id || existing.has(id)) continue;
      if (existing.size + additions.length >= 10) {
        setLimitWarning('Maximum 10 participants can be compared at once.');
        setTimeout(() => setLimitWarning(''), 3500);
        break;
      }
      additions.push(id);
    }
    if (additions.length > 0) {
      updateSelectedIds([...selectedParticipantIds, ...additions]);
    }
  };

  // Clear All Handler (Resets local selection only)
  const handleClearAll = () => {
    updateSelectedIds([]);
  };

  // Share link handler
  const handleCopyShareLink = () => {
    navigator.clipboard.writeText(window.location.href);
    setCopiedToast(true);
    setTimeout(() => setCopiedToast(false), 2500);
  };

  // Filtered List for Add Participant Modal
  const modalContenderList = useMemo(() => {
    return rankedContenders.filter(p => {
      if (modalSearch.trim()) {
        const query = modalSearch.toLowerCase();
        const matchesName = (p.name || '').toLowerCase().includes(query);
        const matchesId = (p.studentId || p.id || '').toLowerCase().includes(query);
        if (!matchesName && !matchesId) return false;
      }

      if (modalFilter !== 'all') {
        const isStale = isParticipantStale(p.updatedAt || p.lastUpdate, CONNECTION_STALE_MS, clockReady ? serverNow() : NaN);
        if (modalFilter === 'active' && (p.finished || isStale)) return false;
        if (modalFilter === 'completed' && !p.finished) return false;
        if (modalFilter === 'offline' && !isStale) return false;
      }

      return true;
    });
  }, [rankedContenders, modalSearch, modalFilter, clockReady, serverNow]);

  // Chart Data Construction
  const chartData = useMemo(() => {
    if (comparedParticipants.length === 0) {
      return { labels: [], datasets: [] };
    }

    const datasets = comparedParticipants.map((p) => {
      // Use full wpmHistory (up to 600 samples) when accuracy is embedded; fall back to accuracyHistory for legacy docs
      const hasEmbeddedAccuracy = Array.isArray(p.wpmHistory) && p.wpmHistory.some(s => Number.isFinite(s?.accuracy));
      const history = activeChartTab === 'accuracy'
        ? (hasEmbeddedAccuracy ? p.wpmHistory : p.accuracyHistory)
        : p.wpmHistory;
      const points = new Map();
      for (const sample of history || []) {
        if (!sample || !Number.isFinite(sample.time) || sample.time < 0) continue;
        const value = activeChartTab === 'errors'
          ? (sample.totalTyped > 0 ? Math.round((100 * (Number(sample.mistakes) || 0) / sample.totalTyped) * 10) / 10 : null)
          : sample[activeChartTab];
        if (Number.isFinite(value)) {
          points.set(sample.time, value);
        } else if (!points.has(sample.time)) {
          points.set(sample.time, null);
        }
      }
      const data = [...points].sort(([a], [b]) => a - b).map(([x, y]) => ({ x, y }));

      return {
        label: `${p.name} (#${p.authoritativeRank})`,
        data,
        borderColor: p.palette.stroke,
        backgroundColor: p.palette.bg,
        borderWidth: 2.5,
        tension: 0,
        spanGaps: false,
        fill: false,
        pointRadius: 3,
        pointHoverRadius: 6,
        pointBackgroundColor: p.palette.stroke
      };
    });

    return { datasets };
  }, [comparedParticipants, activeChartTab]);

  // Chart Configuration Options
  const chartOptions = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top',
        labels: {
          boxWidth: 12,
          font: { family: 'Inter, system-ui', size: 12, weight: 600 },
          color: 'var(--text-secondary)' }
      },
      tooltip: {
        backgroundColor: '#0f172a',
        titleFont: { size: 12, weight: 700 },
        bodyFont: { size: 12 },
        padding: 10,
        cornerRadius: 8
      }
    },
    scales: {
      x: {
        type: 'linear',
        title: { display: true, text: 'Elapsed seconds' },
        grid: { color: '#f1f5f9' },
        ticks: { font: { size: 11, family: 'Inter' }, color: 'var(--text-muted)' }
      },
      y: {
        grid: { color: '#f1f5f9' },
        ticks: { font: { size: 11, family: 'Inter' }, color: 'var(--text-muted)' },
        beginAtZero: activeChartTab !== 'accuracy',
        max: ['accuracy', 'progress', 'errors'].includes(activeChartTab) ? 100 : undefined
      }
    }
  }), [activeChartTab]);

  // Best Value Helper for Metric Table Highlight
  const getBestValue = (key, lowerIsBetter = false) => {
    if (comparedParticipants.length === 0) return null;
    const values = comparedParticipants.map(p => Number(p[key]) || 0);
    return lowerIsBetter ? Math.min(...values) : Math.max(...values);
  };

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: 'var(--bg-glass)',
      color: 'var(--text-primary)',
      fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
      padding: '24px 32px',
      width: '100%',
      boxSizing: 'border-box' }}>
      <Seo
        title="Live Tournament Competitor Comparison | Z Typers" description="Compare real-time typing performance, speed, accuracy, and progression between any tournament participants side-by-side." />

      {/* ════════════════════ TOP HEADER BAR ════════════════════ */}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        marginBottom: '20px', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <h1 style={{ fontSize: '24px', fontWeight: 600, color: 'var(--text-primary)', margin: 0, letterSpacing: '-0.02em' }}> Competitor Comparison
            </h1>
            <span style={{
              background: compareMode === 'live' ? 'rgba(16, 185, 129, 0.14)' : 'rgba(37, 99, 235, 0.12)',
              color: compareMode === 'live' ? '#059669' : '#2563eb',
              fontSize: '11px', fontWeight: 600, padding: '3px 10px',
              borderRadius: '9999px', letterSpacing: '0.04em', textTransform: 'uppercase',
              border: `1px solid ${compareMode === 'live' ? '#a7f3d0' : '#bfdbfe'}` }}>
              {compareMode === 'live' ? '● LIVE MODE' : ' HISTORY ARCHIVE'}
            </span>
          </div>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0 0', fontWeight: 500 }}> Side-by-side real-time telemetry comparison • Independent per-device selection (up to 10 contenders)
          </p>
        </div>

        {/* Action Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {/* Mode Switcher */}
          <div style={{ display: 'flex', background: 'var(--bg-input)', padding: '3px', borderRadius: '12px' }}>
            <button
              type="button" onClick={() => setCompareMode('live')}
              style={{
                padding: '6px 14px', borderRadius: '9px', border: 'none',
                background: compareMode === 'live' ? 'var(--bg-card)' : 'transparent',
                color: compareMode === 'live' ? 'var(--text-primary)' : 'var(--text-muted)',
                fontWeight: 500, fontSize: '12px', cursor: 'pointer',
                boxShadow: compareMode === 'live' ? '0 2px 4px rgba(0,0,0,0.06)' : 'none' }}
            > Live Arena
            </button>
            <button
              type="button" onClick={() => setCompareMode('history')}
              style={{
                padding: '6px 14px', borderRadius: '9px', border: 'none',
                background: compareMode === 'history' ? 'var(--bg-card)' : 'transparent',
                color: compareMode === 'history' ? 'var(--text-primary)' : 'var(--text-muted)',
                fontWeight: 500, fontSize: '12px', cursor: 'pointer',
                boxShadow: compareMode === 'history' ? '0 2px 4px rgba(0,0,0,0.06)' : 'none' }}
            > Past Competitions
            </button>
          </div>

          <button
            type="button" onClick={() => setIsAddModalOpen(true)}
            style={{
              height: '38px', padding: '0 16px', borderRadius: '12px',
              background: '#4f46e5', border: 'none', color: '#ffffff',
              fontSize: '13px', fontWeight: 500, cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', gap: '6px',
              boxShadow: '0 2px 8px rgba(79,70,229,0.25)' }}
          >
            <FiPlus size={16} /> Add Participant ({comparedParticipants.length}/10)
          </button>

          {comparedParticipants.length > 0 && (
            <button
              type="button" onClick={handleClearAll}
              style={{
                height: '38px', padding: '0 14px', borderRadius: '12px',
                background: 'var(--bg-card)', border: '1px solid var(--bg-glass-border)', color: 'var(--text-muted)',
                fontSize: '13px', fontWeight: 500, cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              title="Clear comparison selection (does not delete participant records)" >
              <FiTrash2 size={14} /> Clear All
            </button>
          )}

          <button
            type="button" onClick={() => setShowShareModal(true)}
            style={{
              height: '38px', padding: '0 14px', borderRadius: '12px',
              background: 'var(--bg-card)', border: '1px solid var(--bg-glass-border)', color: 'var(--text-primary)',
              fontSize: '13px', fontWeight: 500, cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', gap: '6px' }}
          >
            <FiShare2 size={14} style={{ color: '#4f46e5' }} /> Share
          </button>
        </div>
      </div>

      {/* Limit Warning Alert */}
      {limitWarning && (
        <div style={{
          background: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.38)', color: '#f59e0b',
          padding: '10px 16px', borderRadius: '12px', marginBottom: '16px',
          fontSize: '13px', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '8px' }}>
          <FiAlertCircle size={16} /> {limitWarning}
        </div>
      )}

      {/* ════════════════════ EVENT METADATA / HISTORY SELECTOR BAR ════════════════════ */}
      <div style={{
        background: 'var(--bg-card)', borderRadius: '16px', border: '1px solid var(--bg-glass-border)',
        padding: '14px 20px', marginBottom: '20px',
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        flexWrap: 'wrap', gap: '14px' }}>
        {compareMode === 'live' ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span className="live-pulse" style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#059669' }} />
              <span style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-primary)' }}>
                {settings?.competitionTitle || 'National Speed Typing Championship 2026'}
              </span>
              <span style={{ color: 'var(--text-muted)', fontSize: '12.5px', fontWeight: 600 }}>
                • Total Contenders: <strong style={{ color: 'var(--text-primary)' }}>{allContenders.length}</strong>
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', fontSize: '12.5px', color: 'var(--text-muted)', fontWeight: 600 }}>
              <span>Time Remaining: <strong style={{ color: '#059669', fontFamily: 'var(--font-mono)' }}>{formatTime(timeRemaining)}</strong></span>
              <Link to="/live" style={{ color: '#4f46e5', fontWeight: 500, textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '4px' }}> View Full Live Arena <FiExternalLink size={12} />
              </Link>
            </div>
          </>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <FiCalendar size={16} style={{ color: '#4f46e5' }} />
              <label style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)' }}> Select Tournament Archive:
              </label>
              <select
                value={selectedHistoryCompId}
                onChange={e => setSelectedHistoryCompId(e.target.value)}
                style={{
                  padding: '6px 12px', borderRadius: '8px', border: '1px solid var(--bg-glass-border)',
                  fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)', outline: 'none' }}
              >
                {historyCompetitions.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.title || c.competitionTitle || `Tournament Session ${c.id.slice(0, 8)}`} ({c.date || c.endedAt || 'Past'})
                  </option>
                ))}
              </select>
            </div>

            <span style={{ fontSize: '12.5px', color: 'var(--text-muted)', fontWeight: 600 }}> Loaded <strong style={{ color: 'var(--text-primary)' }}>{historyParticipants.length}</strong> verified participant runs
            </span>
          </>
        )}
      </div>

      {/* ════════════════════ COMPACT PARTICIPANT LIVE CARDS (HEADER) ════════════════════ */}
      {comparedParticipants.length > 0 ? (
        <div style={{
          display: 'grid',
          gridTemplateColumns: `repeat(auto-fit, minmax(220px, 1fr))`,
          gap: '14px', marginBottom: '22px' }}>
          {comparedParticipants.map((p) => {
            const presence = classifyParticipantPresence(p, clockReady ? serverNow() : NaN);
            let statusBadge = (
              <span style={{ background: 'rgba(16, 185, 129, 0.14)', color: '#059669', fontSize: '10.5px', fontWeight: 600, padding: '2px 7px', borderRadius: '6px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#059669' }} /> {presence.activity}
              </span>
            );

            if (presence.activity === 'Finished') {
              statusBadge = (
                <span style={{ background: 'rgba(37, 99, 235, 0.12)', color: '#2563eb', fontSize: '10.5px', fontWeight: 600, padding: '2px 7px', borderRadius: '6px' }}>
                  ✓ Finished
                </span>
              );
            } else if (presence.connection === 'Offline') {
              statusBadge = (
                <span style={{ background: 'var(--bg-input)', color: 'var(--text-muted)', fontSize: '10.5px', fontWeight: 600, padding: '2px 7px', borderRadius: '6px' }}>
                  ○ Offline
                </span>
              );
            } else if (presence.activity === 'Idle') {
              statusBadge = (
                <span style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b', fontSize: '10.5px', fontWeight: 600, padding: '2px 7px', borderRadius: '6px' }}>
                  ● Connected · Idle
                </span>
              );
            }

            return (
              <div
                key={p.id}
                style={{
                  background: 'var(--bg-card)', borderRadius: '16px',
                  border: `1.5px solid ${p.palette.border}`,
                  padding: '16px', position: 'relative',
                  boxShadow: '0 2px 10px rgba(0,0,0,0.02)',
                  display: 'flex', flexDirection: 'column', gap: '10px' }}
              >
                {/* Header with remove button */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div style={{
                      width: '36px', height: '36px', borderRadius: '50%',
                      background: p.palette.bg, color: p.palette.stroke,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '16px', fontWeight: 600, border: `1px solid ${p.palette.border}` }}>
                      {p.avatar || p.name?.charAt(0) || 'S'}
                    </div>
                    <div>
                      <div style={{ fontSize: '13.5px', fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1.2 }}>
                        {p.name}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}> Rank #{p.authoritativeRank} • ID: {p.studentId || p.id?.slice(0, 6)}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button" onClick={() => handleRemoveParticipant(p.id)}
                    title="Remove from comparison" style={{
                      background: 'var(--bg-glass)', border: '1px solid var(--bg-glass-border)', borderRadius: '50%',
                      width: '24px', height: '24px', display: 'flex', alignItems: 'center',
                      justifyContent: 'center', color: 'var(--text-muted)', cursor: 'pointer' }}
                  >
                    <FiX size={13} />
                  </button>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <span style={{ fontSize: '22px', fontWeight: 600, color: p.palette.stroke, fontFamily: 'var(--font-mono)' }}>
                      {p.wpm || 0}
                    </span>
                    <span style={{ fontSize: '11px', fontWeight: 500, color: 'var(--text-muted)', marginLeft: '4px' }}>WPM</span>
                  </div>
                  <div>
                    <span style={{ fontSize: '16px', fontWeight: 600, color: '#10b981', fontFamily: 'var(--font-mono)' }}>
                      {p.accuracy || 0}%
                    </span>
                    <span style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', marginLeft: '3px' }}>Acc</span>
                  </div>
                  <div>
                    {statusBadge}
                  </div>
                </div>

                {/* Progress Mini Bar */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '4px' }}>
                    <span>Progress</span>
                    <span>{p.progress || 0}%</span>
                  </div>
                  <div style={{ height: '6px', background: 'var(--bg-input)', borderRadius: '9999px', overflow: 'hidden' }}>
                    <div style={{ width: `${p.progress || 0}%`, height: '100%', background: p.palette.stroke, borderRadius: '9999px' }} />
                  </div>
                </div>

                {/* Quick inspect button */}
                <button
                  type="button" onClick={() => setSelectedDetailStudent(p)}
                  style={{
                    background: 'var(--bg-glass)', border: '1px solid var(--bg-glass-border)', borderRadius: '8px',
                    padding: '5px', fontSize: '11px', fontWeight: 500, color: '#4f46e5',
                    cursor: 'pointer', textAlign: 'center', marginTop: '2px' }}
                > View Telemetry Stats
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        /* Empty selection callout */
        <div style={{
          background: 'var(--bg-card)', borderRadius: '20px', border: '1px dashed var(--bg-glass-border)',
          padding: '48px 24px', textAlign: 'center', marginBottom: '24px' }}>
          <div style={{
            width: '56px', height: '56px', borderRadius: '50%',
            background: 'rgba(124, 58, 237, 0.14)', color: '#8b5cf6', margin: '0 auto 16px auto',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '24px' }}>
            <FiUsers />
          </div>
          <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-primary)', margin: '0 0 6px 0' }}> Select Contenders to Compare
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', maxWidth: '440px', margin: '0 auto 20px auto' }}> Choose any 2 to 10 participants from the active tournament to monitor their typing telemetry, WPM curves, and performance metrics side-by-side.
          </p>
          <button
            type="button" onClick={() => setIsAddModalOpen(true)}
            style={{
              padding: '10px 22px', borderRadius: '12px', background: '#4f46e5',
              border: 'none', color: '#fff', fontWeight: 500, fontSize: '13px', cursor: 'pointer' }}
          >
            + Add Contenders
          </button>
        </div>
      )}

      {/* ════════════════════ LIVE MULTI-SERIES CHART ════════════════════ */}
      {comparedParticipants.length > 0 && (
        <div style={{
          background: 'var(--bg-card)', borderRadius: '20px', border: '1px solid var(--bg-glass-border)',
          padding: '24px', marginBottom: '24px' }}>
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            marginBottom: '18px', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h2 style={{ fontSize: '16px', fontWeight: 600, margin: 0, color: 'var(--text-primary)' }}> Real-Time Performance Curve
              </h2>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '2px 0 0 0' }}> Streaming live keystroke telemetry and curve trajectories
              </p>
            </div>

            {/* Metric Tab Selector */}
            <div style={{ display: 'flex', background: 'var(--bg-input)', padding: '3px', borderRadius: '10px' }}>
              <button type="button" className="btn btn-secondary btn-sm" aria-pressed={activeChartTab === 'rollingWpm'} onClick={() => setActiveChartTab('rollingWpm')}>Rolling WPM</button>
              <button type="button" className="btn btn-secondary btn-sm" aria-pressed={activeChartTab === 'errors'} onClick={() => setActiveChartTab('errors')}>Error rate</button>
              <button
                type="button" onClick={() => setActiveChartTab('wpm')}
                style={{
                  padding: '5px 12px', borderRadius: '8px', border: 'none',
                  background: activeChartTab === 'wpm' ? 'var(--bg-card)' : 'transparent',
                  color: activeChartTab === 'wpm' ? '#4f46e5' : 'var(--text-muted)',
                  fontWeight: 500, fontSize: '12px', cursor: 'pointer',
                  boxShadow: activeChartTab === 'wpm' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none' }}
              > Speed (WPM)
              </button>
              <button
                type="button" onClick={() => setActiveChartTab('accuracy')}
                style={{
                  padding: '5px 12px', borderRadius: '8px', border: 'none',
                  background: activeChartTab === 'accuracy' ? 'var(--bg-card)' : 'transparent',
                  color: activeChartTab === 'accuracy' ? '#059669' : 'var(--text-muted)',
                  fontWeight: 500, fontSize: '12px', cursor: 'pointer',
                  boxShadow: activeChartTab === 'accuracy' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none' }}
              > Accuracy (%)
              </button>
              <button
                type="button" onClick={() => setActiveChartTab('progress')}
                style={{
                  padding: '5px 12px', borderRadius: '8px', border: 'none',
                  background: activeChartTab === 'progress' ? 'var(--bg-card)' : 'transparent',
                  color: activeChartTab === 'progress' ? '#7c3aed' : 'var(--text-muted)',
                  fontWeight: 500, fontSize: '12px', cursor: 'pointer',
                  boxShadow: activeChartTab === 'progress' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none' }}
              > Progress (%)
              </button>
            </div>
          </div>

          <div style={{ height: '280px', width: '100%' }}>
            <Line data={chartData} options={chartOptions} />
          </div>
        </div>
      )}

      {/* ════════════════════ COMPREHENSIVE COMPARISON TABLE ════════════════════ */}
      {comparedParticipants.length >= 2 && (
        <div style={{
          background: 'var(--bg-card)', borderRadius: '20px', border: '1px solid var(--bg-glass-border)',
          padding: '24px', marginBottom: '24px' }}>
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            marginBottom: '18px', flexWrap: 'wrap', gap: '10px' }}>
            <h2 style={{ fontSize: '16px', fontWeight: 600, margin: 0, color: 'var(--text-primary)' }}> Head-to-Head Detailed Comparison
            </h2>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>
              <span style={{ background: 'rgba(16, 185, 129, 0.14)', color: '#059669', padding: '2px 6px', borderRadius: '4px', fontWeight: 500, marginRight: '4px' }}>BEST</span> indicates top performing metric
            </span>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', textAlign: 'left' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--bg-glass-border)' }}>
                  <th style={{ padding: '12px 14px', fontWeight: 600, color: 'var(--text-muted)', width: '180px' }}>METRIC</th>
                  {comparedParticipants.map(p => (
                    <th key={p.id} style={{ padding: '12px 14px', fontWeight: 600, color: p.palette.stroke, minWidth: '130px', textAlign: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
                        <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: p.palette.stroke }} />
                        {p.name}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {/* 1. Rank */}
                <tr style={{ borderBottom: '1px solid var(--bg-glass-border)' }}>
                  <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--text-secondary)' }}>Current Rank</td>
                  {comparedParticipants.map(p => (
                    <td key={p.id} style={{ padding: '12px 14px', textAlign: 'center', fontWeight: 600, color: p.authoritativeRank <= 3 ? '#f59e0b' : 'var(--text-primary)' }}>
                      {p.authoritativeRank === 1 ? '#1' : p.authoritativeRank === 2 ? '#2' : p.authoritativeRank === 3 ? '#3' : `#${p.authoritativeRank}`}
                    </td>
                  ))}
                </tr>

                {/* 2. Status */}
                <tr style={{ borderBottom: '1px solid var(--bg-glass-border)' }}>
                  <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--text-secondary)' }}>Status</td>
                  {comparedParticipants.map(p => {
                    const presence = classifyParticipantPresence(p, clockReady ? serverNow() : NaN);
                    return (
                      <td key={p.id} style={{ padding: '12px 14px', textAlign: 'center' }}>
                        {presence.activity === 'Finished' ? (
                          <span style={{ background: 'rgba(37, 99, 235, 0.12)', color: '#2563eb', fontSize: '11px', fontWeight: 500, padding: '2px 8px', borderRadius: '6px' }}>Finished</span>
                        ) : presence.connection === 'Offline' ? (
                          <span style={{ background: 'var(--bg-input)', color: 'var(--text-muted)', fontSize: '11px', fontWeight: 500, padding: '2px 8px', borderRadius: '6px' }}>Offline</span>
                        ) : presence.activity === 'Idle' ? (
                          <span style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b', fontSize: '11px', fontWeight: 500, padding: '2px 8px', borderRadius: '6px' }}>Idle</span>
                        ) : (
                          <span style={{ background: 'rgba(16, 185, 129, 0.14)', color: '#059669', fontSize: '11px', fontWeight: 500, padding: '2px 8px', borderRadius: '6px' }}>Typing</span>
                        )}
                      </td>
                    );
                  })}
                </tr>

                {/* 3. WPM */}
                {(() => {
                  const best = getBestValue('wpm');
                  return (
                    <tr style={{ borderBottom: '1px solid var(--bg-glass-border)' }}>
                      <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--text-secondary)' }}>Velocity (WPM)</td>
                      {comparedParticipants.map(p => {
                        const isBest = (p.wpm || 0) === best && best > 0;
                        return (
                          <td key={p.id} style={{ padding: '12px 14px', textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 600, fontSize: '14px', color: p.palette.stroke }}>
                            {p.wpm || 0}
                            {isBest && <span style={{ marginLeft: '6px', fontSize: '9.5px', background: 'rgba(16, 185, 129, 0.14)', color: '#059669', padding: '1px 5px', borderRadius: '4px' }}>BEST</span>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })()}

                {/* 4. Accuracy */}
                {(() => {
                  const best = getBestValue('accuracy');
                  return (
                    <tr style={{ borderBottom: '1px solid var(--bg-glass-border)' }}>
                      <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--text-secondary)' }}>Accuracy (%)</td>
                      {comparedParticipants.map(p => {
                        const isBest = (p.accuracy || 0) === best && best > 0;
                        return (
                          <td key={p.id} style={{ padding: '12px 14px', textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 500, color: '#10b981' }}>
                            {p.accuracy || 0}%
                            {isBest && <span style={{ marginLeft: '6px', fontSize: '9.5px', background: 'rgba(16, 185, 129, 0.14)', color: '#059669', padding: '1px 5px', borderRadius: '4px' }}>BEST</span>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })()}

                {/* 5. Score */}
                <tr style={{ borderBottom: '1px solid var(--bg-glass-border)' }}>
                  <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--text-secondary)' }}>Total Score</td>
                  {comparedParticipants.map(p => (
                    <td key={p.id} style={{ padding: '12px 14px', textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 500, color: 'var(--text-primary)' }}>
                      {p.score || 0}
                    </td>
                  ))}
                </tr>

                {/* 6. Mistakes */}
                {(() => {
                  const best = getBestValue('mistakes', true);
                  return (
                    <tr style={{ borderBottom: '1px solid var(--bg-glass-border)' }}>
                      <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--text-secondary)' }}>Mistakes / Errors</td>
                      {comparedParticipants.map(p => {
                        const isBest = (p.mistakes || 0) === best;
                        return (
                          <td key={p.id} style={{ padding: '12px 14px', textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 500, color: '#ef4444' }}>
                            {p.mistakes || 0}
                            {isBest && <span style={{ marginLeft: '6px', fontSize: '9.5px', background: 'rgba(16, 185, 129, 0.14)', color: '#059669', padding: '1px 5px', borderRadius: '4px' }}>BEST</span>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })()}

                {/* 7. Correct Characters */}
                <tr style={{ borderBottom: '1px solid var(--bg-glass-border)' }}>
                  <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--text-secondary)' }}>Correct Chars</td>
                  {comparedParticipants.map(p => (
                    <td key={p.id} style={{ padding: '12px 14px', textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                      {p.correctChars || 0}
                    </td>
                  ))}
                </tr>

                {/* 8. Total Keystrokes */}
                <tr style={{ borderBottom: '1px solid var(--bg-glass-border)' }}>
                  <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--text-secondary)' }}>Total Typed</td>
                  {comparedParticipants.map(p => (
                    <td key={p.id} style={{ padding: '12px 14px', textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                      {p.totalTyped || 0}
                    </td>
                  ))}
                </tr>

                {/* 9. Progress */}
                <tr style={{ borderBottom: '1px solid var(--bg-glass-border)' }}>
                  <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--text-secondary)' }}>Completion Progress</td>
                  {comparedParticipants.map(p => (
                    <td key={p.id} style={{ padding: '12px 14px', textAlign: 'center' }}>
                      <span style={{ fontWeight: 500, fontSize: '12.5px', color: 'var(--text-primary)' }}>{p.progress || 0}%</span>
                    </td>
                  ))}
                </tr>

                {/* 10. Tests Completed */}
                <tr>
                  <td style={{ padding: '12px 14px', fontWeight: 500, color: 'var(--text-secondary)' }}>Tests Completed</td>
                  {comparedParticipants.map(p => (
                    <td key={p.id} style={{ padding: '12px 14px', textAlign: 'center', fontWeight: 600, color: 'var(--text-muted)' }}>
                      {p.testsCompleted || (p.finished ? 1 : 0)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ════════════════════ MODAL: ADD PARTICIPANT SEARCH SELECTOR ════════════════════ */}
      {isAddModalOpen && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(15, 23, 42, 0.75)', backdropFilter: 'blur(8px)',
          display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '20px' }} onClick={() => setIsAddModalOpen(false)}>
          <div onClick={e => e.stopPropagation()} style={{
            maxWidth: '560px', width: '100%', maxHeight: '85vh',
            background: 'var(--bg-card)', borderRadius: '24px',
            border: '1px solid var(--bg-glass-border)', padding: '28px',
            boxShadow: '0 25px 50px rgba(0,0,0,0.2)',
            display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Modal Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 style={{ fontSize: '18px', fontWeight: 600, margin: 0, color: 'var(--text-primary)' }}>
                  + Add Contenders to Compare
                </h3>
                <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: '2px 0 0 0' }}> Select any active or completed tournament contender ({selectedParticipantIds.length}/10 selected)
                </p>
              </div>
              <button onClick={() => setIsAddModalOpen(false)} style={{ background: 'var(--bg-glass)', border: '1px solid var(--bg-glass-border)', borderRadius: '50%', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                <FiX size={16} />
              </button>
            </div>

            {/* Search Input */}
            <div style={{ position: 'relative' }}>
              <FiSearch style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input
                type="text" placeholder="Search participant by name or ID (e.g. Aman, ZT-101)..." value={modalSearch}
                onChange={e => setModalSearch(e.target.value)}
                style={{
                  width: '100%', padding: '10px 12px 10px 36px', borderRadius: '12px',
                  border: '1.5px solid var(--bg-glass-border)', fontSize: '13px', outline: 'none',
                  boxSizing: 'border-box' }}
              />
            </div>

            {/* Filter Pills */}
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {[
                { id: 'all', label: 'All Contenders' },
                { id: 'active', label: 'Currently Typing' },
                { id: 'completed', label: 'Completed' },
                { id: 'offline', label: 'Offline' }
              ].map(f => (
                <button
                  key={f.id}
                  type="button" onClick={() => setModalFilter(f.id)}
                  style={{
                    padding: '5px 12px', borderRadius: '8px', border: '1px solid',
                    borderColor: modalFilter === f.id ? '#4f46e5' : '#e2e8f0',
                    background: modalFilter === f.id ? 'rgba(37, 99, 235, 0.12)' : 'var(--bg-card)',
                    color: modalFilter === f.id ? '#4f46e5' : 'var(--text-muted)',
                    fontSize: '11.5px', fontWeight: 500, cursor: 'pointer' }}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {/* Quick Multi-Select Bulk Add Bar */}
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderRadius: '10px', background: 'var(--bg-glass)', border: '1px solid var(--bg-glass-border)' }}>
              <span style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-secondary)' }}>
                Bulk Add ({selectedParticipantIds.length}/10):
              </span>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => handleAddMultiple(modalContenderList)}
                  disabled={modalContenderList.length === 0 || selectedParticipantIds.length >= 10}
                  style={{ padding: '4px 10px', borderRadius: '7px', border: 'none', background: '#4f46e5', color: '#fff', fontSize: '11.5px', fontWeight: 600, cursor: 'pointer', opacity: (modalContenderList.length === 0 || selectedParticipantIds.length >= 10) ? 0.5 : 1 }}
                >
                  + Add All ({Math.min(10, modalContenderList.length)})
                </button>
                <button
                  type="button"
                  onClick={() => handleAddMultiple(modalContenderList.slice(0, 5))}
                  disabled={modalContenderList.length === 0 || selectedParticipantIds.length >= 10}
                  style={{ padding: '4px 10px', borderRadius: '7px', border: '1px solid var(--bg-glass-border)', background: 'var(--bg-card)', color: 'var(--text-primary)', fontSize: '11.5px', fontWeight: 500, cursor: 'pointer' }}
                >
                  Top 5
                </button>
                <button
                  type="button"
                  onClick={() => handleAddMultiple(modalContenderList.slice(0, 3))}
                  disabled={modalContenderList.length === 0 || selectedParticipantIds.length >= 10}
                  style={{ padding: '4px 10px', borderRadius: '7px', border: '1px solid var(--bg-glass-border)', background: 'var(--bg-card)', color: 'var(--text-primary)', fontSize: '11.5px', fontWeight: 500, cursor: 'pointer' }}
                >
                  Top 3
                </button>
                {selectedParticipantIds.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAll}
                    style={{ padding: '4px 10px', borderRadius: '7px', border: '1px solid rgba(239, 68, 68, 0.35)', background: 'rgba(239, 68, 68, 0.14)', color: '#dc2626', fontSize: '11.5px', fontWeight: 500, cursor: 'pointer' }}
                  >
                    Clear All
                  </button>
                )}
              </div>
            </div>

            {/* Contender List */}
            <div style={{ overflowY: 'auto', maxHeight: '360px', display: 'flex', flexDirection: 'column', gap: '8px', paddingRight: '4px' }}>
              {modalContenderList.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)', fontSize: '13px' }}> No participants matched your search.
                </div>
              ) : (
                modalContenderList.map((p) => {
                  const isSelected = selectedParticipantIds.includes(p.id) || selectedParticipantIds.includes(p.studentId);
                  const isStale = isParticipantStale(p.updatedAt);

                  return (
                    <div
                      key={p.id}
                      onClick={() => handleAddParticipant(p)}
                      style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        padding: '10px 14px', borderRadius: '12px',
                        border: `1.5px solid ${isSelected ? '#818cf8' : '#f1f5f9'}`,
                        background: isSelected ? 'rgba(124, 58, 237, 0.12)' : 'var(--bg-card)',
                        cursor: 'pointer', transition: 'all 0.15s ease' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{
                          width: '34px', height: '34px', borderRadius: '50%',
                          background: 'rgba(124, 58, 237, 0.14)', color: '#8b5cf6', fontSize: '14px', fontWeight: 600,
                          display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          {p.avatar || p.name?.charAt(0) || 'S'}
                        </div>
                        <div>
                          <div style={{ fontSize: '13.5px', fontWeight: 600, color: 'var(--text-primary)' }}>
                            {p.name}
                          </div>
                          <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 600 }}> #{p.authoritativeRank} • <span style={{ color: '#4f46e5', fontWeight: 500 }}>{p.wpm || 0} WPM</span> • {p.accuracy || 0}% Acc
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {p.finished ? (
                          <span style={{ fontSize: '11px', color: '#2563eb', fontWeight: 500 }}>Done</span>
                        ) : isStale ? (
                          <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500 }}>Offline</span>
                        ) : (
                          <span style={{ fontSize: '11px', color: '#059669', fontWeight: 500 }}>Typing</span>
                        )}

                        <span style={{
                          padding: '4px 10px', borderRadius: '8px', fontSize: '11.5px', fontWeight: 600,
                          background: isSelected ? '#4f46e5' : 'var(--bg-input)',
                          color: isSelected ? '#ffffff' : 'var(--text-primary)' }}>
                          {isSelected ? '✓ Added' : '+ Add'}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '8px', borderTop: '1px solid var(--bg-glass-border)' }}>
              <button
                type="button" onClick={() => setIsAddModalOpen(false)}
                style={{
                  padding: '10px 20px', borderRadius: '10px', background: '#4f46e5',
                  border: 'none', color: '#fff', fontWeight: 500, fontSize: '13px', cursor: 'pointer' }}
              > Done ({selectedParticipantIds.length} Selected)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ════════════════════ MODAL: PARTICIPANT LIVE TELEMETRY DRAWER ════════════════════ */}
      {selectedDetailStudent && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(15, 23, 42, 0.75)', backdropFilter: 'blur(8px)',
          display: 'flex', justifyContent: 'flex-end' }} onClick={() => setSelectedDetailStudent(null)}>
          <div onClick={e => e.stopPropagation()} style={{
            maxWidth: '500px', width: '100%', height: '100%', overflowY: 'auto',
            background: 'var(--bg-card)', borderLeft: '1px solid var(--bg-glass-border)',
            boxShadow: '-10px 0 40px rgba(0,0,0,0.15)', padding: '32px 28px',
            display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div style={{
                  width: '46px', height: '46px', borderRadius: '50%',
                  background: 'rgba(79, 70, 229, 0.16)', color: '#6366f1', fontSize: '18px', fontWeight: 600,
                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {selectedDetailStudent.avatar || selectedDetailStudent.name?.charAt(0) || 'S'}
                </div>
                <div>
                  <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>
                    {selectedDetailStudent.name}
                  </h2>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}> Rank #{selectedDetailStudent.authoritativeRank} • ID: {selectedDetailStudent.studentId || 'ZT-101'}
                  </div>
                </div>
              </div>

              <button onClick={() => setSelectedDetailStudent(null)} style={{ background: 'var(--bg-glass)', border: '1px solid var(--bg-glass-border)', borderRadius: '50%', width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                <FiX size={18} />
              </button>
            </div>

            {/* 6 Grid Stats */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px' }}>
              <div style={{ padding: '14px', background: 'rgba(37, 99, 235, 0.12)', borderRadius: '14px', border: '1px solid rgba(59, 130, 246, 0.35)' }}>
                <div style={{ fontSize: '11px', color: '#3b82f6', fontWeight: 500 }}>SPEED (WPM)</div>
                <div style={{ fontSize: '24px', fontWeight: 600, color: '#2563eb' }}>{selectedDetailStudent.wpm || 0}</div>
              </div>
              <div style={{ padding: '14px', background: 'rgba(16, 185, 129, 0.14)', borderRadius: '14px', border: '1px solid rgba(16, 185, 129, 0.35)' }}>
                <div style={{ fontSize: '11px', color: '#10b981', fontWeight: 500 }}>ACCURACY</div>
                <div style={{ fontSize: '24px', fontWeight: 600, color: '#10b981' }}>{selectedDetailStudent.accuracy || 0}%</div>
              </div>
              <div style={{ padding: '14px', background: 'var(--bg-glass)', borderRadius: '14px', border: '1px solid var(--bg-glass-border)' }}>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500 }}>TOTAL SCORE</div>
                <div style={{ fontSize: '20px', fontWeight: 600, color: 'var(--text-primary)' }}>{selectedDetailStudent.score || 0}</div>
              </div>
              <div style={{ padding: '14px', background: 'rgba(239, 68, 68, 0.14)', borderRadius: '14px', border: '1px solid rgba(239, 68, 68, 0.35)' }}>
                <div style={{ fontSize: '11px', color: '#ef4444', fontWeight: 500 }}>MISTAKES</div>
                <div style={{ fontSize: '20px', fontWeight: 600, color: '#ef4444' }}>{selectedDetailStudent.mistakes || 0}</div>
              </div>
              <div style={{ padding: '14px', background: 'var(--bg-glass)', borderRadius: '14px', border: '1px solid var(--bg-glass-border)' }}>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500 }}>CORRECT CHARS</div>
                <div style={{ fontSize: '20px', fontWeight: 600, color: '#10b981' }}>{selectedDetailStudent.correctChars || 0}</div>
              </div>
              <div style={{ padding: '14px', background: 'var(--bg-glass)', borderRadius: '14px', border: '1px solid var(--bg-glass-border)' }}>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500 }}>TOTAL TYPED</div>
                <div style={{ fontSize: '20px', fontWeight: 600, color: 'var(--text-primary)' }}>{selectedDetailStudent.totalTyped || 0}</div>
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)', marginBottom: '6px' }}>
                <span>Tournament Progress</span>
                <span>{selectedDetailStudent.progress || 0}%</span>
              </div>
              <div style={{ height: '8px', background: 'var(--bg-input)', borderRadius: '9999px', overflow: 'hidden' }}>
                <div style={{ width: `${selectedDetailStudent.progress || 0}%`, height: '100%', background: '#4f46e5', borderRadius: '9999px' }} />
              </div>
            </div>

            <button
              type="button" onClick={() => setSelectedDetailStudent(null)}
              style={{
                width: '100%', height: '44px', borderRadius: '12px',
                background: '#4f46e5', color: '#ffffff', fontWeight: 600, fontSize: '13.5px', border: 'none', cursor: 'pointer', marginTop: 'auto' }}
            > Close Telemetry
            </button>
          </div>
        </div>
      )}

      {/* ════════════════════ MODAL: SHARE COMPARISON ════════════════════ */}
      {showShareModal && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(15, 23, 42, 0.75)',
          backdropFilter: 'blur(8px)', display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '20px' }} onClick={() => setShowShareModal(false)}>
          <div onClick={e => e.stopPropagation()} style={{
            maxWidth: '460px', width: '100%', background: 'var(--bg-card)', borderRadius: '24px',
            border: '1px solid var(--bg-glass-border)', padding: '28px', boxShadow: '0 25px 50px rgba(0,0,0,0.2)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
              <h3 style={{ fontSize: '18px', fontWeight: 600, margin: 0, color: 'var(--text-primary)' }}> Share Competitor Comparison
              </h3>
              <button onClick={() => setShowShareModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}><FiX size={20} /></button>
            </div>

            <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '0 0 18px 0' }}> Share this live comparison dashboard with students or tournament spectators:
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <button
                type="button" onClick={handleCopyShareLink}
                style={{
                  padding: '12px 16px', borderRadius: '12px', border: '1px solid var(--bg-glass-border)',
                  background: 'var(--bg-glass)', color: 'var(--text-primary)', fontWeight: 500, fontSize: '13.5px',
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <FiCopy style={{ color: '#4f46e5' }} /> Copy Comparison Link
                </span>
                {copiedToast && <span style={{ color: '#10b981', fontSize: '12px' }}>Copied!</span>}
              </button>

              <a
                href={`https://wa.me/?text=${encodeURIComponent(`Check out this live typing comparison on Z Typers: ${window.location.href}`)}`}
                target="_blank" rel="noreferrer" style={{
                  padding: '12px 16px', borderRadius: '12px', border: 'none',
                  background: '#25D366', color: '#ffffff', fontWeight: 500, fontSize: '13.5px',
                  display: 'flex', alignItems: 'center', gap: '8px', textDecoration: 'none', justifyContent: 'center' }}
              > Share via WhatsApp
              </a>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '20px' }}>
              <button
                type="button" onClick={() => setShowShareModal(false)}
                style={{ padding: '10px 22px', borderRadius: '10px', border: 'none', background: '#4f46e5', color: '#fff', fontWeight: 500, cursor: 'pointer' }}
              > Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Copy Toast Notification */}
      {copiedToast && (
        <div style={{
          position: 'fixed', bottom: '24px', right: '24px', zIndex: 10000,
          background: '#0f172a', color: '#ffffff', padding: '12px 20px', borderRadius: '12px',
          fontWeight: 500, fontSize: '13.5px', boxShadow: '0 10px 25px rgba(0,0,0,0.2)',
          display: 'flex', alignItems: 'center', gap: '8px' }}>
          <FiCheck style={{ color: '#10b981' }} /> Link copied to clipboard!
        </div>
      )}
    </div>
  );
}
