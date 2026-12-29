import { useState, useEffect, useMemo } from 'react';
import { collection, doc, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useParams, Link } from 'react-router-dom';
import { FiUsers, FiDollarSign, FiDownload, FiArrowLeft, FiAward, FiBarChart2, FiFileText, FiSearch, FiZap, FiTarget } from 'react-icons/fi';
import { Bar } from 'react-chartjs-2';
import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend } from 'chart.js';
import * as XLSX from 'xlsx';
import { generateCertificate } from '../../lib/certificateGenerator';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend);

export default function EventAnalytics() {
  const { eventId } = useParams();
  const [event, setEvent] = useState(null);
  const [eventMissing, setEventMissing] = useState(false);
  const [enrollments, setEnrollments] = useState([]);
  const [storedHistory, setHistoryRecord] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);

  // Single-document listener (no longer downloads the entire events collection!)
  useEffect(() => {
    if (!eventId) return;
    const unsubEvent = onSnapshot(doc(db, 'events', eventId), (snap) => {
      if (snap.exists()) {
        setEvent({ id: snap.id, ...snap.data() });
        setEventMissing(false);
      } else {
        setEvent(null);
        setEventMissing(true);
      }
      setLoading(false);
    }, () => {
      setEventMissing(true);
      setLoading(false);
    });

    const q = query(collection(db, 'event_enrollments'), where('eventId', '==', eventId));
    const unsubEnrollments = onSnapshot(q, (snap) => {
      setEnrollments(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });

    return () => {
      unsubEvent();
      unsubEnrollments();
    };
  }, [eventId]);

  const historyRecord = event?.competitionId ? storedHistory : null;
  // Load real competition history metrics when linked to a competition
  useEffect(() => {
    if (!event?.competitionId) {
      return;
    }
    const unsub = onSnapshot(doc(db, 'competition_history', `event_${event.competitionId}`), (snap) => {
      setHistoryRecord(snap.exists() ? snap.data() : null);
    });
    return () => unsub();
  }, [event?.competitionId]);

  const filteredEnrollments = useMemo(() => {
    if (!searchQuery.trim()) return enrollments;
    const q = searchQuery.toLowerCase();
    return enrollments.filter(e =>
      (e.name || '').toLowerCase().includes(q) ||
      (e.email || '').toLowerCase().includes(q) ||
      (e.phone || '').toLowerCase().includes(q) ||
      (e.studentId || '').toLowerCase().includes(q)
    );
  }, [enrollments, searchQuery]);

  const revenue = useMemo(
    () => enrollments.reduce((sum, e) => sum + (Number(e.amount ?? e.entryFee ?? event?.entryFee) || 0), 0),
    [enrollments, event?.entryFee]
  );

  const compParticipants = Array.isArray(historyRecord?.participants) ? historyRecord.participants : [];
  const avgWpm = compParticipants.length
    ? (compParticipants.reduce((sum, p) => sum + (Number(p.wpm) || 0), 0) / compParticipants.length).toFixed(1)
    : '—';
  const avgAccuracy = compParticipants.length
    ? `${(compParticipants.reduce((sum, p) => sum + (Number(p.accuracy) || 0), 0) / compParticipants.length).toFixed(1)}%`
    : '—';
  const completionRate = enrollments.length && compParticipants.length
    ? `${Math.min(100, Math.round((compParticipants.length / enrollments.length) * 100))}%`
    : '—';

  const exportCSV = () => {
    const data = filteredEnrollments.map((e, i) => ({
      '#': i + 1,
      'Name': e.name,
      'Student ID': e.studentId || '-',
      'Email': e.email || '-',
      'Phone': e.phone || '-',
      'Status': e.status || '-',
      'Payment Status': e.paymentStatus || '-',
      'Amount': e.amount ?? e.entryFee ?? 0,
      'Enrolled At': e.enrolledAt ? new Date(e.enrolledAt).toLocaleString() : '-',
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Enrollments');
    XLSX.writeFile(wb, `${(event?.title || 'event').replace(/[^a-z0-9]/gi, '_')}_enrollments.xlsx`);
  };

  const handleDownloadCertificate = (enrollment) => {
    const perf = compParticipants.find(p => p.studentId === enrollment.studentId || p.id === enrollment.studentId);
    generateCertificate({
      studentName: enrollment.name,
      eventTitle: event?.title || 'Typing Competition',
      rank: perf?.rank || '-',
      wpm: perf?.wpm ?? '-',
      date: event?.eventDate || new Date().toISOString().split('T')[0],
    });
  };

  const enrollmentByDate = {};
  enrollments.forEach(e => {
    const date = e.enrolledAt ? new Date(e.enrolledAt).toLocaleDateString('en-IN') : 'Unknown';
    enrollmentByDate[date] = (enrollmentByDate[date] || 0) + 1;
  });
  const chartData = {
    labels: Object.keys(enrollmentByDate),
    datasets: [{
      label: 'Enrollments',
      data: Object.values(enrollmentByDate),
      backgroundColor: 'rgba(37, 99, 235, 0.72)',
      borderColor: 'rgba(37, 99, 235, 1)',
      borderWidth: 1,
      borderRadius: 6,
    }],
  };
  const chartOptions = {
    responsive: true,
    plugins: {
      legend: { display: false },
      title: { display: true, text: 'Registration Trend', font: { size: 14, weight: 'bold' } },
    },
    scales: {
      y: { beginAtZero: true, ticks: { stepSize: 1 } },
    },
  };

  if (loading) {
    return <div className="page-container fade-in" style={{ textAlign: 'center', paddingTop: '100px' }}><div className="timer">Loading...</div></div>;
  }

  if (eventMissing) {
    return (
      <div className="page-container fade-in" style={{ textAlign: 'center', paddingTop: '80px' }}>
        <h1 className="page-title">Event Unavailable</h1>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '20px' }}>
          This event was permanently deleted or does not exist.
        </p>
        <Link to="/admin/events" className="btn btn-primary">
          <FiArrowLeft size={14} /> Back to Event Management
        </Link>
      </div>
    );
  }

  return (
    <div className="page-container fade-in">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '28px', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <Link to="/admin/events" style={{ color: 'var(--text-muted)', fontSize: '13px', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '8px' }}>
            <FiArrowLeft size={14} /> Back to Events
          </Link>
          <h1 className="page-title">{event?.title || 'Event'} Analytics</h1>
          <p className="page-subtitle">Real registrations, revenue, completion rate, and performance</p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          {event?.competitionId && (
            <Link to={`/leaderboard/${event.competitionId}`} className="btn btn-secondary">
              <FiAward size={14} /> Leaderboard
            </Link>
          )}
          <button onClick={exportCSV} className="btn btn-primary" disabled={filteredEnrollments.length === 0}>
            <FiDownload /> Export Excel
          </button>
        </div>
      </div>

      {/* Real Stats Grid */}
      <div className="grid-4" style={{ marginBottom: '24px' }}>
        {[
          { icon: <FiUsers size={20} />, value: enrollments.length, label: 'Total Registrations', color: '#2563eb' },
          { icon: <FiDollarSign size={20} />, value: `₹${revenue.toLocaleString('en-IN')}`, label: 'Recorded Revenue', color: '#059669' },
          { icon: <FiZap size={20} />, value: avgWpm, label: 'Avg WPM (Verified)', color: '#7c3aed' },
          { icon: <FiTarget size={20} />, value: avgAccuracy, label: 'Avg Accuracy', color: '#d97706' },
          { icon: <FiBarChart2 size={20} />, value: completionRate, label: 'Completion Rate', color: '#0891b2' },
          { icon: <FiAward size={20} />, value: `₹${Number(event?.prize || 0).toLocaleString('en-IN')}`, label: 'Prize Pool', color: '#b45309' },
        ].map((s, i) => (
          <div key={i} className="glass-card" style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div style={{ width: '44px', height: '44px', borderRadius: 'var(--radius-md)', background: `${s.color}15`, color: s.color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {s.icon}
            </div>
            <div>
              <div className="stat-value" style={{ fontSize: '21px' }}>{s.value}</div>
              <div className="stat-label">{s.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Registration Trend Chart */}
      {enrollments.length > 0 ? (
        <div className="glass-card" style={{ marginBottom: '24px', padding: '20px' }}>
          <Bar data={chartData} options={chartOptions} />
        </div>
      ) : (
        <div className="glass-card" style={{ marginBottom: '24px', padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>
          No registrations recorded yet — trend chart will appear once participants register.
        </div>
      )}

      {/* Enrolled Participants Table */}
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--bg-glass-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 500, fontSize: '16px', margin: 0 }}>
            <FiUsers style={{ marginRight: '8px' }} /> Registered Participants ({filteredEnrollments.length})
          </h2>
          <div style={{ position: 'relative' }}>
            <FiSearch size={13} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="text"
              placeholder="Search participants..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              style={{ height: '34px', padding: '0 10px 0 30px', borderRadius: '8px', border: '1px solid var(--bg-glass-border)', fontSize: '12.5px' }}
            />
          </div>
        </div>
        {filteredEnrollments.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-muted)' }}>
            {enrollments.length === 0 ? 'No enrollments yet.' : 'No participants match your search.'}
          </div>
        ) : (
          <div className="table-container">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Name</th>
                  <th>Student ID</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>Status</th>
                  <th>Enrolled At</th>
                  <th>Certificate</th>
                </tr>
              </thead>
              <tbody>
                {filteredEnrollments.map((e, i) => (
                  <tr key={e.id}>
                    <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 500, color: 'var(--text-muted)' }}>{i + 1}</td>
                    <td style={{ fontWeight: 600 }}>{e.name}</td>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: '12px' }}>{e.studentId || '—'}</td>
                    <td style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>{e.email || '—'}</td>
                    <td style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>{e.phone || '—'}</td>
                    <td>{e.status || '—'}</td>
                    <td style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                      {e.enrolledAt ? new Date(e.enrolledAt).toLocaleString('en-IN') : '—'}
                    </td>
                    <td>
                      <button onClick={() => handleDownloadCertificate(e)} className="btn btn-sm btn-secondary" title="Download Certificate">
                        <FiFileText size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
