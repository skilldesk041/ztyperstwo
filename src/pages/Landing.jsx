import { useState, useEffect, createElement } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  LuHouse,
  LuKeyboard,
  LuPlay,
  LuRadio,
  LuTrophy,
  LuChartColumn,
  LuCalendar,
  LuUserPlus,
  LuLogIn,
  LuDownload,
  LuAward,
  LuCodeXml,
  LuGlobe,
  LuMail,
  LuExternalLink,
  LuSmartphone,
  LuChevronRight,
} from 'react-icons/lu';
import {
  FaBolt,
  FaTrophy,
  FaSignal,
  FaAward,
  FaUsers,
  FaCrown,
  FaKeyboard,
  FaExchangeAlt,
  FaUserPlus,
  FaUniversity,
  FaCalendarAlt,
  FaAndroid,
  FaApple,
  FaWindows,
  FaLinux,
  FaChrome,
  FaPlay,
  FaBroadcastTower,
  FaArrowRight,
  FaCheckCircle,
} from 'react-icons/fa';
import { useAuth } from '../context/AuthContext';
import { useStudentAuth } from '../context/StudentAuthContext';
import { usePWA } from '../hooks/usePWA';
import { trackHome } from '../lib/homeContent';
import { toEpochMilliseconds, resolveDeadlineMs } from '../lib/serverTimer';
import useHome from '../hooks/useHome';
import QuickTest from './QuickTest';

import '../styles/landing.css';

const icons = {
  bolt: FaBolt,
  cup: FaTrophy,
  chart: FaSignal,
  award: FaAward,
  people: FaUsers,
  crown: FaCrown,
  keys: FaKeyboard,
  compare: FaExchangeAlt,
};
const steps = [
  [
    FaUserPlus,
    'Get Student Access',
    'Ask your institute for student access.',
    '/enroll',
  ],
  [
    FaKeyboard,
    'Practice Daily',
    'Build a steady rhythm with short tests.',
    '/practice',
  ],
  [FaTrophy, 'Join Competitions', 'Find an event at your level.', '/events'],
  [FaSignal, 'Track & Grow', 'Review results and rankings.', '/leaderboard'],
];
const actions = {
  '/practice': 'start_practice',
  '/enroll': 'registration_started',
  '/register': 'registration_started',
  '/download': 'download_opened',
  '/events': 'events_opened',
  '/live': 'competition_clicked',
};
function Go({ to, children, ...props }) {
  return to.startsWith('#') ? (
    <a href={to} {...props}>
      {children}
    </a>
  ) : (
    <Link to={to} {...props}>
      {children}
    </Link>
  );
}
const footerIconByPath = (url = '') => {
  const path = String(url).toLowerCase();
  if (path === '/' || path.includes('home')) return LuHouse;
  if (path.includes('practice')) return LuKeyboard;
  if (path.includes('playground')) return LuPlay;
  if (path.includes('live')) return LuRadio;
  if (path.includes('winner')) return LuAward;
  if (path.includes('leader') || path.includes('rank')) return LuTrophy;
  if (path.includes('compare')) return LuChartColumn;
  if (path.includes('event')) return LuCalendar;
  if (path.includes('enroll') || path.includes('register')) return LuUserPlus;
  if (path.includes('login')) return LuLogIn;
  if (path.includes('download')) return LuDownload;
  if (path.includes('developer') || path.includes('about')) return LuCodeXml;
  if (path.includes('mailto:')) return LuMail;
  return LuChevronRight;
};

const footerLinkStyle = {
  display: 'flex',
  alignItems: 'center',
  gap: '7px',
  width: 'fit-content',
};

const footerInlineLinkStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '5px',
};

export default function Landing() {
  const data = useHome();
  useEffect(() => {
    const title = data.content.title + ' | Z Typers';
    document.title = title;
    const tags = document.querySelectorAll(
      'meta[data-rh][name="description"], meta[data-rh][property="og:description"], meta[data-rh][name="twitter:description"],meta[data-rh][property="og:title"],meta[data-rh][name="twitter:title"]',
    );
    for (const tag of tags)
      tag.content = (tag.name || tag.getAttribute('property')).endsWith('title')
        ? title
        : data.content.description;
  }, [data.content]);
  return <HomeView {...data} />;
}

export function HomeView({
  content: c,
  time,
  stats = [],
  wins = [],
  live,
  upcoming = [],
  preview = false,
}) {
  const { user, isAdmin } = useAuth();
  const { student } = useStudentAuth();
  const { isInstalled, canInstallNatively, promptInstall } = usePWA();
  const navigate = useNavigate();
  const [hidden, hide] = useState('');
  const guest = preview || (!student && !user);
  const visible = (k) =>
    c.sections.includes(k) &&
    (!c.visibility[k] || c.visibility[k] === (guest ? 'guest' : 'member'));
  function destination(url) {
    const fallback = {
      '#progress': student ? '/student/analytics' : '/compare',
      '#faq': '/about-developer',
      '#test': '/practice',
      '#app': '/download',
    };
    return url.startsWith('#') &&
      (!visible(url.slice(1)) || (url === '#app' && isInstalled))
      ? fallback[url]
      : url;
  }
  const dashboard = preview
    ? '/enroll'
    : student
      ? '/student/dashboard'
      : user
        ? isAdmin()
          ? '/admin'
          : '/profile'
        : '/enroll';
  const notice = c.announcements.find(
    (a) =>
      a.published &&
      Date.parse(a.start) <= time &&
      time < Date.parse(a.end) &&
      a.text !== hidden,
  );
  const reviews = c.reviews.filter((r) => r.approved && r.published);
  const heading = (key, title, body) => (
    <>
      <h2>{c.headings[key] || title}</h2>
      {(body || c.descriptions[key]) && <p>{c.descriptions[key] || body}</p>}
    </>
  );
  const button = (to, label) => (
    <Go className="zt-btn" to={to}>
      {label} <FaArrowRight />
    </Go>
  );
  const install = !isInstalled && (
    <button
      className="zt-btn"
      onClick={async () => {
        trackHome('install_clicked');
        if (
          !canInstallNatively ||
          ['error', 'unavailable'].includes((await promptInstall())?.outcome)
        )
          navigate('/download');
      }}
    >
      Install App Now <FaArrowRight />
    </button>
  );
  const second = live ? ['Watch Live', '/live/' + live.id] : c.secondary;
  const priority = (e) =>
    c.featured.includes(e.id) ? c.featured.indexOf(e.id) : Infinity;
  const sections = {
    stats: stats.length > 0 && (
      <div className="zt-stats zt-box">
        {stats.map(([label, n], i) => {
          const Icon = [FaUsers, FaCrown, FaCalendarAlt, FaTrophy][i];
          return (
            <div key={label}>
              <Icon />
              <span>
                <b>{n.toLocaleString('en-IN')}</b>
                {label}
              </span>
            </div>
          );
        })}
      </div>
    ),
    test: <QuickTest guest={guest} />,
    features: (
      <>
        {heading(
          'features',
          'Why Choose Z Typers?',
          'Practice, learn and compete while tracking your progress.',
        )}
        <div className="zt-grid">
          {c.features.map(([icon, title, body, to], i) => {
            const Icon = icons[icon] || FaBolt;
            return (
              <Go className="zt-card" key={i} to={destination(to)}>
                <Icon />
                <h3>{title}</h3>
                <p>{body}</p>
              </Go>
            );
          })}
        </div>
      </>
    ),
    live: live && (
      <div className="zt-box">
        {heading('live', 'Live Competition')}
        <h3>{live.title}</h3>
        <p>
          Live now ·{' '}
          {live.targetMode === 'batch' || live.targetMode === 'students'
            ? 'Invited participants'
            : 'Check with the organizer for eligibility'}{' '}
          · {new Date(toEpochMilliseconds(live.startTime)).toLocaleString()} –{' '}
          {new Date(
            resolveDeadlineMs(live.startTime, live.duration, live.endsAt),
          ).toLocaleTimeString()}
        </p>
        {button('/live/' + live.id, 'Watch Live')}
      </div>
    ),
    app: !isInstalled && (
      <div className="zt-band">
        <div className="zt-phone">
          <FaBolt />Z Typers
        </div>
        <div>
          {heading(
            'app',
            'Get the Z Typers App',
            'Install the web app on your phone, tablet or desktop for quick access.',
          )}
          <small>
            ✓ Quick installation&emsp; ✓ Standalone mode&emsp; ✓ Web updates
          </small>
        </div>
        <div>
          {install}
          <Link
            className="zt-os"
            to="/download"
            aria-label="Installation instructions for Android, iOS, macOS, Windows, Linux and ChromeOS"
          >
            <FaAndroid />
            <FaApple />
            <FaWindows />
            <FaLinux />
            <FaChrome />
          </Link>
        </div>
      </div>
    ),
    events: (
      <div className="zt-events-section">
        {heading('events', 'Ongoing & Upcoming Events')}
        {upcoming.length > 0 ? (
          <>
            <div className="zt-flex">
              {[...upcoming]
                .sort(
                  (a, b) =>
                    priority(a) - priority(b) ||
                    a.eventDate.localeCompare(b.eventDate),
                )
                .slice(0, 3)
                .map((e) => {
                  const open =
                    ['registration_open', 'published'].includes(e.status) &&
                    (!e.registrationDeadline ||
                      Date.parse(e.registrationDeadline) > time) &&
                    (!e.registrationOpenAt ||
                      Date.parse(e.registrationOpenAt) <= time) &&
                    (!Number(e.maxParticipants) ||
                      Number(e.currentParticipants || 0) <
                        Number(e.maxParticipants));
                  return (
                    <article className="zt-box" key={e.id}>
                      {/^https:\/\//.test(e.bannerUrl) && (
                        <img loading="lazy" alt="" src={e.bannerUrl} />
                      )}
                      <h3>{e.title}</h3>
                      <p>
                        {e.category || e.difficulty} ·{' '}
                        {(e.status || 'published').replaceAll('_', ' ')}
                        <br />
                        {e.eventDate} {e.eventTime} {e.endDate && ' – ' + e.endDate}
                      </p>
                      {e.currentParticipants != null && (
                        <p>{e.currentParticipants} participants</p>
                      )}
                      {e.registrationDeadline && (
                        <p>
                          Deadline{' '}
                          {new Date(e.registrationDeadline).toLocaleString()}
                        </p>
                      )}
                      <Link to={'/events?event=' + encodeURIComponent(e.id)}>
                        View Details
                      </Link>
                      &emsp;
                      {open &&
                        button(
                          '/events?register=' + encodeURIComponent(e.id),
                          'Register',
                        )}
                    </article>
                  );
                })}
            </div>
            <div className="zt-events-cta">
              <Link to="/events" className="zt-btn-outline">
                <LuCalendar size={15} strokeWidth={1.9} />
                <span>View All Events</span>
                <FaArrowRight size={12} />
              </Link>
            </div>
          </>
        ) : (
          <div className="zt-events-empty">
            <span className="zt-panel-icon zt-pi-blue">
              <LuCalendar size={20} strokeWidth={2} />
            </span>
            <p>
              Check the events calendar for published dates and registration details.
            </p>
            <Link to="/events" className="zt-btn-soft">
              <LuCalendar size={15} strokeWidth={1.9} />
              <span>View All Events</span>
              <FaArrowRight size={12} />
            </Link>
          </div>
        )}
      </div>
    ),
    steps: (
      <>
        {heading('steps', 'How It Works')}
        <div className="zt-steps">
          {steps.map(([Icon, title, body, to], i) => (
            <Link key={title} to={i ? to : dashboard}>
              <span className="zt-step-icon">{createElement(Icon)}</span>
              <h3>
                {i + 1}. {i || guest ? title : 'Open Dashboard'}
              </h3>
              <p>{!i && !guest ? 'Review your account.' : body}</p>
            </Link>
          ))}
        </div>
      </>
    ),
    progress: (() => {
      const demoPoints = [
        { label: 'S1', wpm: 30 },
        { label: 'S2', wpm: 42 },
        { label: 'S3', wpm: 39 },
        { label: 'S4', wpm: 53 },
        { label: 'S5', wpm: 58 },
        { label: 'S6', wpm: 68 },
      ];
      const maxVal = 80;
      const chartW = 420;
      const chartH = 156;
      const padL = 34;
      const padR = 14;
      const padT = 22;
      const padB = 26;
      const plotW = chartW - padL - padR;
      const plotH = chartH - padT - padB;
      const step = plotW / demoPoints.length;
      const barW = Math.min(34, step * 0.56);
      const coords = demoPoints.map((d, i) => ({
        ...d,
        cx: padL + step * i + step / 2,
        y: padT + plotH - (d.wpm / maxVal) * plotH,
        h: (d.wpm / maxVal) * plotH,
      }));
      const linePath = coords
        .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.cx.toFixed(1)} ${pt.y.toFixed(1)}`)
        .join(' ');
      return (
        <div className="zt-box zt-feature-panel zt-progress-panel">
          <div className="zt-panel-head">
            <div className="zt-panel-title-wrap">
              <span className="zt-panel-icon zt-pi-blue">
                <LuChartColumn size={19} strokeWidth={2} />
              </span>
              <div>
                <h2>{c.headings.progress || 'Track Your Progress'}</h2>
                <p>
                  {c.descriptions.progress ||
                    'Review WPM, accuracy, personal bests and competition results.'}
                </p>
              </div>
            </div>
            <span className="zt-sample-badge">Sample trend</span>
          </div>

          <div className="zt-svg-chart-wrap" aria-label="Sample practice speed trend in WPM">
            <svg viewBox={`0 0 ${chartW} ${chartH}`} className="zt-svg-chart" role="img">
              <defs>
                <linearGradient id="ztBarGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2563eb" />
                  <stop offset="100%" stopColor="#60a5fa" stopOpacity="0.82" />
                </linearGradient>
              </defs>
              {[0, 20, 40, 60, 80].map((tick) => {
                const gy = padT + plotH - (tick / maxVal) * plotH;
                return (
                  <g key={tick}>
                    <line
                      x1={padL}
                      y1={gy}
                      x2={chartW - padR}
                      y2={gy}
                      className="zt-grid-line"
                    />
                    <text x={padL - 8} y={gy + 4} textAnchor="end" className="zt-axis-text">
                      {tick}
                    </text>
                  </g>
                );
              })}
              {coords.map((pt) => (
                <g key={pt.label}>
                  <rect
                    x={pt.cx - barW / 2}
                    y={pt.y}
                    width={barW}
                    height={pt.h}
                    rx="7"
                    fill="url(#ztBarGrad)"
                  />
                  <text x={pt.cx} y={pt.y - 6} textAnchor="middle" className="zt-bar-val">
                    {pt.wpm}
                  </text>
                  <text x={pt.cx} y={chartH - 7} textAnchor="middle" className="zt-axis-text">
                    {pt.label}
                  </text>
                </g>
              ))}
              <path d={linePath} fill="none" stroke="#1d4ed8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
              {coords.map((pt) => (
                <circle
                  key={pt.label + '-dot'}
                  cx={pt.cx}
                  cy={pt.y}
                  r="4"
                  fill="#ffffff"
                  stroke="#1d4ed8"
                  strokeWidth="2.2"
                />
              ))}
            </svg>
          </div>

          <div className="zt-progress-summary">
            <div>
              <small>Session 1</small>
              <strong>30 WPM</strong>
            </div>
            <div>
              <small>Session 6</small>
              <strong>68 WPM</strong>
            </div>
            <div className="is-gain">
              <small>Growth</small>
              <strong>+127%</strong>
            </div>
          </div>

          <div className="zt-panel-actions">
            {button(
              student ? '/student/analytics' : dashboard,
              guest ? 'Student Enrollment' : 'Open Analytics',
            )}
          </div>
        </div>
      );
    })(),
    rankings: (
      <div className="zt-box zt-feature-panel zt-rankings-panel">
        <div className="zt-panel-head">
          <div className="zt-panel-title-wrap">
            <span className="zt-panel-icon zt-pi-amber">
              <LuTrophy size={19} strokeWidth={2} />
            </span>
            <div>
              <h2>{c.headings.rankings || 'Rankings & Winners'}</h2>
              <p>
                {c.descriptions.rankings ||
                  'Latest published competition winners and verified scores.'}
              </p>
            </div>
          </div>
        </div>

        <div className="zt-winners-list">
          {wins.length ? (
            wins.slice(0, 4).map((w, idx) => {
              const rankNum = w.rank || idx + 1;
              const winnerName = w.studentNameSnapshot || w.studentName || w.name || 'Participant';
              const initial = String(winnerName).trim().charAt(0).toUpperCase() || 'W';
              const wpmVal = Number.isFinite(Number(w.wpm)) ? Number(w.wpm) : 0;
              return (
                <div key={w.id} className="zt-winner-row">
                  <span className={`zt-winner-rank is-r${rankNum <= 3 ? rankNum : 'n'}`}>
                    #{rankNum}
                  </span>
                  <span className="zt-winner-avatar" aria-hidden="true">
                    {initial}
                  </span>
                  <div className="zt-winner-info">
                    <strong>{winnerName}</strong>
                    <small>{w.competitionTitle || 'Live Competition'}</small>
                  </div>
                  <div className="zt-winner-metrics">
                    <span className="zt-metric-pill is-wpm">{wpmVal} WPM</span>
                    {w.accuracy != null && (
                      <span className="zt-metric-pill">{w.accuracy}%</span>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="zt-winners-empty">
              <LuAward size={28} strokeWidth={1.6} />
              <strong>No published winners yet</strong>
              <small>Results appear here automatically once competitions are finalized.</small>
            </div>
          )}
          {wins.length > 0 && wins.length < 3 && (
            <div className="zt-winners-note">
              <LuAward size={16} strokeWidth={1.8} />
              <span>More winners appear automatically as competitions conclude.</span>
            </div>
          )}
        </div>

        <div className="zt-panel-actions zt-actions-row">
          <Link to="/leaderboard" className="zt-btn-outline">
            <LuTrophy size={15} strokeWidth={1.9} />
            <span>Full Rankings</span>
            <FaArrowRight size={12} />
          </Link>
          <Link to="/winners" className="zt-btn-soft">
            <LuAward size={15} strokeWidth={1.9} />
            <span>View Winners</span>
            <FaArrowRight size={12} />
          </Link>
        </div>
      </div>
    ),
    institute: (
      <div className="zt-box zt-institute-panel">
        <div className="zt-inst-left">
          <span className="zt-inst-icon">
            <FaUniversity size={26} />
          </span>
          <div className="zt-inst-copy">
            <h2>{c.headings.institute || 'Built for Students, Institutes & Educators'}</h2>
            <p>
              {c.descriptions.institute ||
                'Manage students and batches, organize tests and events, and share performance reports and certificates.'}
            </p>
            <div className="zt-inst-tags">
              <span><LuKeyboard size={13} /> Batch Management</span>
              <span><LuCalendar size={13} /> Live Events</span>
              <span><LuAward size={13} /> Reports & Certificates</span>
            </div>
          </div>
        </div>
        <div className="zt-inst-actions">
          {button(
            guest ? '/about-developer' : dashboard,
            guest ? 'Institute Enquiry' : 'Open Dashboard',
          )}
          <Link to="/about-developer" className="zt-btn-outline">
            <LuCodeXml size={15} strokeWidth={1.9} />
            <span>Contact Developer</span>
          </Link>
        </div>
      </div>
    ),
    reviews: reviews.length > 0 && (
      <div className="zt-box">
        {heading('reviews', 'What Users Say')}
        {reviews.map((r, i) => (
          <blockquote key={i}>
            “{r.quote}”
            <p>
              <b>{r.name}</b> · {r.role}
            </p>
          </blockquote>
        ))}
      </div>
    ),
    faq: (
      <>
        {heading('faq', 'Frequently Asked Questions')}
        {c.faq.map(([q, a], i) => (
          <details key={i}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </>
    ),
    cta: (
      <div className="zt-band">
        <div>
          {heading(
            'cta',
            'Ready to Improve Your Typing Skills?',
            'Practice daily and see how your typing improves.',
          )}
        </div>
        {button('/practice', 'Start Practice')}
        {button(dashboard, guest ? 'Enroll Now' : 'Dashboard')}
        {install}
      </div>
    ),
  };
  return (
    <div
      className="zt"
      onClick={(e) => {
        const a = e.target.closest('a');
        if (!a) return;
        if (preview) {
          e.preventDefault();
          return;
        }
        const action = a.search.includes('register=')
          ? 'event_registration_started'
          : a.search.includes('event=')
            ? 'event_details_opened'
            : actions[a.pathname] ||
              (a.pathname.startsWith('/live/') ? 'competition_clicked' : '');
        if (action) trackHome(action);
      }}
    >
      {notice && (
        <aside>
          {notice.icon} {notice.text}{' '}
          <Go to={destination(notice.to)}>{notice.action}</Go>
          <button
            aria-label="Dismiss announcement"
            onClick={() => hide(notice.text)}
          >
            ×
          </button>
        </aside>
      )}
      <main>
        <div
          className="zt-hero"
          style={
            c.background === 'navy' ? { background: '#020928' } : undefined
          }
        >
          <div className="zt-wrap">
            <div className="zt-copy">
              <span className="zt-label">
                <FaKeyboard /> {c.label}
              </span>
              <h1>{c.heading}</h1>
              <p>{c.intro}</p>
              <div className="zt-row">
                <Go className="zt-btn" to={destination(c.primary[1])}>
                  <FaPlay /> {c.primary[0]} <FaArrowRight />
                </Go>
                <Go className="zt-btn ghost" to={destination(second[1])}>
                  <FaBroadcastTower /> {second[0]}
                </Go>
              </div>
              <div className="zt-checks">
                {[
                  ['Practice', '/practice'],
                  ['Live Competitions', '/live'],
                  ['Reports', '#progress'],
                  ['Certificates', '/winners'],
                  ...(!isInstalled ? [['Install App', '#app']] : []),
                ].map(([t, url]) => (
                  <Go key={t} to={destination(url)}>
                    <FaCheckCircle /> {t}
                  </Go>
                ))}
              </div>
            </div>
            <figure>
              <img
                alt="Z Typers demo showing typing speed, accuracy, a timer and live competition"
                width="1440"
                height="720"
                fetchPriority="high"
                src={c.image || '/typing-1440.webp'}
                srcSet={
                  c.image
                    ? undefined
                    : '/typing-720.webp 720w, /typing-840.webp 840w, /typing-1440.webp 1440w'
                }
                sizes="(max-width: 760px) 100vw, 56vw"
              />
              <figcaption>Demo</figcaption>
            </figure>
          </div>
        </div>
        <div className="zt-wrap zt-sections">
          {c.sections.filter((k) => k !== 'faq').map((k) =>
            sections[k] &&
            (!c.visibility[k] ||
              c.visibility[k] === (guest ? 'guest' : 'member')) ? (
              <section id={k} key={k}>
                {sections[k]}
              </section>
            ) : null,
          )}
        </div>
      </main>
      <footer>
        <div className="zt-wrap">
          <div>
            <h2>
              <img
                style={{ display: 'inline', verticalAlign: 'middle' }}
                src="/brand.webp"
                width="36"
                height="36"
                alt=""
              />{' '}
              Z Typers
            </h2>
            <p>Typing practice and competitions for students and educators.</p>
            {c.social.map(([name, url]) => (
              <a key={url} rel="noopener noreferrer" href={url} style={footerLinkStyle}>
                {String(url).startsWith('mailto:') ? (
                  <LuMail size={15} strokeWidth={1.8} />
                ) : String(name).toLowerCase().includes('app') ? (
                  <LuSmartphone size={15} strokeWidth={1.8} />
                ) : (
                  <LuGlobe size={15} strokeWidth={1.8} />
                )}
                <span>{name}</span>
                <LuExternalLink size={12} strokeWidth={1.8} style={{ opacity: 0.7 }} />
              </a>
            ))}
          </div>
          {[...new Set(c.footer.map((x) => x[0]))].map((group) => (
            <div key={group}>
              <h3>{group}</h3>
              {c.footer
                .filter(
                  (x) =>
                    x[0] === group &&
                    (!['/register', '/enroll', '/login'].includes(x[2]) ||
                      guest),
                )
                .map(([, t, url]) => {
                  const Icon = footerIconByPath(url || t);
                  return (
                    <Go key={t} to={destination(url)} style={footerLinkStyle}>
                      <Icon size={14} strokeWidth={1.8} style={{ flexShrink: 0, opacity: 0.85 }} />
                      <span>{t}</span>
                    </Go>
                  );
                })}
            </div>
          ))}
          <Link to="/download" style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
            <img
              loading="lazy"
              src="/download-qr.svg"
              width="96"
              height="96"
              alt="Scan to open the Z Typers download page"
            />
            <span style={footerLinkStyle}>
              <LuDownload size={15} strokeWidth={1.8} />
              <span>Get the App</span>
            </span>
          </Link>
        </div>
        <small style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: '6px', width: '100%' }}>
          <span>© {new Date(time).getFullYear()} Z Typers · Built by</span>
          <Link to="/about-developer" style={footerInlineLinkStyle}>
            <LuCodeXml size={14} strokeWidth={1.8} />
            <span>Vinkal Prajapati</span>
          </Link>
        </small>
      </footer>
    </div>
  );
}
