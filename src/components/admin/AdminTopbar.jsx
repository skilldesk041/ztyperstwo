import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import StudentQuickViewModal from './StudentQuickViewModal';
import {
  FiAward,
  FiBarChart2,
  FiBell,
  FiCalendar,
  FiChevronDown,
  FiClipboard,
  FiHome,
  FiLayers,
  FiLogOut,
  FiMenu,
  FiMoon,
  FiRadio,
  FiSearch,
  FiShield,
  FiSun,
  FiUser,
  FiUsers,
} from 'react-icons/fi';

const TOP_NAV_LINKS = [
  { to: '/', label: 'Home', icon: FiHome, end: true },
  { to: '/live', label: 'Live', icon: FiRadio, isLive: true },
  { to: '/compare', label: 'Compare', icon: FiBarChart2 },
];

export default function AdminTopbar({
  onOpenMobile,
  students = [],
  batches = [],
  competitions = [],
  events = [],
  notifications = [],
  hasLiveMatch = false,
}) {
  const { user, userData, institute, logout } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [queryText, setQueryText] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);

  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState(null);

  const searchRef = useRef(null);
  const notifRef = useRef(null);
  const profileRef = useRef(null);

  // Debounce global search
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(queryText.trim().toLowerCase()), 180);
    return () => clearTimeout(timer);
  }, [queryText]);

  // Close popovers on outside click
  useEffect(() => {
    const onDocClick = (e) => {
      if (searchRef.current && !searchRef.current.contains(e.target)) setSearchOpen(false);
      if (notifRef.current && !notifRef.current.contains(e.target)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target)) setProfileOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const searchResults = useMemo(() => {
    const q = debouncedQuery;
    if (!q || q.length < 1) return [];
    const results = [];

    students.forEach(s => {
      const hay = `${s.name || ''} ${s.studentId || ''} ${s.email || ''} ${s.batch || ''}`.toLowerCase();
      if (hay.includes(q)) {
        results.push({
          id: `stu_${s.id}`,
          type: 'Student',
          title: s.name || s.studentId || 'Student',
          sub: [s.studentId, s.batch].filter(Boolean).join(' · ') || 'Student record',
          to: `/admin/students?view=${encodeURIComponent(s.id)}`,
          studentObj: s,
          icon: FiUsers,
        });
      }
    });

    batches.forEach(b => {
      const hay = `${b.name || ''} ${b.course || ''} ${b.teacher || ''}`.toLowerCase();
      if (hay.includes(q)) {
        results.push({
          id: `bat_${b.id}`,
          type: 'Batch',
          title: b.name || 'Batch',
          sub: b.course || b.timing || 'Batch',
          to: '/admin/batches',
          icon: FiLayers,
        });
      }
    });

    competitions.forEach(c => {
      const hay = `${c.title || ''} ${c.status || ''}`.toLowerCase();
      if (hay.includes(q)) {
        results.push({
          id: `cmp_${c.id}`,
          type: 'Competition',
          title: c.title || 'Competition',
          sub: `Status: ${c.status || 'upcoming'}`,
          to: `/admin/manage/${c.id}`,
          icon: FiAward,
        });
      }
    });

    events.forEach(ev => {
      const hay = `${ev.title || ''} ${ev.status || ''}`.toLowerCase();
      if (hay.includes(q)) {
        results.push({
          id: `evt_${ev.id}`,
          type: 'Event',
          title: ev.title || 'Event',
          sub: ev.eventDate || ev.status || 'Event',
          to: '/admin/events',
          icon: FiCalendar,
        });
      }
    });

    return results.slice(0, 8);
  }, [debouncedQuery, students, batches, competitions, events]);

  const handleSearchKeyDown = (e) => {
    if (!searchOpen || searchResults.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx(prev => (prev + 1) % searchResults.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx(prev => (prev - 1 + searchResults.length) % searchResults.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = searchResults[highlightIdx];
      if (target) {
        if (target.studentObj) {
          setSelectedStudent(target.studentObj);
        } else {
          navigate(target.to);
        }
        setSearchOpen(false);
        setQueryText('');
      }
    } else if (e.key === 'Escape') {
      setSearchOpen(false);
    }
  };

  const handleLogout = async () => {
    setProfileOpen(false);
    await logout();
    navigate('/');
  };

  const adminName = userData?.name || user?.displayName || user?.email?.split('@')[0] || 'Admin';
  const instName = institute?.name || 'My Institute';
  const avatarInitial = (adminName || 'A')[0].toUpperCase();

  return (
    <header className="adm-topbar">
      <div className="adm-topbar-left">
        <button
          type="button"
          className="adm-mobile-menu-btn"
          onClick={onOpenMobile}
          aria-label="Open admin menu"
        >
          <FiMenu size={18} />
        </button>

        <Link to="/admin" className="adm-mobile-brand">
          <img src="/icons/icon-192.png" alt="Z Typers" className="adm-mobile-brand-img" />
          <span className="adm-mobile-brand-text">Z Typers</span>
        </Link>

        {TOP_NAV_LINKS.map(link => {
          const Icon = link.icon;
          return (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) => `adm-topnav-link ${isActive ? 'active' : ''}`}
            >
              <Icon size={14} />
              <span className="adm-topnav-text">{link.label}</span>
              {link.isLive && hasLiveMatch && (
                <span className="adm-live-dot" style={{ width: 6, height: 6, boxShadow: 'none' }} />
              )}
            </NavLink>
          );
        })}
      </div>

      <div className="adm-topbar-right">
        {/* Global Search */}
        <div className="adm-search-wrap" ref={searchRef}>
          <div className="adm-search-box">
            <FiSearch size={14} style={{ color: 'var(--adm-text-secondary)', flexShrink: 0 }} />
            <input
              type="search"
              className="adm-search-input"
              placeholder="Search students, events..."
              value={queryText}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setQueryText(e.target.value);
                setSearchOpen(true);
                setHighlightIdx(0);
              }}
              onKeyDown={handleSearchKeyDown}
              aria-label="Global admin search"
            />
          </div>

          {searchOpen && debouncedQuery.length >= 1 && (
            <div className="adm-dropdown" role="listbox" style={{ width: 300 }}>
              <div className="adm-dropdown-header">
                <span>Search results</span>
                <span style={{ color: 'var(--adm-text-secondary)', fontWeight: 500 }}>
                  {searchResults.length}
                </span>
              </div>
              {searchResults.length === 0 ? (
                <div style={{ padding: '14px', fontSize: 12, color: 'var(--adm-text-secondary)', textAlign: 'center' }}>
                  No matching records found.
                </div>
              ) : (
                searchResults.map((res, idx) => {
                  const Icon = res.icon;
                  return (
                    <button
                      key={res.id}
                      type="button"
                      className={`adm-dropdown-item ${idx === highlightIdx ? 'highlighted' : ''}`}
                      onClick={() => {
                        if (res.studentObj) {
                          setSelectedStudent(res.studentObj);
                        } else {
                          navigate(res.to);
                        }
                        setSearchOpen(false);
                        setQueryText('');
                      }}
                    >
                      <Icon size={14} style={{ color: 'var(--adm-primary)', flexShrink: 0 }} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {res.title}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--adm-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {res.type} &middot; {res.sub}
                        </div>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Theme Switcher */}
        <button
          type="button"
          className="adm-icon-btn"
          onClick={toggleTheme}
          title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {isDark ? <FiSun size={16} /> : <FiMoon size={16} />}
        </button>

        {/* Functional Notification Center (only real application events) */}
        {notifications.length > 0 && (
          <div style={{ position: 'relative' }} ref={notifRef}>
            <button
              type="button"
              className="adm-icon-btn"
              onClick={() => setNotifOpen(prev => !prev)}
              aria-label="Notifications"
              title="Notifications"
            >
              <FiBell size={16} />
              <span className="adm-notif-badge">{notifications.length > 9 ? '9+' : notifications.length}</span>
            </button>

            {notifOpen && (
              <div className="adm-dropdown" style={{ width: 310 }}>
                <div className="adm-dropdown-header">
                  <span>Live Alerts & Pending</span>
                  <span style={{ fontSize: 11, color: 'var(--adm-primary)' }}>
                    {notifications.length} active
                  </span>
                </div>
                <div style={{ maxHeight: 280, overflowY: 'auto' }}>
                  {notifications.map(n => (
                    <Link
                      key={n.id}
                      to={n.to}
                      className="adm-dropdown-item"
                      onClick={() => setNotifOpen(false)}
                    >
                      <span style={{
                        width: 28,
                        height: 28,
                        borderRadius: 8,
                        background: n.bg || 'rgba(37,99,235,0.1)',
                        color: n.color || 'var(--adm-primary)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}>
                        {n.kind === 'enrollment' ? <FiClipboard size={13} /> : n.kind === 'live' ? <FiRadio size={13} /> : <FiCalendar size={13} />}
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {n.title}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--adm-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {n.desc}
                        </div>
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Admin Profile Dropdown */}
        <div style={{ position: 'relative' }} ref={profileRef}>
          <button
            type="button"
            className="adm-profile-trigger"
            onClick={() => setProfileOpen(prev => !prev)}
            aria-label="Admin profile menu"
            aria-expanded={profileOpen}
          >
            <span className="adm-avatar-sm">
              {user?.photoURL ? (
                <img src={user.photoURL} alt={adminName} />
              ) : avatarInitial}
            </span>
            <FiChevronDown size={13} style={{ color: 'var(--adm-text-secondary)' }} />
          </button>

          {profileOpen && (
            <div className="adm-dropdown" style={{ width: 245 }}>
              <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--adm-border)' }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{adminName}</div>
                <div style={{ fontSize: 11.5, color: 'var(--adm-text-secondary)', marginTop: 2 }}>{instName}</div>
              </div>
              <Link to="/admin/profile?tab=profile" className="adm-dropdown-item" onClick={() => setProfileOpen(false)}>
                <FiUser size={14} /> Account Settings
              </Link>
              <Link to="/admin/profile?tab=security" className="adm-dropdown-item" onClick={() => setProfileOpen(false)}>
                <FiShield size={14} /> Security Settings
              </Link>
              <button
                type="button"
                className="adm-dropdown-item"
                onClick={() => { toggleTheme(); setProfileOpen(false); }}
              >
                {isDark ? <FiSun size={14} /> : <FiMoon size={14} />}
                {isDark ? 'Light Theme' : 'Dark Theme'}
              </button>
              <div style={{ borderTop: '1px solid var(--adm-border)' }} />
              <button
                type="button"
                className="adm-dropdown-item"
                style={{ color: 'var(--adm-error)' }}
                onClick={handleLogout}
              >
                <FiLogOut size={14} /> Logout
              </button>
            </div>
          )}
        </div>
      </div>

      <StudentQuickViewModal
        student={selectedStudent}
        instituteId={userData?.instituteId}
        onClose={() => setSelectedStudent(null)}
      />
    </header>
  );
}
