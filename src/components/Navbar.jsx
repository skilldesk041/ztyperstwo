import { useState, useEffect, useRef } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useStudentAuth } from '../context/StudentAuthContext';
import { useTheme } from '../context/ThemeContext';
import {
    LuHouse, LuTrophy, LuChartColumn, LuLogOut, LuLogIn, LuSettings, LuKeyboard,
    LuRadio, LuSun, LuMoon, LuX, LuUsers, LuPlay, LuUserPlus,
    LuLayers, LuClipboardList, LuActivity, LuCalendar, LuUser, LuFileText,
    LuShieldCheck, LuChevronDown, LuDownload, LuCodeXml, LuWallet, LuQrCode
} from 'react-icons/lu';
import QrScannerModal from './QrScannerModal';
import { APP_BUILD_TIME, APP_ENV, APP_VERSION_LABEL } from '../lib/appVersion';

export default function Navbar() {
    const { user, isAdmin, logout } = useAuth();
    const { student, deviceToken, studentLogout } = useStudentAuth();
    const { isDark, toggleTheme } = useTheme();
    const navigate = useNavigate();
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [scannerOpen, setScannerOpen] = useState(false);
    const showAdminNav = !student && Boolean(user && isAdmin());

    const handleLogout = async () => {
        setSidebarOpen(false);
        if (student) {
            await studentLogout(true);
            navigate('/playground');
            return;
        }
        await logout();
        navigate('/');
    };

    const closeSidebar = () => setSidebarOpen(false);

    const links = [
        { to: '/', icon: <LuHouse size={16} strokeWidth={1.8} />, label: 'Home', end: true },
        { to: '/practice', icon: <LuKeyboard size={16} strokeWidth={1.8} />, label: 'Practice' },
        { to: '/playground', icon: <LuPlay size={16} strokeWidth={1.8} />, label: 'Playground' },
        { to: '/live', icon: <LuRadio size={16} strokeWidth={1.8} />, label: 'Live' },
        { to: '/leaderboard', icon: <LuTrophy size={16} strokeWidth={1.8} />, label: 'Rankings' },
        { to: '/compare', icon: <LuChartColumn size={16} strokeWidth={1.8} />, label: 'Compare' },
        { to: '/winners', icon: <LuTrophy size={16} strokeWidth={1.8} />, label: 'Winners' },
        { to: '/events', icon: <LuCalendar size={16} strokeWidth={1.8} />, label: 'Events' },
        { to: '/enroll', icon: <LuUserPlus size={16} strokeWidth={1.8} />, label: 'Enroll Now' },
    ];

    const dropdownItemStyle = {
        display: 'flex',
        alignItems: 'center',
        gap: '9px',
        padding: '9px 12px',
        borderRadius: '8px',
        fontSize: '13.5px',
        fontWeight: 500,
        color: 'var(--text-primary)',
        textDecoration: 'none',
        whiteSpace: 'nowrap',
        transition: 'background 0.15s ease',
        border: 'none',
        background: 'transparent',
        width: '100%',
        textAlign: 'left',
        cursor: 'pointer',
    };

    function AccountDropdown({ inSidebar = false }) {
        const [open, setOpen] = useState(false);
        const menuRef = useRef(null);

        useEffect(() => {
            if (!open) return undefined;
            const onDocClick = (e) => {
                if (menuRef.current && !menuRef.current.contains(e.target)) {
                    setOpen(false);
                }
            };
            document.addEventListener('mousedown', onDocClick);
            return () => document.removeEventListener('mousedown', onDocClick);
        }, [open]);

        const closeMenu = () => {
            setOpen(false);
            closeSidebar();
        };

        if (!user && !student) {
            if (inSidebar) {
                return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 4px 6px' }}>
                        <NavLink
                            to="/login"
                            onClick={closeSidebar}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px',
                                height: '42px',
                                borderRadius: '10px',
                                border: '1px solid var(--bg-glass-border)',
                                background: 'var(--bg-secondary)',
                                color: 'var(--text-primary)',
                                textDecoration: 'none',
                                fontSize: '14px',
                                fontWeight: 600,
                            }}
                        >
                            <LuLogIn size={16} strokeWidth={1.9} />
                            <span>Login</span>
                        </NavLink>
                        <NavLink
                            to="/enroll"
                            onClick={closeSidebar}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px',
                                height: '42px',
                                borderRadius: '10px',
                                border: 'none',
                                background: 'linear-gradient(135deg, #2563eb, #0f52e8)',
                                color: '#ffffff',
                                textDecoration: 'none',
                                fontSize: '14px',
                                fontWeight: 600,
                                boxShadow: '0 4px 12px rgba(37, 99, 235, 0.28)',
                            }}
                        >
                            <LuUserPlus size={16} strokeWidth={1.9} />
                            <span>Sign Up</span>
                        </NavLink>
                    </div>
                );
            }
            return (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <NavLink
                        to="/login"
                        onClick={closeSidebar}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '6px 12px',
                            borderRadius: '999px',
                            border: '1px solid var(--bg-glass-border)',
                            background: 'var(--bg-secondary)',
                            color: 'var(--text-primary)',
                            textDecoration: 'none',
                            fontSize: '13px',
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                        }}
                    >
                        <LuLogIn size={14} strokeWidth={1.9} />
                        <span>Login</span>
                    </NavLink>
                    <NavLink
                        to="/enroll"
                        onClick={closeSidebar}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '6px 14px',
                            borderRadius: '999px',
                            border: 'none',
                            background: 'linear-gradient(135deg, #2563eb, #0f52e8)',
                            color: '#ffffff',
                            textDecoration: 'none',
                            fontSize: '13px',
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                            boxShadow: '0 3px 10px rgba(37, 99, 235, 0.26)',
                        }}
                    >
                        <LuUserPlus size={14} strokeWidth={1.9} />
                        <span>Sign Up</span>
                    </NavLink>
                </div>
            );
        }

        return (
            <div ref={menuRef} style={{ position: 'relative', width: inSidebar ? '100%' : 'auto' }}>
                <button
                    type="button"
                    onClick={() => setOpen(o => !o)}
                    aria-expanded={open}
                    aria-haspopup="menu"
                    aria-label="Account menu"
                    title="Profile & Settings"
                    className={inSidebar ? `nav-link ${open ? 'active' : ''}` : undefined}
                    style={inSidebar ? {
                        border: '1px solid var(--bg-glass-border)',
                        background: open ? 'var(--bg-input)' : 'var(--bg-secondary)',
                        cursor: 'pointer',
                        padding: '8px 12px',
                        borderRadius: '10px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '6px',
                        fontSize: '13.5px',
                        fontWeight: 500,
                        color: 'var(--text-primary)',
                        whiteSpace: 'nowrap',
                        width: '100%',
                    } : {
                        width: '36px',
                        height: '36px',
                        borderRadius: '999px',
                        border: '1px solid var(--bg-glass-border)',
                        background: open ? 'var(--bg-input)' : 'var(--bg-secondary)',
                        color: 'var(--text-primary)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        flexShrink: 0,
                        transition: 'background 0.15s ease, border-color 0.15s ease',
                    }}
                >
                    {inSidebar ? (
                        <>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                <LuUser size={15} strokeWidth={1.8} />
                                <span>Account</span>
                            </span>
                            <LuChevronDown size={14} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.18s ease' }} />
                        </>
                    ) : (
                        <LuUser size={17} strokeWidth={1.9} />
                    )}
                </button>

                {open && (
                    <div
                        role="menu"
                        style={{
                            position: inSidebar ? 'static' : 'absolute',
                            top: inSidebar ? undefined : 'calc(100% + 8px)',
                            right: inSidebar ? undefined : 0,
                            marginTop: inSidebar ? '6px' : undefined,
                            minWidth: inSidebar ? undefined : '210px',
                            padding: '6px',
                            borderRadius: '12px',
                            background: 'var(--bg-secondary)',
                            border: '1px solid var(--bg-glass-border)',
                            boxShadow: inSidebar ? 'none' : '0 14px 34px rgba(15, 23, 42, 0.16)',
                            zIndex: 1000,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '2px',
                        }}
                    >
                        {showAdminNav && (
                            <NavLink
                                to="/admin"
                                onClick={closeMenu}
                                style={dropdownItemStyle}
                                onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-input)'; }}
                                onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                            >
                                <LuSettings size={15} strokeWidth={1.8} style={{ color: 'var(--accent-primary)' }} />
                                <span>Admin Dashboard</span>
                            </NavLink>
                        )}
                        {student && (
                            <>
                                <NavLink
                                    to="/student/dashboard"
                                    onClick={closeMenu}
                                    style={dropdownItemStyle}
                                    onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-input)'; }}
                                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                                >
                                    <LuActivity size={15} strokeWidth={1.8} style={{ color: 'var(--accent-primary)' }} />
                                    <span>Student Dashboard</span>
                                </NavLink>
                                <NavLink
                                    to="/student/practice-history"
                                    onClick={closeMenu}
                                    style={dropdownItemStyle}
                                    onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-input)'; }}
                                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                                >
                                    <LuKeyboard size={15} strokeWidth={1.8} style={{ color: 'var(--text-secondary)' }} />
                                    <span>Practice History</span>
                                </NavLink>
                                <NavLink
                                    to="/student/competition-history"
                                    onClick={closeMenu}
                                    style={dropdownItemStyle}
                                    onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-input)'; }}
                                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                                >
                                    <LuTrophy size={15} strokeWidth={1.8} style={{ color: 'var(--text-secondary)' }} />
                                    <span>Competition History</span>
                                </NavLink>
                            </>
                        )}
                        <NavLink
                            to={student ? '/student/profile' : '/profile'}
                            onClick={closeMenu}
                            style={dropdownItemStyle}
                            onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-input)'; }}
                            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                        >
                            <LuUser size={15} strokeWidth={1.8} style={{ color: 'var(--text-secondary)' }} />
                            <span>Profile</span>
                        </NavLink>
                        {!inSidebar && (
                            <>
                                <NavLink
                                    to="/download"
                                    onClick={closeMenu}
                                    style={dropdownItemStyle}
                                    onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-input)'; }}
                                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                                >
                                    <LuDownload size={15} strokeWidth={1.8} style={{ color: 'var(--text-secondary)' }} />
                                    <span>Download App</span>
                                </NavLink>
                                <button
                                    type="button"
                                    onClick={() => toggleTheme()}
                                    style={dropdownItemStyle}
                                    onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-input)'; }}
                                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                                >
                                    {isDark
                                        ? <LuSun size={15} strokeWidth={1.8} style={{ color: '#f59e0b' }} />
                                        : <LuMoon size={15} strokeWidth={1.8} style={{ color: 'var(--text-secondary)' }} />}
                                    <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
                                </button>
                                <div style={{ height: '1px', background: 'var(--bg-glass-border)', margin: '4px 6px' }} />
                                <button
                                    type="button"
                                    onClick={() => { setOpen(false); handleLogout(); }}
                                    style={{ ...dropdownItemStyle, color: 'var(--accent-danger)' }}
                                    onMouseEnter={e => { e.currentTarget.style.background = 'rgba(220,38,38,0.08)'; }}
                                    onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                                >
                                    <LuLogOut size={15} strokeWidth={1.8} />
                                    <span>Logout</span>
                                </button>
                            </>
                        )}
                    </div>
                )}
            </div>
        );
    }

    const studentPortalLinks = [
        { to: '/student/dashboard', icon: <LuActivity size={17} strokeWidth={1.8} />, label: 'Dashboard' },
        { to: '/student/practice-history', icon: <LuKeyboard size={17} strokeWidth={1.8} />, label: 'Practice History' },
        { to: '/student/competition-history', icon: <LuTrophy size={17} strokeWidth={1.8} />, label: 'Competition History' },
        { to: '/student/analytics', icon: <LuChartColumn size={17} strokeWidth={1.8} />, label: 'Analytics' },
        { to: '/student/achievements', icon: <LuClipboardList size={17} strokeWidth={1.8} />, label: 'Achievements' },
        { to: '/student/profile', icon: <LuUser size={17} strokeWidth={1.8} />, label: 'My Profile' },
    ];

    const adminLinks = [
        { to: '/admin', icon: <LuSettings size={17} strokeWidth={1.8} />, label: 'Dashboard' },
        { to: '/admin/students', icon: <LuUsers size={17} strokeWidth={1.8} />, label: 'Students' },
        { to: '/admin/batches', icon: <LuLayers size={17} strokeWidth={1.8} />, label: 'Batches' },
        { to: '/admin/playground', icon: <LuPlay size={17} strokeWidth={1.8} />, label: 'Playground Control' },
        { to: '/live/dashboard', icon: <LuActivity size={17} strokeWidth={1.8} />, label: 'Live Dashboard' },
        { to: '/admin/events', icon: <LuCalendar size={17} strokeWidth={1.8} />, label: 'Event Manager' },
        { to: '/admin/winners', icon: <LuTrophy size={17} strokeWidth={1.8} />, label: 'Winner Manager' },
        { to: '/admin/smart-groups', icon: <LuUsers size={17} strokeWidth={1.8} />, label: 'Smart Groups' },
        { to: '/admin/tournaments', icon: <LuTrophy size={17} strokeWidth={1.8} />, label: 'Tournaments' },
        { to: '/admin/enrollments', icon: <LuClipboardList size={17} strokeWidth={1.8} />, label: 'Enrollments' },
        { to: '/admin/analytics', icon: <LuChartColumn size={17} strokeWidth={1.8} />, label: 'Analytics' },
        { to: '/admin/competition-reports', icon: <LuFileText size={17} strokeWidth={1.8} />, label: 'Reports' },
        { to: '/admin/finance', icon: <LuWallet size={17} strokeWidth={1.8} />, label: 'Finance' },
        { to: '/admin/audit-logs', icon: <LuShieldCheck size={17} strokeWidth={1.8} />, label: 'Audit Logs' },
        { to: '/admin/session-history', icon: <LuActivity size={17} strokeWidth={1.8} />, label: 'Sessions' },
        { to: '/admin/profile', icon: <LuUser size={17} strokeWidth={1.8} />, label: 'Profile' },
    ];


    return (
        <>
            <nav className="navbar">
                <NavLink to="/" className="navbar-brand" onClick={closeSidebar}>
                    <img
                        src="/brand.webp"
                        alt=""
                        style={{
                            width: '30px',
                            height: '30px',
                            borderRadius: '8px',
                            objectFit: 'cover',
                            flexShrink: 0,
                        }}
                    />
                    <span className="navbar-logo">Z Typers</span>
                </NavLink>

                {/* Desktop Links */}
                <div className="navbar-links navbar-desktop">
                    {links.filter(l => l.to !== '/enroll').map(l => (
                        <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                            >
                            {l.icon}
                            <span className="nav-text">{l.label}</span>
                        </NavLink>
                    ))}

                    {showAdminNav && (
                        <NavLink to="/admin" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                            <LuSettings size={15} strokeWidth={1.8} />
                            <span className="nav-text">Admin</span>
                        </NavLink>
                    )}
                    <AccountDropdown />
                </div>

                {/* Mobile Menu Button */}
                <div className="navbar-mobile" style={{ alignItems: 'center', gap: '8px' }}>
                    <button
                        type="button"
                        onClick={() => setScannerOpen(true)}
                        title="Scan PC QR Code"
                        aria-label="Scan PC QR Code"
                        style={{
                            height: '38px',
                            padding: student ? '0 11px' : '0 10px',
                            borderRadius: '10px',
                            border: '1px solid rgba(15, 82, 232, 0.22)',
                            background: student ? 'rgba(15, 82, 232, 0.1)' : 'var(--bg-input)',
                            color: student ? '#0f52e8' : 'var(--text-primary)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '5px',
                            fontSize: '12.5px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        <LuQrCode size={17} strokeWidth={2} />
                        <span>Scan</span>
                    </button>
                    <button type="button" onClick={toggleTheme} className="theme-toggle" aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}>
                        {isDark ? <LuSun size={17} strokeWidth={1.8} /> : <LuMoon size={17} strokeWidth={1.8} />}
                    </button>
                    <button
                        type="button"
                        onClick={() => setSidebarOpen(true)}
                        aria-label="Open navigation menu"
                        title="Menu"
                        style={{
                            width: '38px',
                            height: '38px',
                            padding: 0,
                            borderRadius: '10px',
                            border: '1px solid var(--bg-glass-border)',
                            background: 'var(--bg-secondary)',
                            color: 'var(--text-primary)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            boxShadow: '0 1px 2px rgba(15, 23, 42, 0.05)',
                            flexShrink: 0,
                        }}
                    >
                        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <rect x="4" y="6" width="16" height="2.2" rx="1.1" fill="currentColor" />
                            <rect x="7" y="11" width="13" height="2.2" rx="1.1" fill="currentColor" />
                            <rect x="4" y="16" width="16" height="2.2" rx="1.1" fill="currentColor" />
                        </svg>
                    </button>
                </div>
            </nav>

            {/* Mobile Sidebar Overlay */}
            {sidebarOpen && (
                <div className="sidebar-overlay" onClick={closeSidebar} />
            )}

            {/* Mobile Sidebar */}
            <div inert={!sidebarOpen} className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
                <div className="sidebar-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <img
                            src="/brand.webp"
                            alt=""
                            style={{
                                width: '28px',
                                height: '28px',
                                borderRadius: '8px',
                                objectFit: 'cover',
                                flexShrink: 0,
                            }}
                        />
                        <span className="navbar-logo">Z Typers</span>
                    </div>
                    <button type="button" onClick={closeSidebar} className="btn-icon" aria-label="Close navigation menu" style={{ border: 'none' }}>
                        <LuX size={22} strokeWidth={1.8} />
                    </button>
                </div>

                <div className="sidebar-content">
                    {links.filter(l => l.to !== '/enroll').map(l => (
                        <NavLink key={l.to} to={l.to} end={l.end} onClick={closeSidebar}
                            className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
                            >
                            {l.icon}
                            <span>{l.label}</span>
                        </NavLink>
                    ))}

                    {student && (
                        <>
                            <div className="sidebar-divider" />
                            <div className="sidebar-section-title">Student Portal</div>
                            {studentPortalLinks.map(l => (
                                <NavLink key={l.to} to={l.to} onClick={closeSidebar}
                                    className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
                                    {l.icon}
                                    <span>{l.label}</span>
                                </NavLink>
                            ))}
                        </>
                    )}

                    {showAdminNav && (
                        <>
                            <div className="sidebar-divider" />
                            <div className="sidebar-section-title">Admin Panel</div>
                            {adminLinks.map(l => (
                                <NavLink key={l.to} to={l.to} onClick={closeSidebar}
                                    className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
                                    {l.icon}
                                    <span>{l.label}</span>
                                </NavLink>
                            ))}
                        </>
                    )}

                    <div className="sidebar-divider" />
                    <NavLink to="/download" onClick={closeSidebar}
                        className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
                        <LuDownload size={17} strokeWidth={1.8} />
                        <span>Download App</span>
                    </NavLink>
                    <AccountDropdown inSidebar />
                    <NavLink to="/about-developer" onClick={closeSidebar}
                        className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
                        <LuCodeXml size={17} strokeWidth={1.8} />
                        <span>About Developer</span>
                    </NavLink>
                    {(student || user) && (
                        <>
                            <div className="sidebar-divider" />
                            <button onClick={handleLogout} className="sidebar-link" style={{ border: 'none', background: 'none', width: '100%', cursor: 'pointer', color: 'var(--accent-danger)' }}>
                                <LuLogOut size={17} strokeWidth={1.8} />
                                <span>Logout</span>
                            </button>
                        </>
                    )}
                </div>
                <div
                    title={`${APP_ENV} · ${APP_VERSION_LABEL} · Built ${APP_BUILD_TIME}`}
                    style={{
                        borderTop: '1px solid var(--bg-glass-border)',
                        padding: '10px 14px calc(12px + env(safe-area-inset-bottom, 0px))',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        background: 'var(--bg-secondary)',
                        fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
                        fontSize: '11px',
                        color: 'var(--text-secondary)',
                        flexShrink: 0,
                    }}
                >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 600, color: 'var(--text-primary)' }}>
                        <span
                            style={{
                                padding: '1px 6px',
                                borderRadius: '999px',
                                fontSize: '9.5px',
                                fontWeight: 700,
                                letterSpacing: '0.04em',
                                background: APP_ENV === 'LOCAL' ? 'rgba(245, 158, 11, 0.16)' : 'rgba(16, 185, 129, 0.14)',
                                color: APP_ENV === 'LOCAL' ? '#b45309' : '#059669',
                            }}
                        >
                            {APP_ENV}
                        </span>
                        <span>{APP_VERSION_LABEL}</span>
                    </span>
                    <span style={{ fontSize: '10px', opacity: 0.85, whiteSpace: 'nowrap' }}>{APP_BUILD_TIME}</span>
                </div>
            </div>
            <QrScannerModal
                open={scannerOpen}
                onClose={() => setScannerOpen(false)}
                student={student}
                deviceToken={deviceToken}
            />
        </>
    );
}
