import {
  createElement,
  useCallback,
  useState,
  useEffect,
  useRef,
  useMemo,
} from "react";
import { Link, useParams } from "react-router-dom";
import {
  getDocs,
  collection,
  doc,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";
import {
  FiAward,
  FiUsers,
  FiWifi,
  FiActivity,
  FiCheckCircle,
  FiZap,
  FiTarget,
  FiBarChart2,
  FiType,
  FiShare2,
  FiMaximize,
  FiInfo,
  FiClock,
  FiCalendar,
  FiDownload,
  FiPlay,
  FiSliders,
} from "react-icons/fi";
import { db } from "../lib/firebase";
import { useCompetitionClock } from "../hooks/useCompetitionClock";
import {
  calculateDeadlineTimer,
  toEpochMilliseconds,
} from "../lib/serverTimer";
import { formatTime } from "../lib/ranking";
import { standings, events } from "../lib/arena";
import { Podium, Rankings, PerformanceChart } from "./ArenaResults";
import "./arena.css";

const date = (t) =>
  Number.isFinite(toEpochMilliseconds(t)) && t != null
    ? new Date(toEpochMilliseconds(t)).toLocaleString()
    : "—";
function download(rows) {
  const fields = [
    "rank",
    "name",
    "studentId",
    "wpm",
    "accuracy",
    "typed",
    "progress",
    "score",
    "status",
  ];
  const lines = rows.map((p) =>
    fields
      .map((k) => {
        const raw = String(p[k] ?? (k === "studentId" ? p.id : ""));
        return (
          '"' +
          (/^[\s=+@-]/.test(raw) ? "'" : "") +
          raw.replaceAll('"', '""') +
          '"'
        );
      })
      .join(","),
  );
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([[fields.join(","), ...lines].join("\r\n")], { type: "text/csv" }),
  );
  link.download = "standings.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function Statistics({ rows, statusText, statusSub, live, final, ended, time, timer, duration, cached, sync, retry, full, auto, scroll, jump, orderedCount }) {
  function aggregate(key, max = false, decimals = 0) {
    const numbers = rows.map((p) => p[key]).filter(Number.isFinite);
    if (!numbers.length) return "—";
    const val = max
      ? Math.max(...numbers)
      : numbers.reduce((a, b) => a + b, 0) / numbers.length;
    return decimals > 0 ? val.toFixed(decimals) : Math.round(val).toLocaleString();
  }
  const completedCount = rows.filter((p) => p.serverVerified || p.state === "Completed").length;
  const stats = [
    {
      Icon: FiUsers,
      label: "Participants",
      value: final ? `${completedCount} / ${rows.length}` : `${rows.length}`,
      tone: "purple",
    },
    {
      Icon: FiZap,
      label: "Top Speed",
      value: `${aggregate("wpm", true, 1)} WPM`,
      tone: "amber",
    },
    {
      Icon: FiTarget,
      label: "Best Accuracy",
      value: `${aggregate("accuracy", true, 0)}%`,
      tone: "indigo",
    },
    {
      Icon: FiType,
      label: "Avg. Typed",
      value: aggregate("typed", false, 0),
      tone: "violet",
    },
  ];
  return (
    <section className="arena-status-strip">
      <div className={"status-banner " + (final ? "is-final" : live ? "is-live" : "is-wait")}>
        <div className="status-icon">
          {final ? <FiCheckCircle size={22} /> : live ? <FiActivity size={22} /> : <FiClock size={22} />}
        </div>
        <div className="status-copy">
          <strong>{statusText}</strong>
          <small>
            {live ? (
              <>
                <span className="timer-inline">{time}</span> remaining · {formatTime(timer.elapsed)} elapsed
              </>
            ) : (
              statusSub
            )}
          </small>
          {live && <progress value={timer.elapsed} max={duration} className="status-progress" />}
        </div>
        {cached && !final && (
          <button className="btn-compact" onClick={retry}>
            Retry
          </button>
        )}
        {full && (
          <label className="auto-scroll-toggle">
            <input
              type="checkbox"
              checked={auto}
              onChange={() => scroll(!auto)}
            />
            Auto-scroll
          </label>
        )}
      </div>
      <div className="kpi-grid">
        {stats.map(({ Icon, label, value, tone }) => (
          <div key={label} className={"kpi-tile tone-" + tone}>
            <span className="kpi-icon">
              <Icon size={20} />
            </span>
            <div className="kpi-text">
              <strong>{value}</strong>
              <small>{label}</small>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
export default function LiveViewer() {
  const { compId } = useParams();
  const [retry, setRetry] = useState(0);
  return (
    <Arena
      key={compId + "-" + retry}
      compId={compId}
      retry={() => setRetry((n) => n + 1)}
    />
  );
}
function Arena({ compId, retry }) {
  const [s, settings] = useState();
  const [feed, update] = useState(null);
  const [snapshot, freeze] = useState();
  const [series, setSeries] = useState();
  const [chartError, setChartError] = useState(false);
  const [error, fail] = useState("");
  const [sync, synced] = useState();
  const [cached, cache] = useState(true);
  const [now, tick] = useState(null);
  const [full, expand] = useState(false);
  const [auto, scroll] = useState(false);
  const [message, tell] = useState("");
  const [focus, compare] = useState("");
  const host = useRef();

  const { now: serverNow, ready } = useCompetitionClock(
    compId || "playground",
    s?.status,
  );
  const round = compId ? null : s?.roundStartedAt;
  const participants = feed?.round === round ? feed?.rows : null;
  const historyKey = compId
    ? "event_" + compId
    : round
      ? "playground_" + round
      : null;
  const started = s?.startTime ?? s?.startedAt;
  const timer = calculateDeadlineTimer(started, s?.duration, s?.endsAt, now);
  const presenceTime = now == null ? null : Math.floor(now / 5000) * 5000;
  const active = s?.status === "active";
  const ended =
    ["completed", "ended", "finalizing"].includes(s?.status) ||
    (active && Number.isFinite(now) && !!started && timer.timeLeft <= 0);
  const final =
    ended &&
    snapshot?.key === historyKey &&
    !!snapshot?.finalizedAt &&
    Array.isArray(snapshot.participants);
  useEffect(
    () =>
      onSnapshot(
        compId
          ? doc(db, "competitions", compId)
          : doc(db, "settings", "playground"),
        (d) => settings(d.data() || null),
        (e) => fail(e.code),
      ),
    [compId],
  );
  useEffect(() => {
    if (!s || final) return;
    const source = compId
      ? collection(db, "competitions", compId, "participants")
      : collection(db, "playground_participants");
    return onSnapshot(
      round ? query(source, where("roundStartedAt", "==", round)) : source,
      { includeMetadataChanges: true },
      (snap) => {
        cache(snap.metadata.fromCache);
        if (!snap.metadata.fromCache) synced(Date.now());
        if (snap.docChanges().length === 0 && !snap.empty) return;
        const observed = serverNow();
        const elapsed = (observed - toEpochMilliseconds(started)) / 1000;
        const incoming = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
        update((previousFeed) => {
          const current =
            previousFeed?.round === round ? previousFeed?.rows : null;
          const ranks = new Map(
            standings(current || [], false, 0, 0, false).map((p) => [
              p.id,
              p.rank,
            ]),
          );
          const previous = new Map(current?.map((p) => [p.id, p]));
          const rows = standings(incoming, false, 0, observed, false).map(
            (p) => {
              const old = previous.get(p.id);
              const changed = ranks.get(p.id) !== p.rank;
              const sample =
                ready &&
                !snap.metadata.fromCache &&
                elapsed >= 0 &&
                elapsed <= s.duration &&
                changed;
              const movements = old?.movements || [];
              return {
                ...p,
                prior: changed ? ranks.get(p.id) : old?.prior,
                movements: sample
                  ? [...movements, { time: elapsed, rank: p.rank }]
                  : movements,
              };
            },
          );
          return { round, rows };
        });
      },
      (e) => fail(e.code),
    );
  }, [compId, round, s, final, serverNow, started, ready]);
  useEffect(() => {
    if (ended && historyKey)
      return onSnapshot(
        doc(db, "competition_history", historyKey),
        (d) => freeze(d.exists() ? { ...d.data(), key: historyKey } : null),
        (e) => fail(e.code),
      );
  }, [ended, historyKey]);
  useEffect(() => {
    if (!ready || final) return;
    const initial = setTimeout(() => tick(serverNow()), 0);
    const interval = setInterval(() => tick(serverNow()), 500);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [serverNow, ready, final]);
  const toggle = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (full) expand(false);
    else if (host.current.requestFullscreen)
      host.current.requestFullscreen().catch(() => expand(true));
    else expand(true);
  }, [full]);
  useEffect(() => {
    function change() {
      expand(document.fullscreenElement === host.current);
    }
    function shortcut(e) {
      if (e.key === "F8") {
        e.preventDefault();
        toggle();
      }
      if (e.key === "Escape" && !document.fullscreenElement) expand(false);
    }
    document.addEventListener("fullscreenchange", change);
    document.addEventListener("keydown", shortcut);
    return () => {
      document.removeEventListener("fullscreenchange", change);
      document.removeEventListener("keydown", shortcut);
    };
  }, [toggle]);
  useEffect(() => {
    if (!final || !historyKey) return;
    let disposed = false;
    getDocs(collection(db, "competition_history", historyKey, "performance"))
      .then((result) => {
        if (!disposed)
          setSeries({
            key: historyKey,
            values: new Map(result.docs.map((d) => [d.id, d.data()])),
          });
      })
      .catch(() => {
        if (!disposed) setChartError(true);
      });
    return () => {
      disposed = true;
    };
  }, [final, historyKey]);
  const ordered = useMemo(() => {
    const result = standings(
      final ? snapshot.participants : participants || [],
      final,
      s?.paragraph?.length,
      presenceTime,
      ended,
    );
    return result.map((p) => {
      const prior = p.prior;
      return {
        ...p,
        movements: final
          ? series?.values.get(p.id)?.movements
          : p.movements,
        wpmHistory:
          final && series?.key === historyKey
            ? series.values.get(p.id)?.samples
            : p.wpmHistory,
        move:
          prior && prior !== p.rank ? (
            <span style={{ color: prior > p.rank ? "#079950" : "#db324a" }}>
              {prior > p.rank ? "↑" : "↓"}
            </span>
          ) : (
            "–"
          ),
      };
    });
  }, [
    participants,
    final,
    snapshot,
    s?.paragraph,
    presenceTime,
    ended,
    series,
    historyKey,
  ]);

  if (error)
    return (
      <div className="arena">
        Arena unavailable ({error}) <button onClick={retry}>Retry</button>
      </div>
    );
  if (s === undefined) return <p>Loading competition…</p>;
  if (!s) return <p>No active competition.</p>;
  const live =
    active &&
    ready &&
    now != null &&
    now >= toEpochMilliseconds(started) &&
    !ended;
  const title =
    s.title ||
    s.name ||
    s.competitionName ||
    (compId ? "Competition" : "Playground");
  const status = final
    ? "Competition Completed"
    : ended
      ? s.finalizedAt
        ? "Results unavailable"
        : "Finalizing Results"
      : live
        ? "LIVE"
        : active
          ? !ready
            ? "Synchronizing clock"
            : "Starting Soon"
          : String(s.status || "Waiting for Start").replaceAll("_", " ");
  const time = ended ? "00:00" : live ? formatTime(timer.timeLeft) : "";
  const info = {
    Competition: title,
    ID: compId || round,
    Mode: s.mode,
    Language: s.language,
    Layout: s.keyboardLayout,
    Words: s.paragraph?.trim().split(/\s+/).filter(Boolean).length,
    Characters: s.paragraph?.length,
    Difficulty: s.difficulty,
    Scheduled: date(s.scheduledAt),
    Start: date(started),
    Deadline: date(s.endsAt),
    "Duration (seconds)": s.duration,
    Registered:
      snapshot?.registrationCount ??
      s.registrationCount ??
      s.selectedStudentIds?.length,
    Ranking: "Score, accuracy, fewer mistakes, WPM, ID",
    "Minimum accuracy": s.minAccuracy,
    Organizer: s.organizerName,
  };
  async function share() {
    try {
      if (navigator.share) await navigator.share({ title, url: location.href });
      else {
        await navigator.clipboard.writeText(location.href);
        tell("Link copied");
      }
    } catch (e) {
      if (e.name !== "AbortError") tell(location.href);
    }
  }
  function jump(id) {
    host.current
      .querySelector("#" + id)
      ?.scrollIntoView({ behavior: "smooth" });
  }
  function compareRows(id) {
    compare(id);
    jump("comparison");
  }
  const wordCount = s.paragraph?.trim().split(/\s+/).filter(Boolean).length;
  const participantTotal = snapshot?.registrationCount ?? participants?.length ?? 0;
  const shortDate =
    started != null && Number.isFinite(toEpochMilliseconds(started))
      ? new Date(toEpochMilliseconds(started)).toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        })
      : "—";
  const statusSub = final
    ? "Final results are ready now."
    : ended
      ? "Verified standings pending."
      : `${cached ? "Reconnecting" : "Connected"} · Last sync ${date(sync)}`;
  const statsRows = participants
    ? standings(participants, false, s.paragraph?.length, now, ended)
    : ordered;
  const liveActivities = events(ordered, { ...s, startedAt: started })
    .filter((e) => e.time <= now)
    .slice(0, 8);
  return (
    <div className={"arena " + (full ? "presentation" : "")} ref={host}>
      <header className="arena-hero">
        <div className="hero-trophy">
          <FiAward size={44} />
        </div>
        <div className="hero-content">
          <span className={"hero-badge " + (live ? "is-live" : final ? "is-done" : "")}>
            <span className="hero-dot" />
            {status}
          </span>
          <h1>Live Arena</h1>
          <h2>{title}</h2>
          <div className="hero-meta">
            <span>
              <FiCalendar size={14} /> {shortDate}
            </span>
            {s.duration ? (
              <span>
                <FiClock size={14} /> {Math.round(s.duration / 60)} Minutes
              </span>
            ) : null}
            {s.difficulty ? (
              <span>
                <FiBarChart2 size={14} /> {String(s.difficulty).toUpperCase()}
              </span>
            ) : null}
            <span>
              <FiUsers size={14} /> {participantTotal} Participants
            </span>
          </div>
        </div>
        <div className="tools hero-actions">
          <button onClick={share}>
            <FiShare2 size={15} /> Share
          </button>
          <button title="F8" onClick={toggle}>
            <FiMaximize size={15} /> {full ? "Exit" : "Fullscreen"}
          </button>
        </div>
      </header>
      {message && <output className="arena-toast">{message}</output>}
      {!participants && !final ? (
        <p className="arena-loading">Loading rankings…</p>
      ) : (
        <div className="arena-body">
          {!full && (
            <Statistics
              rows={statsRows}
              statusText={status}
              statusSub={statusSub}
              live={live}
              final={final}
              ended={ended}
              time={time}
              timer={timer}
              duration={s.duration}
              cached={cached}
              sync={sync}
              retry={retry}
              full={full}
              auto={auto}
              scroll={scroll}
              jump={jump}
              orderedCount={ordered.length}
            />
          )}
          <Podium rows={ordered} />
          <Rankings
            historyKey={final ? historyKey : null}
            organizer={s.instituteId}
            elapsed={timer.elapsed}
            rows={ordered}
            remaining={time || "00:00"}
            compare={compareRows}
            auto={full && auto}
          />
          <div className="lower" id="comparison">
            <div className="lower-chart">
              {focus && (
                <button className="btn-clear-focus" onClick={() => compare("")}>
                  Show all participants
                </button>
              )}
              {chartError && (
                <p className="arena-error-inline">
                  Unable to load recorded performance.{" "}
                  <button onClick={retry}>Retry</button>
                </p>
              )}
              <PerformanceChart
                rows={focus ? ordered.filter((p) => p.id === focus) : ordered}
              />
            </div>
            <div className="lower-side">
              <section className="panel info-card" id="info">
                <h3>
                  <FiInfo size={18} /> Competition Info
                </h3>
                <div className="info-rows">
                  <div className="pair">
                    <span>
                      <FiActivity size={14} /> Mode
                    </span>
                    <strong>{s.mode || "Live Competition"}</strong>
                  </div>
                  <div className="pair">
                    <span>
                      <FiType size={14} /> Text Length
                    </span>
                    <strong>{wordCount ? `${wordCount.toLocaleString()} Words` : "—"}</strong>
                  </div>
                  <div className="pair">
                    <span>
                      <FiClock size={14} /> Duration
                    </span>
                    <strong>
                      {s.duration ? `${Math.round(s.duration / 60)} Minutes` : "—"}
                    </strong>
                  </div>
                  <div className="pair">
                    <span>
                      <FiBarChart2 size={14} /> Difficulty
                    </span>
                    <span className="diff-badge">
                      {String(s.difficulty || "MEDIUM").toUpperCase()}
                    </span>
                  </div>
                  {s.language && (
                    <div className="pair">
                      <span>
                        <FiSliders size={14} /> Language
                      </span>
                      <strong>{s.language}</strong>
                    </div>
                  )}
                </div>
              </section>
              <section className="panel activity-card">
                <h3>
                  <FiActivity size={18} /> Live Activity
                </h3>
                <div className="activity-list">
                  {liveActivities.length === 0 ? (
                    <p className="empty-muted">No activity recorded yet.</p>
                  ) : (
                    liveActivities.map((e) => (
                      <div className="activity-row" key={e.time + e.message}>
                        <FiCheckCircle size={15} className="activity-dot" />
                        <span className="activity-msg">{e.message}</span>
                        <small>{date(e.time)}</small>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </div>
          <footer className="arena-footer">
            {final ? (
              <button className="footer-primary" onClick={() => jump("results")}>
                <FiAward size={16} /> View Final Results
              </button>
            ) : !compId && !ended && s.status !== "cancelled" ? (
              <Link className="footer-primary" to="/playground">
                <FiPlay size={16} /> Join Match
              </Link>
            ) : (
              <button className="footer-primary" onClick={() => jump("info")}>
                <FiInfo size={16} /> Competition Details
              </button>
            )}
            {ordered.length > 1 && (
              <button onClick={() => compareRows("")}>
                <FiSliders size={16} /> Compare
              </button>
            )}
            <button onClick={() => window.print()}>
              <FiDownload size={16} /> <span>Download PDF</span>
            </button>
            {final && (
              <button onClick={() => download(ordered)}>
                <FiBarChart2 size={16} /> Export CSV
              </button>
            )}
            <button onClick={share}>
              <FiShare2 size={16} /> Share
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}
