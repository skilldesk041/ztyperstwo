import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useStudentAuth } from '../context/StudentAuthContext';
import { FiHome, FiClock, FiAward, FiTrendingUp, FiUser, FiPlay, FiLogOut, FiArrowLeft } from 'react-icons/fi';

export default function StudentPortalLayout({ children }) {
    const { student, studentLogout } = useStudentAuth();
    const location = useLocation();
    const navigate = useNavigate();

    const navItems = [
        { path: '/student/dashboard', label: 'Dashboard', icon: <FiHome /> },
        { path: '/student/practice-history', label: 'Practice History', icon: <FiClock /> },
        { path: '/student/competition-history', label: 'Competitions', icon: <FiAward /> },
        { path: '/student/tournaments', label: 'Tournaments', icon: <FiAward /> },
        { path: '/student/analytics', label: 'Analytics', icon: <FiTrendingUp /> },
        { path: '/student/achievements', label: 'Badges', icon: <FiAward /> },
        { path: '/student/profile', label: 'Profile', icon: <FiUser /> },
    ];

    const handleLogout = () => {
        studentLogout();
        navigate('/playground');
    };

    return (
        <div className="page-container" style={{ maxWidth: '1200px', padding: '24px 20px 56px' }}>
            {/* Top Student Header Card */}
            <div style={{
                marginBottom: '18px', padding: '18px 22px',
                background: 'var(--bg-secondary)', border: '1px solid var(--bg-glass-border)',
                borderRadius: '14px', boxShadow: 'var(--shadow-sm)',
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{
                        width: '42px', height: '42px', borderRadius: '10px',
                        background: 'var(--accent-primary)', display: 'flex',
                        alignItems: 'center', justifyContent: 'center',
                        fontSize: '17px', fontWeight: 600, color: '#fff'
                    }}>
                        {(student?.name || 'S')[0].toUpperCase()}
                    </div>
                    <div>
                        <div style={{ fontWeight: 600, fontSize: '16px', fontFamily: 'var(--font-display)', color: 'var(--text-primary)' }}>
                            {student?.name || 'Student'}
                        </div>
                        <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                            ID: <span style={{ fontFamily: 'var(--font-mono)' }}>{student?.studentId || student?.id}</span>
                            {student?.batch && ` • Batch: ${student.batch}`}
                        </div>
                    </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <Link to="/playground" className="btn btn-sm btn-primary" style={{ height: '36px', padding: '0 14px' }}>
                        <FiPlay size={13} /> Live Playground
                    </Link>
                    <button onClick={handleLogout} className="btn btn-sm btn-secondary" title="Logout" style={{ height: '36px', padding: '0 14px' }}>
                        <FiLogOut size={13} /> Logout
                    </button>
                </div>
            </div>

            {/* Navigation Tabs Bar */}
            <div style={{
                display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '6px',
                marginBottom: '22px', scrollbarWidth: 'none'
            }}>
                {navItems.map(item => {
                    const isActive = location.pathname === item.path;
                    return (
                        <Link
                            key={item.path}
                            to={item.path}
                            className={`btn btn-sm ${isActive ? 'btn-primary' : 'btn-secondary'}`}
                            style={{
                                whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '6px',
                                padding: '8px 15px', fontSize: '13px', borderRadius: '10px'
                            }}>
                            {item.icon}
                            {item.label}
                        </Link>
                    );
                })}
            </div>

            {/* Main Content Area */}
            <div>
                {children}
            </div>
        </div>
    );
}
