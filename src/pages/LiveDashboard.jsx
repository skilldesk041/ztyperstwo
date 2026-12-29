import { useCompetitionClock } from '../hooks/useCompetitionClock';
import React, { useState, useEffect, useMemo } from 'react';
import { db } from '../lib/firebase';
import { collection, onSnapshot, doc, query, where } from 'firebase/firestore';
import { calculateAuthoritativeTimer, calculateCountdownRemaining } from '../lib/serverTimer';
import { 
  FiUsers, FiZap, FiTarget, FiClock, FiAward, FiX, 
  FiActivity, FiTrendingUp, FiCheckCircle, FiRadio, 
  FiAlertCircle, FiWifi, FiWifiOff, FiChevronLeft, FiBarChart2,
  FiCalendar, FiFileText, FiArrowRight, FiCheck, FiPlay
} from 'react-icons/fi';
import { Line } from 'react-chartjs-2';
import { 
  Chart as ChartJS, CategoryScale, LinearScale, PointElement, 
  LineElement, Title, Tooltip, Legend, Filler 
} from 'chart.js';
import { Link, useNavigate } from 'react-router-dom';
import Seo from '../components/Seo';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend, Filler);

const CHART_COLORS = [
  '#4f46e5', '#2563eb', '#10b981', '#f59e0b', '#ef4444', 
  '#8b5cf6', '#06b6d4', '#f97316', '#ec4899', '#14b8a6' ];

export default function LiveDashboard() {
  const navigate = useNavigate();
  const [settings, setSettings] = useState(null);
    const { now: serverNow, ready: clockReady } = useCompetitionClock('playground', settings?.status);
  const [liveParticipants, setLiveParticipants] = useState([]);
  const [upcomingEvents, setUpcomingEvents] = useState([]);
  const [timeRemaining, setTimeRemaining] = useState(0);
  const [selectedStudentId, setSelectedStudentId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [currentDateTime, setCurrentDateTime] = useState('');


  // Live Date/Time updater
  useEffect(() => {
    const updateDateTime = () => {
      const now = new Date();
      const options = { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true };
      setCurrentDateTime(now.toLocaleString('en-US', options));
    };
    updateDateTime();
    const timer = setInterval(updateDateTime, 30000);
    return () => clearInterval(timer);
  }, []);

  // Firestore Subscriptions
  useEffect(() => {
    // 1. Live Playground Settings
    const unsubSettings = onSnapshot(doc(db, 'settings', 'playground'), (docSnap) => {
      if (docSnap.exists()) {
        setSettings(docSnap.data());
      } else {
        setSettings(null);
      }
      setLoading(false);
    }, (err) => {
      console.warn('Dashboard settings listener error:', err.message);
      setLoading(false);
    });

    // 2. Live Participants Telemetry
    const unsubParticipants = onSnapshot(collection(db, 'playground_participants'), (snapshot) => {
      const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      setLiveParticipants(data);
    }, (err) => {
      console.warn('Dashboard participants listener error:', err.message);
    });

    // 3. Upcoming Events from events collection
    const qEvents = query(collection(db, 'events'), where('published', '==', true), where('visibility', '==', 'public'));
    const unsubEvents = onSnapshot(qEvents, (snapshot) => {
      const evts = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })).filter(event => event.visibility !== 'private' && !['draft', 'archived', 'cancelled'].includes(event.status));
      evts.sort((a, b) => (a.eventDate || '').localeCompare(b.eventDate || ''));
      setUpcomingEvents(evts);
    }, (err) => {
      console.warn('Upcoming events listener error:', err.message);
    });

    return () => {
      unsubSettings();
      unsubParticipants();
      unsubEvents();
    };
  }, []);


  const participants = useMemo(() => liveParticipants.filter(participant =>
    !settings?.roundStartedAt || participant.roundStartedAt === settings.roundStartedAt
  ), [liveParticipants, settings]);

  // Authoritative Timer Interval
  useEffect(() => {
    if (!clockReady || !settings || (settings.status !== 'active' && settings.status !== 'countdown')) return;

    const updateTimer = () => {
      if (settings.status === 'active' && settings.startedAt && settings.duration) {
        const timerResult = calculateAuthoritativeTimer(settings.startedAt, settings.duration, serverNow());
        setTimeRemaining(Math.max(0, timerResult.timeLeft));
      } else if (settings.status === 'countdown' && settings.countdownStartedAt) {
         setTimeRemaining(calculateCountdownRemaining(settings.countdownStartedAt, settings.countdownSeconds || 3, serverNow()));
      }
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [settings, clockReady, serverNow]);

  const displayParticipants = useMemo(
    () => [...participants].sort((a, b) => (b.score || b.wpm || 0) - (a.score || a.wpm || 0)),
    [participants]
  );

  const selectedStudent = useMemo(() => {
    if (!selectedStudentId) return null;
    return displayParticipants.find(p => p.id === selectedStudentId || p.studentId === selectedStudentId);
  }, [displayParticipants, selectedStudentId]);

  const formatMinutesSeconds = (seconds) => {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = Math.floor(seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  // KPIs
  const activeTournamentsCount = (settings?.status === 'active' || settings?.status === 'countdown') ? 1 : (upcomingEvents.filter(e => e.status === 'live').length);
  const totalParticipantsOnline = participants.length;
  const testsCompleted = participants.filter(p => p.finished).length;
  const participantCapacity = Number(settings?.maxParticipants) || Number(settings?.selectedStudentIds?.length) || 0;
  const participantProgress = participantCapacity > 0
    ? Math.min(100, Math.round((participants.length / participantCapacity) * 100))
    : 0;
  
  const avgWpm = participants.length 
    ? Math.round(participants.reduce((acc, p) => acc + (p.wpm || 0), 0) / participants.length)
    : 0;

  const avgAccuracy = participants.length 
    ? Math.round(participants.reduce((acc, p) => acc + (p.accuracy || 0), 0) / participants.length)
    : 0;

  // WPM Performance Chart Data
  const wpmChartData = useMemo(() => {
    const dataPoints = (participants[0]?.wpmHistory || []).map(sample => sample.wpm);
    return {
      labels: dataPoints.map((_, index) => String(index + 1)),
      datasets: [
        {
          label: 'WPM',
          data: dataPoints,
          borderColor: '#4f46e5',
          backgroundColor: 'rgba(79, 70, 229, 0.08)',
          borderWidth: 2.5,
          tension: 0.35,
          pointBackgroundColor: '#4f46e5',
          pointBorderColor: '#ffffff',
          pointBorderWidth: 2,
          pointRadius: 4,
          pointHoverRadius: 6,
          fill: true,
        }
      ]
    };
  }, [participants]);

  // Accuracy Over Time Chart Data
  const accChartData = useMemo(() => {
    const dataPoints = (participants[0]?.accuracyHistory || []).map(sample => sample.accuracy);
    return {
      labels: dataPoints.map((_, index) => String(index + 1)),
      datasets: [
        {
          label: 'Accuracy %',
          data: dataPoints,
          borderColor: '#10b981',
          backgroundColor: 'rgba(16, 185, 129, 0.12)',
          borderWidth: 2.5,
          tension: 0.35,
          pointBackgroundColor: '#10b981',
          pointBorderColor: '#ffffff',
          pointBorderWidth: 2,
          pointRadius: 4,
          pointHoverRadius: 6,
          fill: true,
        }
      ]
    };
  }, [participants]);

  const cleanChartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#0f172a',
        padding: 8,
        titleColor: '#94a3b8',
        bodyColor: '#ffffff',
        displayColors: false,
        callbacks: {
          label: (ctx) => `${ctx.dataset.label}: ${ctx.raw}` }
      }
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: { color: '#94a3b8', font: { size: 11 } }
      },
      y: {
        min: 0,
        max: 100,
        grid: { color: '#f1f5f9' },
        ticks: { color: '#94a3b8', font: { size: 11 }, stepSize: 25 }
      }
    }
  };

  const displayUpcomingEvents = useMemo(() => {
    return upcomingEvents.slice(0, 5);
  }, [upcomingEvents]);

  return (
    <div style={{ backgroundColor: '#f8fafc', minHeight: '100vh', padding: '24px 32px 60px 32px', color: '#0f172a', fontFamily: 'var(--font-primary)' }}>
      <Seo title="Live Dashboard - Real-time Typing Tournament Overview" />
      {loading && <p role="status" style={{ color: '#64748b' }}>Loading live competition data…</p>}

      {/* ══════════════ 1. TOP MAIN HEADER ══════════════ */}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        marginBottom: '24px', flexWrap: 'wrap', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            width: '42px', height: '42px', borderRadius: '12px',
            background: 'linear-gradient(135deg, rgba(79, 70, 229, 0.12) 0%, rgba(37, 99, 235, 0.12) 100%)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#4f46e5',
          }}>
            <FiRadio size={22} className="live-pulse" />
          </div>
          <div>
            <h1 style={{ fontSize: '22px', fontWeight: 600, margin: 0, letterSpacing: '-0.02em', color: '#0f172a' }}> Live Dashboard
            </h1>
            <p style={{ fontSize: '13px', color: '#64748b', margin: '2px 0 0 0', fontWeight: 500 }}> Real-time overview of all ongoing tournaments and activities
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          {/* Date & Time pill */}
          <div style={{
            background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '10px',
            padding: '8px 14px', display: 'flex', alignItems: 'center', gap: '8px',
            fontSize: '13px', fontWeight: 600, color: '#334155',
          }}>
            <FiCalendar size={14} style={{ color: '#64748b' }} />
            {currentDateTime}
          </div>
        </div>
      </div>

      {/* ══════════════ 2. TOP METRIC KPI CARDS (5 Cards) ══════════════ */}
      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
        gap: '16px', marginBottom: '24px' }}>
        {/* Card 1: Live Tournaments */}
        <div style={{ background: '#ffffff', borderRadius: '16px', padding: '18px 20px', border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: 'rgba(124, 58, 237, 0.08)', color: '#7c3aed', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <FiRadio size={20} />
          </div>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 600, color: '#64748b' }}>Live Tournaments</div>
            <div style={{ fontSize: '22px', fontWeight: 600, color: '#0f172a', lineHeight: 1.2 }}>{activeTournamentsCount}</div>
            <div style={{ fontSize: '11px', fontWeight: 600, color: '#7c3aed', marginTop: '2px' }}>Currently Running</div>
          </div>
        </div>

        {/* Card 2: Participants Online */}
        <div style={{ background: '#ffffff', borderRadius: '16px', padding: '18px 20px', border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: 'rgba(16, 185, 129, 0.08)', color: '#10b981', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <FiUsers size={20} />
          </div>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 600, color: '#64748b' }}>Participants Online</div>
            <div style={{ fontSize: '22px', fontWeight: 600, color: '#0f172a', lineHeight: 1.2 }}>{totalParticipantsOnline}</div>
            <div style={{ fontSize: '11px', fontWeight: 600, color: '#10b981', marginTop: '2px' }}>Across all events</div>
          </div>
        </div>

        {/* Card 3: Tests Completed */}
        <div style={{ background: '#ffffff', borderRadius: '16px', padding: '18px 20px', border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: 'rgba(37, 99, 235, 0.08)', color: '#2563eb', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <FiFileText size={20} />
          </div>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 600, color: '#64748b' }}>Tests Completed</div>
            <div style={{ fontSize: '22px', fontWeight: 600, color: '#0f172a', lineHeight: 1.2 }}>{testsCompleted}</div>
            <div style={{ fontSize: '11px', fontWeight: 600, color: '#2563eb', marginTop: '2px' }}>Current session</div>
          </div>
        </div>

        {/* Card 4: Avg WPM (Live) */}
        <div style={{ background: '#ffffff', borderRadius: '16px', padding: '18px 20px', border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: 'rgba(245, 158, 11, 0.08)', color: '#f59e0b', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <FiZap size={20} />
          </div>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 600, color: '#64748b' }}>Avg WPM (Live)</div>
            <div style={{ fontSize: '22px', fontWeight: 600, color: '#0f172a', lineHeight: 1.2 }}>{avgWpm}</div>
            <div style={{ fontSize: '11px', fontWeight: 600, color: '#f59e0b', marginTop: '2px' }}>Overall Average</div>
          </div>
        </div>

        {/* Card 5: Accuracy (Live) */}
        <div style={{ background: '#ffffff', borderRadius: '16px', padding: '18px 20px', border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: 'rgba(16, 185, 129, 0.08)', color: '#10b981', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <FiTarget size={20} />
          </div>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 600, color: '#64748b' }}>Accuracy (Live)</div>
            <div style={{ fontSize: '22px', fontWeight: 600, color: '#0f172a', lineHeight: 1.2 }}>{avgAccuracy}%</div>
            <div style={{ fontSize: '11px', fontWeight: 600, color: '#10b981', marginTop: '2px' }}>Overall Accuracy</div>
          </div>
        </div>
      </div>

      {/* ══════════════ 3. MIDDLE SECTION (2 Columns: 65% / 35%) ══════════════ */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '20px', marginBottom: '24px' }}>
        
        {/* ─── LEFT COLUMN (65%) ─── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', flex: 2 }}>
          
          {/* Live Event Card */}
          <div style={{ background: '#ffffff', borderRadius: '20px', border: '1px solid #e2e8f0', padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '18px' }}>
              <div>
                <div style={{ fontSize: '12px', fontWeight: 500, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '6px' }}> Live Event
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{
                    background: '#ede9fe', color: '#6d28d9', fontSize: '11.5px', fontWeight: 600,
                    padding: '3px 10px', borderRadius: '9999px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <span className="live-pulse" style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#6d28d9' }} /> LIVE
                  </span>
                  <h2 style={{ fontSize: '17px', fontWeight: 600, color: '#0f172a', margin: 0 }}>
                    {settings?.competitionTitle || 'No active competition'}
                  </h2>
                </div>
              </div>

              {/* Time Left Badge */}
              <div style={{
                background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '10px',
                padding: '6px 14px', textAlign: 'center' }}>
                <div style={{ fontSize: '15px', fontWeight: 600, color: '#059669', fontFamily: 'var(--font-mono)' }}>
                  {settings?.status === 'active' || settings?.status === 'countdown' ? formatMinutesSeconds(timeRemaining) : '—'}
                </div>
                <div style={{ fontSize: '10px', fontWeight: 500, color: '#10b981', marginTop: '1px' }}> Time Left
                </div>
              </div>
            </div>

            {/* Progress bar */}
            <div style={{ marginBottom: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 600, color: '#64748b', marginBottom: '6px' }}>
                <span>Progress</span>
                <span>Participants: <strong style={{ color: '#0f172a' }}>{participants.length}{participantCapacity ? ` / ${participantCapacity}` : ''}</strong></span>
              </div>
              <div style={{ height: '8px', background: '#f1f5f9', borderRadius: '9999px', overflow: 'hidden', display: 'flex' }}>
                <div style={{
                  width: `${participantProgress}%`,
                  background: 'linear-gradient(90deg, #4f46e5 0%, #7c3aed 100%)',
                  borderRadius: '9999px' }} />
              </div>
              <div style={{ textAlign: 'right', fontSize: '11px', fontWeight: 500, color: '#64748b', marginTop: '4px' }}>
                {participantProgress}%
              </div>
            </div>

            {/* Metadata strip */}
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              paddingTop: '16px', borderTop: '1px solid #f1f5f9', flexWrap: 'wrap', gap: '14px' }}>
              <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <FiClock size={12} /> Duration
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 500, color: '#0f172a' }}>
                    {settings?.duration ? `${Math.round(settings.duration / 60)} Min` : '—'}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <FiBarChart2 size={12} /> Difficulty
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 500, color: '#f59e0b', textTransform: 'capitalize' }}>
                    {settings?.difficulty || '—'}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <FiFileText size={12} /> Type
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 500, color: '#2563eb' }}> English
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <FiPlay size={12} /> Started At
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 500, color: '#7c3aed' }}> {settings?.startedAt ? new Date(settings.startedAt?.toMillis?.() ?? settings.startedAt).toLocaleTimeString() : "—"}
                  </div>
                </div>
              </div>

              <Link
                to="/live" style={{
                  background: '#4f46e5', color: '#ffffff', padding: '10px 18px', borderRadius: '12px',
                  fontSize: '13.5px', fontWeight: 500, textDecoration: 'none', display: 'inline-flex',
                  alignItems: 'center', gap: '8px', boxShadow: '0 4px 12px rgba(79, 70, 229, 0.25)' }}
              >
                <FiBarChart2 size={16} /> View Live Rankings
              </Link>
            </div>
          </div>

          {/* ─── Performance Graphs Row (2 side-by-side) ─── */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>
            
            {/* Chart 1: WPM Performance (Live) */}
            <div style={{ background: '#ffffff', borderRadius: '20px', border: '1px solid #e2e8f0', padding: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                <h3 style={{ fontSize: '14px', fontWeight: 600, color: '#0f172a', margin: 0 }}> WPM Performance (Live)
                </h3>
                <span style={{
                  background: '#4f46e5', color: '#ffffff', fontSize: '11.5px', fontWeight: 600,
                  padding: '2px 8px', borderRadius: '9999px' }}>
                  {avgWpm} WPM
                </span>
              </div>
              <div style={{ height: '170px' }}>
                <Line data={wpmChartData} options={cleanChartOptions} />
              </div>
            </div>

            {/* Chart 2: Accuracy Over Time */}
            <div style={{ background: '#ffffff', borderRadius: '20px', border: '1px solid #e2e8f0', padding: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                <h3 style={{ fontSize: '14px', fontWeight: 600, color: '#0f172a', margin: 0 }}> Accuracy Over Time
                </h3>
                <span style={{
                  background: '#10b981', color: '#ffffff', fontSize: '11.5px', fontWeight: 600,
                  padding: '2px 8px', borderRadius: '9999px' }}>
                  {avgAccuracy}%
                </span>
              </div>
              <div style={{ height: '170px' }}>
                <Line data={accChartData} options={cleanChartOptions} />
              </div>
            </div>

          </div>
        </div>

        {/* ─── RIGHT COLUMN (35%) ─── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', flex: 1 }}>
          
          {/* Live Participants List */}
          <div style={{ background: '#ffffff', borderRadius: '20px', border: '1px solid #e2e8f0', padding: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 600, color: '#0f172a', margin: 0 }}> Live Participants
              </h3>
              <Link to="/live" style={{ fontSize: '12px', fontWeight: 500, color: '#4f46e5', textDecoration: 'none' }}> View All
              </Link>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {displayParticipants.length === 0 && <p>No participants have joined this session.</p>}
              {displayParticipants.slice(0, 5).map((p, idx) => {
                const rankColor = idx === 0 ? '#f59e0b' : idx === 1 ? '#94a3b8' : idx === 2 ? '#d97706' : '#cbd5e1';
                const rankBg = idx === 0 ? '#fef3c7' : idx === 1 ? '#f1f5f9' : idx === 2 ? '#ffedd5' : '#f8fafc';
                const rankTextColor = idx === 0 ? '#b45309' : idx === 1 ? '#475569' : idx === 2 ? '#c2410c' : '#64748b';

                return (
                  <div
                    key={p.id || idx}
                    onClick={() => setSelectedStudentId(p.id)}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      padding: '10px 12px', borderRadius: '12px', background: '#ffffff',
                      border: '1px solid #f1f5f9', cursor: 'pointer', transition: 'all 0.15s ease',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc'; e.currentTarget.style.borderColor = '#e2e8f0'; }}
                    onMouseLeave={e => { e.currentTarget.style.background = '#ffffff'; e.currentTarget.style.borderColor = '#f1f5f9'; }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div style={{
                        width: '24px', height: '24px', borderRadius: '50%',
                        background: rankBg, color: rankTextColor, fontSize: '11px', fontWeight: 600,
                        display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1px solid ${rankColor}` }}>
                        {idx + 1}
                      </div>

                      <div style={{
                        width: '32px', height: '32px', borderRadius: '50%',
                        background: '#e0e7ff', color: '#4338ca', fontSize: '13px', fontWeight: 500,
                        display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        {p.avatar || p.name.charAt(0)}
                      </div>

                      <div style={{ fontSize: '13.5px', fontWeight: 500, color: '#0f172a' }}>
                        {p.name}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <span style={{ fontSize: '13.5px', fontWeight: 600, color: '#4f46e5' }}>
                        {p.wpm || 0} WPM
                      </span>
                      <span style={{ fontSize: '13px', fontWeight: 500, color: '#10b981' }}>
                        {p.accuracy || 0}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Recent Activities */}
          <div style={{ background: '#ffffff', borderRadius: '20px', border: '1px solid #e2e8f0', padding: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 600, color: '#0f172a', margin: 0 }}> Recent Activities
              </h3>
              <button type="button" onClick={() => navigate('/admin')} style={{ background: 'none', border: 'none', fontSize: '12px', fontWeight: 500, color: '#4f46e5', cursor: 'pointer' }}> View All
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <p>No activity to display.</p>
            </div>
          </div>

        </div>
      </div>

      {/* ══════════════ 4. BOTTOM SECTION: UPCOMING EVENTS TABLE ══════════════ */}
      <div style={{ background: '#ffffff', borderRadius: '20px', border: '1px solid #e2e8f0', padding: '22px 24px', overflow: 'hidden' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
          <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#0f172a', margin: 0 }}> Upcoming Events
          </h3>
          <Link to="/events" style={{ fontSize: '12.5px', fontWeight: 500, color: '#4f46e5', textDecoration: 'none' }}> View All
          </Link>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13.5px' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid #f1f5f9', color: '#64748b' }}>
                <th style={{ padding: '12px 16px', fontWeight: 600 }}>Event Name</th>
                <th style={{ padding: '12px 16px', fontWeight: 600 }}>Date & Time</th>
                <th style={{ padding: '12px 16px', fontWeight: 600 }}>Participants</th>
                <th style={{ padding: '12px 16px', fontWeight: 600 }}>Prize Pool</th>
                <th style={{ padding: '12px 16px', fontWeight: 600 }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {displayUpcomingEvents.map(ev => (
                <tr key={ev.id} style={{ borderBottom: '1px solid #f8fafc', transition: 'background 0.15s' }}>
                  <td style={{ padding: '14px 16px', fontWeight: 500, color: '#0f172a' }}>
                    {ev.title}
                  </td>
                  <td style={{ padding: '14px 16px', color: '#475569' }}>
                    {ev.eventDate ? `${ev.eventDate}${ev.eventTime ? `, ${ev.eventTime}` : ''}` : '—'}
                  </td>
                  <td style={{ padding: '14px 16px', color: '#475569' }}>
                    {Number(ev.currentParticipants) || 0} / {ev.maxParticipants || '—'}
                  </td>
                  <td style={{ padding: '14px 16px', fontWeight: 500, color: '#0f172a' }}> {Number(ev.prize) > 0 ? `₹${Number(ev.prize).toLocaleString('en-IN')}` : '—'}
                  </td>
                  <td style={{ padding: '14px 16px' }}>
                    <span style={{
                      background: '#eff6ff', color: '#2563eb', fontSize: '12px', fontWeight: 500,
                      padding: '4px 12px', borderRadius: '9999px', border: '1px solid #bfdbfe' }}> {ev.status || 'Published'}
                    </span>
                  </td>
                </tr>
              ))}
              {displayUpcomingEvents.length === 0 && (
                <tr><td colSpan="5" style={{ padding: 24, textAlign: 'center', color: '#64748b' }}>No published events.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ══════════════ 5. COMPETITOR DETAIL PERFORMANCE MODAL ══════════════ */}
      {selectedStudent && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          background: 'rgba(15, 23, 42, 0.75)', backdropFilter: 'blur(8px)',
          display: 'flex', justifyContent: 'center', alignItems: 'center',
          padding: '24px 16px', animation: 'fadeIn 0.2s ease-out',
        }} onClick={() => setSelectedStudentId(null)}>
          <div onClick={e => e.stopPropagation()} style={{
            maxWidth: '680px', width: '100%', maxHeight: '90vh', overflowY: 'auto',
            background: '#ffffff', borderRadius: '24px', border: '1px solid #e2e8f0',
            boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.25)', padding: '28px',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <div>
                <h2 style={{ fontSize: '20px', fontWeight: 600, color: '#0f172a', margin: 0 }}>
                  {selectedStudent.name}
                </h2>
                <p style={{ fontSize: '13px', color: '#64748b', margin: '3px 0 0 0' }}> ID: {selectedStudent.studentId || '—'}
                </p>
              </div>
              <button
                onClick={() => setSelectedStudentId(null)}
                style={{
                  width: '36px', height: '36px', borderRadius: '50%', border: '1px solid #e2e8f0',
                  background: '#f8fafc', color: '#64748b', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <FiX size={18} />
              </button>
            </div>

            {/* 10 Stats Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '12px', marginBottom: '20px' }}>
              <div style={{ padding: '12px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>Current WPM</div>
                <div style={{ fontSize: '20px', fontWeight: 600, color: '#4f46e5' }}>{selectedStudent.wpm || 0}</div>
              </div>
              <div style={{ padding: '12px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>Accuracy</div>
                <div style={{ fontSize: '20px', fontWeight: 600, color: '#10b981' }}>{selectedStudent.accuracy || 0}%</div>
              </div>
              <div style={{ padding: '12px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>Total Score</div>
                <div style={{ fontSize: '20px', fontWeight: 600, color: '#0f172a' }}>{selectedStudent.score || 0}</div>
              </div>
              <div style={{ padding: '12px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>Errors</div>
                <div style={{ fontSize: '20px', fontWeight: 600, color: '#ef4444' }}>{selectedStudent.mistakes || 0}</div>
              </div>
            </div>

            {/* Progress */}
            <div style={{ marginBottom: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', fontWeight: 600, color: '#475569', marginBottom: '6px' }}>
                <span>Tournament Progress</span>
                <span>{selectedStudent.progress || 0}%</span>
              </div>
              <div style={{ height: '8px', background: '#f1f5f9', borderRadius: '9999px', overflow: 'hidden' }}>
                <div style={{ width: `${selectedStudent.progress || 0}%`, height: '100%', background: '#10b981', borderRadius: '9999px' }} />
              </div>
            </div>

            <button
              onClick={() => setSelectedStudentId(null)}
              style={{
                width: '100%', height: '44px', borderRadius: '12px',
                background: '#4f46e5', color: '#ffffff', fontWeight: 500, fontSize: '14px', border: 'none', cursor: 'pointer' }}
            > Close Performance Panel
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
