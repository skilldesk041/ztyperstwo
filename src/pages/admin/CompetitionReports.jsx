import { useState, useEffect, useMemo } from 'react';

import { collection, getDocs } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { FiArrowLeft, FiPrinter, FiDownload, FiAward, FiUsers, FiZap, FiTarget, FiSearch, FiCheckCircle } from 'react-icons/fi';

export default function CompetitionReports() {

    const { userData, institute } = useAuth();
    const [sources, setSources] = useState([]); // [{ id, title, type, status, date, participants? }]
    const [selectedSourceId, setSelectedSourceId] = useState('');
    const [participants, setParticipants] = useState([]);
    const [loading, setLoading] = useState(true);
    const [reportLoading, setReportLoading] = useState(false);
    const [search, setSearch] = useState('');

    const instituteId = userData?.instituteId || '';

    // Load all real report sources: Live Playground + Competitions + Published Winners
    useEffect(() => {
        let active = true;
        const loadSources = async () => {
            setLoading(true);
            const list = [];
            try {
                // 1. Live Playground Match
                const pgSnap = await getDocs(collection(db, 'playground_participants'));
                const pgList = pgSnap.docs.map(d => ({ id: d.id, ...d.data() }));
                if (pgList.length > 0) {
                    list.push({
                        id: '__playground_live__',
                        title: 'Live Playground Match',
                        type: 'live',
                        status: 'Live',
                        date: new Date().toISOString(),
                        participants: pgList,
                    });
                }

                // 2. Competitions collection
                const compSnap = await getDocs(collection(db, 'competitions'));
                compSnap.docs.forEach(d => {
                    const data = d.data();
                    if (instituteId && data.instituteId && data.instituteId !== instituteId && data.instituteId !== 'default') return;
                    list.push({
                        id: `comp:${d.id}`,
                        compId: d.id,
                        title: data.title || data.batchName || 'Typing Competition',
                        type: 'competition',
                        status: data.status || 'ended',
                        date: data.date || data.createdAt || '',
                        snapshot: data.allContendersSnapshot || null,
                    });
                });

                // 3. Published Winners grouped by competition
                const winSnap = await getDocs(collection(db, 'winners'));
                const winGroups = new Map();
                winSnap.docs.forEach(d => {
                    const w = { id: d.id, ...d.data() };
                    const key = w.competitionTitle || w.batchName || 'Championship';
                    if (!winGroups.has(key)) {
                        winGroups.set(key, {
                            id: `win:${key}`,
                            title: key,
                            type: 'winners',
                            status: 'Published',
                            date: w.resultDate || w.date || w.createdAt || '',
                            participants: [],
                        });
                    }
                    winGroups.get(key).participants.push({
                        id: w.id,
                        name: w.name || w.studentNameSnapshot || w.studentName || 'Student',
                        studentId: w.studentId || w.id,
                        wpm: w.wpm || 0,
                        accuracy: w.accuracy || 0,
                        score: w.score || 0,
                        prize: w.prize || 0,
                        rank: w.rank || 0,
                    });
                });
                winGroups.forEach(g => list.push(g));

                if (!active) return;
                setSources(list);
                if (list.length > 0) setSelectedSourceId(list[0].id);
            } catch (err) {
                console.error('Error loading report sources:', err);
            } finally {
                if (active) setLoading(false);
            }
        };

        loadSources();
        return () => { active = false; };
    }, [instituteId]);

    const currentSource = useMemo(
        () => sources.find(s => s.id === selectedSourceId) || null,
        [sources, selectedSourceId]
    );

    // Load participants for selected source
    useEffect(() => {
        if (!currentSource) {
            setParticipants([]);
            return;
        }
        let active = true;
        const load = async () => {
            setReportLoading(true);
            try {
                let raw = [];
                if (Array.isArray(currentSource.participants)) {
                    raw = currentSource.participants;
                } else if (currentSource.compId) {
                    const snap = await getDocs(collection(db, 'competitions', currentSource.compId, 'participants'));
                    raw = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                    if (raw.length === 0 && Array.isArray(currentSource.snapshot)) {
                        raw = currentSource.snapshot;
                    }
                }
                const sorted = [...raw]
                    .sort((a, b) => {
                        const s = (Number(b.score) || 0) - (Number(a.score) || 0);
                        if (s !== 0) return s;
                        return (Number(b.wpm) || 0) - (Number(a.wpm) || 0);
                    })
                    .map((p, idx) => ({ ...p, rank: idx + 1 }));
                if (active) setParticipants(sorted);
            } catch (err) {
                console.error('Error loading report participants:', err);
                if (active) setParticipants([]);
            } finally {
                if (active) setReportLoading(false);
            }
        };
        load();
        return () => { active = false; };
    }, [currentSource]);

    const filteredParticipants = useMemo(() => {
        if (!search.trim()) return participants;
        const q = search.toLowerCase();
        return participants.filter(p =>
            (p.name || p.studentName || '').toLowerCase().includes(q) ||
            (p.studentId || p.id || '').toLowerCase().includes(q)
        );
    }, [participants, search]);

    const totalParticipants = participants.length;
    const avgWpm = totalParticipants > 0
        ? Math.round(participants.reduce((acc, c) => acc + (Number(c.wpm) || 0), 0) / totalParticipants)
        : 0;
    const avgAccuracy = totalParticipants > 0
        ? Math.round((participants.reduce((acc, c) => acc + (Number(c.accuracy) || 0), 0) / totalParticipants) * 10) / 10
        : 0;
    const topPerformer = participants[0] || null;

    const handleExportCSV = () => {
        if (participants.length === 0) return;
        const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const header = ['Rank', 'Name', 'Student ID', 'WPM', 'Accuracy (%)', 'Score', 'Status'];
        const rows = participants.map((p, i) => [
            p.rank || i + 1,
            esc(p.name || p.studentName || 'Student'),
            esc(p.studentId || p.id),
            p.wpm || 0,
            p.accuracy || 0,
            p.score || 0,
            p.disqualified ? 'Disqualified' : 'Verified',
        ]);
        const csv = [header.join(','), ...rows.map(r => r.join(','))].join('\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Report_${(currentSource?.title || 'Competition').replace(/\s+/g, '_')}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const cardStyle = {
        background: 'var(--bg-secondary)',
        border: '1px solid var(--bg-glass-border)',
        borderRadius: '14px',
        boxShadow: 'var(--shadow-sm)',
    };

    return (
        <div className="page-container fade-in" style={{ maxWidth: '1140px', padding: '28px 20px 64px' }}>
            {/* Action Bar */}
            <div className="no-print" style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', marginBottom: '18px', flexWrap: 'wrap', gap: '12px' }}>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button type="button" onClick={handleExportCSV} disabled={participants.length === 0} className="btn btn-secondary btn-sm" style={{ height: '38px' }}>
                        <FiDownload size={14} /> Export CSV
                    </button>
                    <button type="button" onClick={() => window.print()} disabled={participants.length === 0} className="btn btn-primary btn-sm" style={{ height: '38px' }}>
                        <FiPrinter size={14} /> Print / Save PDF
                    </button>
                </div>
            </div>

            {/* Selector Bar */}
            <div className="no-print" style={{
                ...cardStyle,
                padding: '16px 20px',
                marginBottom: '20px',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px',
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: '1 1 320px', flexWrap: 'wrap' }}>
                    <label style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                        Select Report:
                    </label>
                    <select
                        value={selectedSourceId}
                        onChange={e => setSelectedSourceId(e.target.value)}
                        disabled={loading || sources.length === 0}
                        style={{ height: '40px', minWidth: '260px', flex: '1 1 260px', maxWidth: '420px' }}
                    >
                        {loading ? (
                            <option value="">Loading reports...</option>
                        ) : sources.length === 0 ? (
                            <option value="">No competition data found yet</option>
                        ) : (
                            sources.map(s => (
                                <option key={s.id} value={s.id}>
                                    {s.title} ({s.status})
                                </option>
                            ))
                        )}
                    </select>
                </div>

                <div style={{ position: 'relative', flex: '0 1 240px', minWidth: '180px' }}>
                    <FiSearch size={14} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                    <input
                        type="text"
                        placeholder="Search participant..."
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                        className="input"
                        style={{ height: '40px', padding: '0 12px 0 34px', fontSize: '13px' }}
                    />
                </div>
            </div>

            {/* Official Report Canvas */}
            <div className="printable-card" style={{ ...cardStyle, padding: '28px 26px' }}>
                {/* Header */}
                <div style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px',
                    paddingBottom: '18px', marginBottom: '22px',
                    borderBottom: '1px solid var(--bg-glass-border)',
                }}>
                    <div>
                        <div style={{ fontSize: '11.5px', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--accent-primary)', marginBottom: '4px' }}>
                            Official Performance Report
                        </div>
                        <h1 style={{ fontSize: '24px', fontWeight: 600, margin: 0, color: 'var(--text-primary)' }}>
                            {institute?.name || 'Z Typers Academy'}
                        </h1>
                        <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--text-secondary)' }}>
                            {currentSource?.title || 'Select a competition to view standings'}
                        </p>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '11px', fontWeight: 500, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Generated On</div>
                        <div style={{ fontSize: '13.5px', fontWeight: 600, color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', marginTop: '2px' }}>
                            {new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                        </div>
                    </div>
                </div>

                {/* KPI Strip */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px', marginBottom: '22px' }}>
                    {[
                        { icon: <FiAward size={16} />, label: 'Event', value: currentSource?.title || '—' },
                        { icon: <FiUsers size={16} />, label: 'Participants', value: `${totalParticipants} Typers` },
                        { icon: <FiZap size={16} />, label: 'Average Speed', value: `${avgWpm} WPM`, color: 'var(--accent-primary)' },
                        { icon: <FiTarget size={16} />, label: 'Average Accuracy', value: totalParticipants > 0 ? `${avgAccuracy}%` : '—', color: 'var(--accent-success)' },
                    ].map((item, i) => (
                        <div key={i} style={{
                            padding: '14px 16px', borderRadius: '10px',
                            background: 'var(--bg-input)', border: '1px solid var(--bg-glass-border)',
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', color: 'var(--text-muted)', fontWeight: 500, marginBottom: '4px' }}>
                                {item.icon} {item.label}
                            </div>
                            <div style={{ fontSize: '16px', fontWeight: 600, color: item.color || 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {item.value}
                            </div>
                        </div>
                    ))}
                </div>

                {/* Top Performer Highlight */}
                {topPerformer && (
                    <div style={{
                        padding: '16px 18px', borderRadius: '12px', marginBottom: '22px',
                        background: 'var(--bg-input)', border: '1px solid var(--bg-glass-border)',
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px',
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <div style={{
                                width: '40px', height: '40px', borderRadius: '10px',
                                background: 'var(--accent-primary)', color: '#fff',
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                            }}>
                                <FiAward size={19} />
                            </div>
                            <div>
                                <div style={{ fontSize: '11px', fontWeight: 500, color: 'var(--rank-gold)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>1st Place Champion</div>
                                <div style={{ fontSize: '16px', fontWeight: 600, color: 'var(--text-primary)' }}>{topPerformer.name || topPerformer.studentName}</div>
                            </div>
                        </div>
                        <div style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
                            <div style={{ fontSize: '16px', fontWeight: 600, color: 'var(--accent-primary)' }}>{topPerformer.wpm || 0} WPM</div>
                            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Score: {topPerformer.score || 0} · {topPerformer.accuracy || 0}% Acc</div>
                        </div>
                    </div>
                )}

                {/* Standings Table */}
                <h2 style={{ fontSize: '15px', fontWeight: 600, margin: '0 0 12px', color: 'var(--text-primary)' }}>
                    Certified Participant Standings
                </h2>

                {loading || reportLoading ? (
                    <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--text-muted)' }}>Generating report...</div>
                ) : filteredParticipants.length === 0 ? (
                    <div style={{
                        padding: '44px 20px', textAlign: 'center', borderRadius: '10px',
                        background: 'var(--bg-input)', border: '1px solid var(--bg-glass-border)',
                        color: 'var(--text-secondary)', fontSize: '13.5px',
                    }}>
                        No participant records found for this report yet.
                    </div>
                ) : (
                    <div style={{ overflowX: 'auto' }}>
                        <table className="data-table" style={{ width: '100%' }}>
                            <thead>
                                <tr>
                                    <th style={{ width: '70px' }}>Rank</th>
                                    <th>Participant</th>
                                    <th>Student ID</th>
                                    <th style={{ textAlign: 'right' }}>WPM</th>
                                    <th style={{ textAlign: 'right' }}>Accuracy</th>
                                    <th style={{ textAlign: 'right' }}>Score</th>
                                    <th style={{ textAlign: 'center' }}>Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredParticipants.map((p, i) => (
                                    <tr key={p.id || i}>
                                        <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>#{p.rank || i + 1}</td>
                                        <td style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{p.name || p.studentName || 'Student'}</td>
                                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: '12.5px', color: 'var(--text-muted)' }}>{p.studentId || p.id}</td>
                                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600, color: 'var(--accent-primary)' }}>{p.wpm || 0}</td>
                                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>{p.accuracy || 0}%</td>
                                        <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{p.score || 0}</td>
                                        <td style={{ textAlign: 'center' }}>
                                            {p.disqualified ? (
                                                <span style={{ color: 'var(--accent-danger)', fontSize: '12px', fontWeight: 500 }}>Disqualified</span>
                                            ) : (
                                                <span style={{ color: 'var(--accent-success)', fontSize: '12px', fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    <FiCheckCircle size={12} /> Verified
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            <style>{`
                @media print {
                    .no-print, .navbar { display: none !important; }
                    body { background: #fff !important; color: #000 !important; }
                    .printable-card { border: none !important; box-shadow: none !important; background: #fff !important; color: #000 !important; padding: 0 !important; }
                }
            `}</style>
        </div>
    );
}
