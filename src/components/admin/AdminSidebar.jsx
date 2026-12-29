import { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { APP_BUILD_TIME, APP_ENV, APP_VERSION_LABEL, APP_VERSION_SHORT } from '../../lib/appVersion';
import {
  FiActivity,
  FiAward,
  FiBarChart2,
  FiCalendar,
  FiChevronLeft,
  FiChevronRight,
  FiClipboard,
  FiCode,
  FiGrid,
  FiHome,
  FiLayers,
  FiLink,
  FiLogOut,
  FiPlay,
  FiRadio,
  FiSettings,
  FiShield,
  FiUser,
  FiUsers,
  FiX,
} from 'react-icons/fi';

const NAV_GROUPS = [
  {
    id: 'home',
    label: 'Home Page',
    icon: FiHome,
    to: '/',
    end: true,
  },
  {
    id: 'command',
    label: 'Admin Command',
    icon: FiGrid,
    to: '/admin',
    end: true,
  },
  {
    id: 'students',
    label: 'Students',
    icon: FiUsers,
    to: '/admin/students',
    children: [
      { label: 'All Students', to: '/admin/students' },
      { label: 'Add Student', to: '/admin/students?action=add' },
      { label: 'Import Students', to: '/admin/students?action=import' },
    ],
  },
  {
    id: 'batches',
    label: 'Batches',
    icon: FiLayers,
    to: '/admin/batches',
    children: [
      { label: 'Manage Batches', to: '/admin/batches' },
      { label: 'Batch History', to: '/admin/batch-history' },
    ],
  },
  {
    id: 'competitions',
    label: 'Competitions',
    icon: FiAward,
    to: '/admin/competitions',
    children: [
      { label: 'All Competitions', to: '/admin/competitions' },
      { label: 'Host New Match', to: '/admin/create' },
      { label: 'Winners & Certificates', to: '/admin/winners' },
      { label: 'Prize Calculator', to: '/admin/prize-calculator' },
    ],
  },
  {
    id: 'smart-groups',
    label: 'Smart Groups',
    icon: FiUsers,
    to: '/admin/smart-groups',
  },
  {
    id: 'tournaments',
    label: 'Tournaments',
    icon: FiAward,
    to: '/admin/tournaments',
  },
  {
    id: 'live',
    label: 'Live Matches',
    icon: FiRadio,
    to: '/live/dashboard',
    showLiveDot: true,
  },
  {
    id: 'events',
    label: 'Events',
    icon: FiCalendar,
    to: '/admin/events',
    children: [
      { label: 'Event Manager', to: '/admin/events' },
      { label: 'Public Events Page', to: '/events' },
    ],
  },
  {
    id: 'playground',
    label: 'Playground',
    icon: FiPlay,
    to: '/admin/playground',
  },
  {
    id: 'enrollments',
    label: 'Enrollments',
    icon: FiClipboard,
    to: '/admin/enrollments',
  },
  {
    id: 'reports',
    label: 'Reports',
    icon: FiBarChart2,
    to: '/admin/analytics',
    children: [
      { label: 'Advanced Analytics', to: '/admin/analytics' },
      { label: 'Competition Reports', to: '/admin/competition-reports' },
      { label: 'Finance & Payouts', to: '/admin/finance' },
    ],
  },
];

const MANAGE_ITEMS = [
  { id: 'sessions', label: 'Login Sessions', icon: FiUsers, to: '/admin/session-history' },
  { id: 'branding', label: 'Branding & Theme', icon: FiSettings, to: '/admin/profile?tab=branding' },
  { id: 'developer', label: 'Developer Page', icon: FiCode, to: '/admin/profile?tab=developer' },
  { id: 'payments', label: 'Payment Gateways', icon: FiLink, to: '/admin/profile?tab=payment' },
  { id: 'logs', label: 'Audit Logs', icon: FiShield, to: '/admin/audit-logs' },
  { id: 'health', label: 'System Health', icon: FiActivity, to: '/admin/system-health' },
];

export default function AdminSidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  hasLiveMatch = false,
}) {
  const { logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [openGroups, setOpenGroups] = useState({ reports: false });

  const isGroupActive = (item) => {
    if (item.end) return location.pathname === item.to;
    if (item.to && location.pathname === item.to.split('?')[0].split('#')[0]) return true;
    if (item.children) {
      return item.children.some(c => location.pathname === c.to.split('?')[0]);
    }
    return false;
  };

  const toggleGroup = (id) => {
    setOpenGroups(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const handleLogout = async () => {
    await logout();
    onCloseMobile?.();
    navigate('/');
  };

  const handleLinkClick = () => {
    onCloseMobile?.();
  };

  const renderGroup = (item) => {
    const Icon = item.icon;
    const hasChildren = Array.isArray(item.children) && item.children.length > 0;
    const active = isGroupActive(item);
    const expanded = openGroups[item.id] ?? (active && hasChildren);

    if (!hasChildren) {
      const isHash = item.to.includes('#');
      if (isHash) {
        return (
          <Link
            key={item.id}
            to={item.to}
            onClick={handleLinkClick}
            className="adm-nav-item"
            title={collapsed ? item.label : undefined}
          >
            <span className="adm-nav-item-icon"><Icon size={17} /></span>
            <span className="adm-nav-label">{item.label}</span>
            {item.showLiveDot && hasLiveMatch && <span className="adm-live-dot" title="Match currently live" />}
          </Link>
        );
      }
      return (
        <NavLink
          key={item.id}
          to={item.to}
          end={item.end}
          onClick={handleLinkClick}
          className={({ isActive }) => `adm-nav-item ${isActive ? 'active' : ''}`}
          title={collapsed ? item.label : undefined}
        >
          <span className="adm-nav-item-icon"><Icon size={17} /></span>
          <span className="adm-nav-label">{item.label}</span>
          {item.showLiveDot && hasLiveMatch && <span className="adm-live-dot" title="Match currently live" />}
        </NavLink>
      );
    }

    return (
      <div key={item.id} className="adm-nav-group">
        <button
          type="button"
          className={`adm-nav-item ${active ? 'active' : ''}`}
          onClick={() => {
            if (collapsed) {
              navigate(item.to);
              handleLinkClick();
            } else {
              toggleGroup(item.id);
            }
          }}
          title={collapsed ? item.label : undefined}
          aria-expanded={expanded}
        >
          <span className="adm-nav-item-icon"><Icon size={17} /></span>
          <span className="adm-nav-label">{item.label}</span>
          <span className={`adm-nav-chevron ${expanded ? 'open' : ''}`}>
            <FiChevronRight size={14} />
          </span>
        </button>

        {expanded && !collapsed && (
          <div className="adm-submenu">
            {item.children.map(child => {
              const childActive = `${location.pathname}${location.search}` === child.to
                || (!child.to.includes('?') && location.pathname === child.to && !location.search);
              return (
                <Link
                  key={child.to}
                  to={child.to}
                  onClick={handleLinkClick}
                  className={`adm-submenu-link ${childActive ? 'active' : ''}`}
                >
                  {child.label}
                </Link>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className={`adm-sidebar ${mobileOpen ? 'mobile-open' : ''}`} aria-label="Admin navigation">
      <div className="adm-sidebar-brand">
        <Link to="/admin" className="adm-brand-link" onClick={handleLinkClick}>
          <img
            src="/icons/icon-192.png"
            alt="Z Typers"
            className="adm-brand-icon"
            style={{ objectFit: 'cover', padding: 0, background: 'transparent' }}
          />
          <span className="adm-brand-text">
            <span className="adm-brand-title">Z Typers</span>
            <span className="adm-brand-sub">Typing &middot; Practice &middot; Compete</span>
          </span>
        </Link>

        {mobileOpen ? (
          <button
            type="button"
            className="adm-collapse-btn"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
          >
            <FiX size={15} />
          </button>
        ) : (
          <button
            type="button"
            className="adm-collapse-btn"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <FiChevronRight size={14} /> : <FiChevronLeft size={14} />}
          </button>
        )}
      </div>

      <nav className="adm-sidebar-scroll">
        {NAV_GROUPS.map(renderGroup)}

        <div className="adm-sidebar-section">Manage</div>
        {MANAGE_ITEMS.map(item => {
          const Icon = item.icon;
          const base = item.to.split('?')[0].split('#')[0];
          const active = item.to.includes('?')
            ? `${location.pathname}${location.search}` === item.to
            : !item.to.includes('#') && location.pathname === base;
          return (
            <Link
              key={item.id}
              to={item.to}
              onClick={handleLinkClick}
              className={`adm-nav-item ${active ? 'active' : ''}`}
              title={collapsed ? item.label : undefined}
            >
              <span className="adm-nav-item-icon"><Icon size={16} /></span>
              <span className="adm-nav-label">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="adm-sidebar-footer">
        <Link
          to="/admin/profile"
          onClick={handleLinkClick}
          className={`adm-nav-item ${location.pathname === '/admin/profile' && !location.search ? 'active' : ''}`}
          title={collapsed ? 'Admin Profile' : undefined}
        >
          <span className="adm-nav-item-icon"><FiUser size={16} /></span>
          <span className="adm-nav-label">Admin Profile</span>
        </Link>
        <Link
          to="/admin/profile?tab=security"
          onClick={handleLinkClick}
          className={`adm-nav-item ${location.pathname === '/admin/profile' && location.search === '?tab=security' ? 'active' : ''}`}
          title={collapsed ? 'Security Settings' : undefined}
        >
          <span className="adm-nav-item-icon"><FiShield size={16} /></span>
          <span className="adm-nav-label">Security Settings</span>
        </Link>
        <button
          type="button"
          onClick={handleLogout}
          className="adm-nav-item"
          title={collapsed ? 'Logout' : undefined}
        >
          <span className="adm-nav-item-icon"><FiLogOut size={16} /></span>
          <span className="adm-nav-label">Logout</span>
        </button>
        <div
          className="adm-version-badge"
          title={`${APP_ENV} · ${APP_VERSION_LABEL} · Built ${APP_BUILD_TIME}`}
          aria-label={`App version ${APP_VERSION_LABEL}`}
        >
          <span className="adm-version-full">
            <span className={`adm-version-env ${APP_ENV === 'LOCAL' ? 'is-local' : 'is-live'}`}>
              {APP_ENV}
            </span>
            <span className="adm-version-text">{APP_VERSION_LABEL}</span>
            <span className="adm-version-time">{APP_BUILD_TIME}</span>
          </span>
          <span className="adm-version-compact">{APP_VERSION_SHORT}</span>
        </div>
      </div>
    </aside>
  );
}
