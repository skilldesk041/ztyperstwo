import { onIdTokenChanged } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import { createElement, useMemo, useState, useRef, useEffect } from "react";
import Chart from "chart.js/auto";
import Avatar from "../components/Avatar";
import { selectRows } from "../lib/arena";
import {
  FiTrendingUp,
  FiBarChart2,
  FiX,
  FiZap,
  FiTarget,
  FiType,
  FiAward,
  FiActivity,
  FiSearch,
  FiFilter,
} from "react-icons/fi";

const modeMeta = [
  { key: "Overall", label: "Overall", Icon: FiAward },
  { key: "wpm", label: "Speed (WPM)", Icon: FiZap },
  { key: "accuracy", label: "Accuracy", Icon: FiTarget },
  { key: "typed", label: "Typed (Chars)", Icon: FiType },
  { key: "progress", label: "Progress", Icon: FiTrendingUp },
];
const metrics = {
  rollingWpm: "Live WPM",
  wpm: "Cumulative WPM",
  grossWpm: "Gross WPM",
  accuracy: "Accuracy",
  totalTyped: "Typed characters",
  errorRate: "Error rate",
  progress: "Progress",
  rank: "Rank history",
};
const optional = {
  correctChars: "Correct",
  incorrectChars: "Incorrect",
  grossWpm: "Gross WPM",
  remaining: "Remaining",
};
const value = (x) => x ?? "—";
const name = (p) => p.name || p.studentId || p.id;

function Medal({ rank }) {
  if (![1, 2, 3].includes(rank)) return <span className="rank-num">{rank}</span>;
  const palettes = [
    null,
    { outer: "#f59e0b", inner: "#fde047", text: "#713f12" },
    { outer: "#94a3b8", inner: "#e2e8f0", text: "#1e293b" },
    { outer: "#d97706", inner: "#fed7aa", text: "#7c2d12" },
  ];
  const p = palettes[rank];
  return (
    <span className={"medal-badge medal-" + rank} aria-label={`Rank ${rank}`}>
      <svg width="34" height="34" viewBox="0 0 40 40">
        <circle cx="20" cy="20" r="18.5" fill={p.outer} />
        <circle cx="20" cy="20" r="14.5" fill={p.inner} stroke="#fff" strokeWidth="1.5" />
        <text
          x="20"
          y="26"
          fontSize="18"
          fontWeight="800"
          fill={p.text}
          textAnchor="middle"
        >
          {rank}
        </text>
      </svg>
    </span>
  );
}
function Progress({ p }) {
  if (p.progress == null) return "—";
  const pct = Math.max(0, Math.min(100, Number(p.progress)));
  return (
    <div className="progress-cell">
      <div className="progress-track">
        <div
          className="progress-fill"
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="progress-pct">{Math.round(pct)}%</span>
    </div>
  );
}
export function Podium({ rows }) {
  const top3 = rows.filter((p) => p.rank != null && p.rank <= 3);
  if (!top3.length) return null;
  return (
    <section className="podium" id="winners" aria-label="Top 3 Podium">
      {top3.map((p) => (
        <article key={p.id} className={"place place" + p.rank}>
          {p.rank === 1 && (
            <svg className="podium-crown" width="38" height="26" viewBox="0 0 36 24">
              <path
                fill="#f59e0b"
                stroke="#fde047"
                strokeWidth="1"
                d="M4 22L0 5 10 12 18 1 26 12 36 5 32 22Z"
              />
            </svg>
          )}
          <div className="podium-medal">
            <Medal rank={p.rank} />
          </div>
          <div className="podium-avatar">
            <Avatar name={name(p)} seed={p.id} size={p.rank === 1 ? 68 : 56} />
          </div>
          <h2 className="podium-name">
            {name(p)} {p.move}
          </h2>
          <div className="podium-pills">
            <span className="pill-wpm">
              <FiAward size={12} /> {value(p.wpm)} WPM
            </span>
            <span className="pill-acc">
              <FiTarget size={12} /> {value(p.accuracy)}%
            </span>
          </div>
          <div className="podium-base" aria-hidden="true" />
        </article>
      ))}
    </section>
  );
}
export function PerformanceChart({ rows }) {
  const [metric, setMetric] = useState("wpm");
  const canvas = useRef();
  const host = useRef();
  const [hidden, setHidden] = useState([]);
  const datasets = useMemo(
    () =>
      rows.map((p, idx) => {
        const palette = ["#7c3aed", "#0284c7", "#f59e0b", "#16a34a", "#0d9488", "#e11d48"];
        const color = palette[idx % palette.length];
        return {
          label: name(p),
          borderColor: color,
          backgroundColor: color + "18",
          hidden: hidden.includes(p.id),
          pointRadius: 2.5,
          pointHoverRadius: 5,
          borderWidth: 2.5,
          tension: 0.35,
          fill: idx === 0,
          data: (metric === "rank"
            ? p.movements || []
            : Array.isArray(p.wpmHistory)
              ? p.wpmHistory
              : []
          )
            .map((h) => ({
              x: h.time,
              y:
                metric === "errorRate" && h.accuracy != null
                  ? 100 - h.accuracy
                  : (h[metric] ?? null),
            }))
            .filter((d) => Number.isFinite(d.x)),
        };
      }),
    [rows, metric, hidden],
  );
  useEffect(() => {
    const chart = new Chart(canvas.current, {
      type: "line",
      data: { datasets },
      options: {
        animation: false,
        maintainAspectRatio: false,
        interaction: { intersect: false, mode: "nearest" },
        plugins: { legend: { display: false } },
        scales: {
          x: {
            type: "linear",
            title: { display: true, text: "Elapsed seconds" },
          },
          y: {
            reverse: metric === "rank",
            title: { display: true, text: metrics[metric] },
          },
        },
      },
    });
    return () => chart.destroy();
  }, [datasets, metric]);
  return (
    <section className="panel chart-card" ref={host}>
      <div className="chart-header">
        <h3>
          <FiTrendingUp size={18} /> Typing Progress (Live Overview)
        </h3>
        <div className="chart-controls">
          <select value={metric} onChange={(e) => setMetric(e.target.value)}>
            {Object.entries(metrics).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          {document.fullscreenEnabled && (
            <button
              className="btn-compact"
              onClick={() =>
                document.fullscreenElement === host.current
                  ? document.exitFullscreen()
                  : host.current.requestFullscreen()
              }
            >
              Fullscreen
            </button>
          )}
        </div>
      </div>
      {!datasets.some(
        (d) => !d.hidden && d.data.some((point) => Number.isFinite(point.y)),
      ) && <p className="empty-muted">No recorded samples for this selection.</p>}
      <div style={{ height: "280px", position: "relative" }}>
        <canvas ref={canvas} />
      </div>
      <div className="chart-legend">
        {rows.map((p, i) => (
          <label key={p.id} className="legend-item">
            <input
              type="checkbox"
              style={{ accentColor: datasets[i].borderColor }}
              checked={!hidden.includes(p.id)}
              onChange={() =>
                setHidden(
                  hidden.includes(p.id)
                    ? hidden.filter((id) => id !== p.id)
                    : [...hidden, p.id],
                )
              }
            />
            <span className="legend-dot" style={{ background: datasets[i].borderColor }} />
            <span>{name(p)}</span>
          </label>
        ))}
      </div>
    </section>
  );
}

function SubmissionReview({ historyKey, organizer, id }) {
  const [allowed, authorize] = useState(false);
  const [content, display] = useState(null);
  useEffect(() => {
    let generation = 0;
    const stop = onIdTokenChanged(auth, async (user) => {
      const version = ++generation;
      authorize(false);
      display(null);
      if (!user) return;
      const token = await user.getIdTokenResult().catch(() => null);
      if (version === generation)
        authorize(
          token?.claims.role === "superadmin" ||
            (token?.claims.role === "admin" && user.uid === organizer),
        );
    });
    return () => {
      generation++;
      stop();
    };
  }, [organizer]);
  if (!allowed) return null;
  async function read() {
    const result = await getDoc(
      doc(db, "competition_history", historyKey, "review", id),
    ).catch(() => null);
    display(result?.data()?.submittedText ?? "Submission unavailable.");
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && content === null) read();
      }}
    >
      <summary>Show typed content</summary>
      <p style={{ whiteSpace: "pre-wrap" }}>
        {content ?? "Loading submission…"}
      </p>
    </details>
  );
}

export function Rankings({
  rows,
  remaining,
  compare,
  auto,
  historyKey,
  organizer,
  elapsed,
}) {
  const [mode, sort] = useState("Overall");
  const [search, find] = useState("");
  const [filter, limit] = useState("");
  const [batch, choose] = useState("");
  const [columns] = useState([]);
  const [id, open] = useState(null);
  const dialog = useRef();
  const list = useRef();
  const selected = rows.find((p) => p.id === id);
  const visible = selectRows(rows, mode, filter, search, batch);
  useEffect(() => {
    if (!auto) return;
    const timer = setInterval(() => {
      const el = list.current;
      el.scrollTop =
        el.scrollTop + el.clientHeight >= el.scrollHeight - 1
          ? 0
          : el.scrollTop + 1;
    }, 60);
    return () => clearInterval(timer);
  }, [auto]);
  const batchOptions = [
    ...new Set(rows.map((p) => p.batchId || p.batch).filter(Boolean)),
  ];
  const activeModeLabel = modeMeta.find((m) => m.key === mode)?.label || mode;
  return (
    <section className="panel rankings-card" id="results">
      <div className="rankings-header">
        <div className="rankings-title">
          <h3>
            <FiBarChart2 size={18} /> Live Rankings
          </h3>
          <div className="mode-tabs" role="tablist">
            {modeMeta.map(({ key, label, Icon: icon }) => (
              <button
                key={key}
                role="tab"
                aria-selected={mode === key}
                aria-pressed={mode === key}
                onClick={() => sort(key)}
              >
                {createElement(icon, { size: 14 })} {label}
              </button>
            ))}
          </div>
        </div>
        <div className="rankings-filter-group">
          <div className="search-wrap">
            <FiSearch size={14} />
            <input
              placeholder="Search name or ID"
              value={search}
              onChange={(e) => find(e.target.value)}
            />
          </div>
          <div className="select-wrap">
            <FiFilter size={13} />
            <select value={filter} onChange={(e) => limit(e.target.value)}>
              <option value="">All Participants</option>
              {[
                "Connected",
                "Typing",
                "Offline",
                "Completed",
                "Disconnected",
                "Submitted",
                "Idle",
                "Waiting",
                "Time Up",
                "Disqualified",
              ].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          {batchOptions.length > 0 && (
            <select value={batch} onChange={(e) => choose(e.target.value)}>
              <option value="">All batches</option>
              {batchOptions.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          )}
          {(search || filter || batch || mode !== "Overall") && (
            <button
              className="btn-compact"
              onClick={() => {
                find("");
                limit("");
                choose("");
                sort("Overall");
              }}
            >
              Reset
            </button>
          )}
        </div>
      </div>
      {mode !== "Overall" && (
        <p className="sort-hint">
          Sorted by {activeModeLabel} · Overall ranks shown
        </p>
      )}
      {!visible.length && (
        <p className="empty-muted">
          {rows.length
            ? "No matching participants"
            : "No participants available"}
        </p>
      )}
      <div className="board" ref={list}>
        <table>
          <thead>
            <tr>
              {[
                "#",
                "Participant (ID)",
                "Progress",
                "Typed",
                "Speed (WPM)",
                "Accuracy",
                "Time",
                "Status",
                ...columns.map((k) => optional[k]),
              ].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((p) => {
              const st = String(p.state || p.connection || "Waiting");
              const stClass = st.toLowerCase().replace(/\s+/g, "-");
              return (
                <tr
                  key={p.id}
                  onClick={() => {
                    open(p.id);
                    dialog.current.showModal();
                  }}
                >
                  <td data-label="#">
                    <div className="rank-cell">
                      {p.rank == null ? "—" : <Medal rank={p.rank} />}
                      {p.move !== "–" ? p.move : null}
                    </div>
                  </td>
                  <td data-label="Participant">
                    <div className="person-cell">
                      <Avatar name={name(p)} seed={p.id} size={32} />
                      <span
                        className={
                          "presence-dot " +
                          (p.connection === "Connected" ? "is-on" : "is-off")
                        }
                      />
                      <div className="person-meta">
                        <span className="person-name">{name(p)}</span>
                        <small>({p.studentId || p.id})</small>
                      </div>
                    </div>
                  </td>
                  <td data-label="Progress">
                    <Progress p={p} />
                  </td>
                  <td data-label="Typed" className="num-cell">
                    {Number.isFinite(Number(p.typed))
                      ? Number(p.typed).toLocaleString()
                      : value(p.typed)}
                  </td>
                  <td data-label="Speed">
                    <span className={"speed-pill " + (p.rank === 1 ? "is-top" : "")}>
                      {value(p.wpm)}
                    </span>
                  </td>
                  <td data-label="Accuracy">
                    <span className="acc-pill">{value(p.accuracy)}%</span>
                  </td>
                  <td data-label="Time" className="num-cell">
                    {remaining}
                  </td>
                  <td data-label="Status">
                    <span className={"status-pill st-" + stClass}>{st}</span>
                  </td>
                  {columns.map((k) => (
                    <td data-label={optional[k]} key={k}>
                      {value(k === "remaining" ? remaining : p[k])}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <dialog className="participant-dialog" ref={dialog} onClose={() => open(null)}>
        {selected && (() => {
          const st = String(selected.state || selected.connection || "Waiting");
          const stClass = st.toLowerCase().replace(/\s+/g, "-");
          const elapsedFormatted =
            elapsed != null && Number.isFinite(Number(elapsed))
              ? `${String(Math.floor(Number(elapsed) / 60)).padStart(2, "0")}:${String(Math.floor(Number(elapsed) % 60)).padStart(2, "0")}`
              : "—";
          const detailStats = [
            { label: "Net WPM", val: value(selected.wpm), accent: true },
            { label: "Gross WPM", val: value(selected.grossWpm) },
            { label: "Accuracy", val: selected.accuracy != null ? `${selected.accuracy}%` : "—" },
            { label: "Typed", val: Number.isFinite(Number(selected.typed)) ? Number(selected.typed).toLocaleString() : value(selected.typed) },
            { label: "Correct", val: Number.isFinite(Number(selected.correctChars)) ? Number(selected.correctChars).toLocaleString() : value(selected.correctChars) },
            { label: "Incorrect", val: Number.isFinite(Number(selected.incorrectChars)) ? Number(selected.incorrectChars).toLocaleString() : value(selected.incorrectChars) },
            { label: "Backspaces", val: value(selected.backspaceCount) },
            { label: "Keystrokes", val: value(selected.totalKeystrokes) },
            { label: "Remaining", val: value(remaining) },
            { label: "Elapsed", val: elapsedFormatted },
          ];
          return (
            <div className="pd-inner">
              <div className="pd-header">
                <div className="pd-identity">
                  <div className="pd-avatar-wrap">
                    <Avatar name={name(selected)} seed={selected.id} size={48} />
                  </div>
                  <div className="pd-title">
                    <div className="pd-name-row">
                      {selected.rank != null && <Medal rank={selected.rank} />}
                      <h2>{name(selected)}</h2>
                    </div>
                    <div className="pd-meta">
                      <span className="pd-id">ID: {selected.studentId || selected.id}</span>
                      <span className={"status-pill st-" + stClass}>{st}</span>
                      <span className={"pd-conn " + (selected.connection === "Connected" ? "is-on" : "is-off")}>
                        {selected.connection}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  className="pd-close"
                  aria-label="Close"
                  onClick={() => dialog.current.close()}
                >
                  <FiX size={18} />
                </button>
              </div>

              <div className="pd-progress-card">
                <div className="pd-progress-head">
                  <span>Completion Progress</span>
                  <strong>{selected.progress != null ? `${Math.round(Number(selected.progress))}%` : "—"}</strong>
                </div>
                <Progress p={selected} />
              </div>

              <div className="pd-stats-grid">
                {detailStats.map((s) => (
                  <div key={s.label} className={"pd-stat" + (s.accent ? " is-accent" : "")}>
                    <small>{s.label}</small>
                    <strong>{s.val}</strong>
                  </div>
                ))}
              </div>

              {historyKey && (
                <div className="pd-review">
                  <SubmissionReview
                    key={historyKey + selected.id}
                    historyKey={historyKey}
                    organizer={organizer}
                    id={selected.id}
                  />
                </div>
              )}

              <div className="pd-chart-wrap">
                <PerformanceChart rows={[selected]} />
              </div>

              <div className="pd-actions">
                <button
                  className="pd-btn-primary"
                  onClick={() => {
                    dialog.current.close();
                    compare(selected.id);
                  }}
                >
                  Compare Participant
                </button>
                <button
                  className="pd-btn-secondary"
                  onClick={() => window.print()}
                >
                  Print Report / PDF
                </button>
              </div>
            </div>
          );
        })()}
      </dialog>
    </section>
  );
}
