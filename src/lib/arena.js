import { rankParticipants } from "./ranking.js";
import {
  classifyParticipantPresence,
  toEpochMilliseconds,
} from "./serverTimer.js";

export function standings(rows, final, length, now, ended) {
  const ordered = final ? rows : rankParticipants(rows);
  return ordered.map((p) => {
    const { connection, activity } = classifyParticipantPresence(p, now, ended);
    const typed = p.totalTyped ?? p.totalKeystrokes;
    const latest = p.wpmHistory?.at?.(-1);
    const grossWpm =
      p.grossWpm ??
      (latest?.time > 0 && latest.totalTyped != null
        ? Math.round((latest.totalTyped * 120) / latest.time) / 10
        : null);
    const position =
      p.charIndex ??
      (p.correctChars != null && p.incorrectChars != null
        ? p.correctChars + p.incorrectChars
        : null);
    const progress =
      length && position != null
        ? Math.min(100, (100 * position) / length)
        : p.progress;
    return {
      ...p,
      typed,
      grossWpm,
      progress,
      connection,
      state: p.status ?? (p.disqualified
        ? "Disqualified"
        : p.finished
          ? p.serverVerified
            ? "Completed"
            : "Submitted"
          : ended
            ? "Time Up"
            : activity === "Disconnected"
              ? "Idle"
              : activity),
    };
  });
}

export function selectRows(rows, mode, filter, search, batch) {
  const selected = rows.filter(
    (p) =>
      [p.name, p.studentId, p.id].some((v) =>
        String(v ?? "")
          .toLowerCase()
          .includes(search.toLowerCase()),
      ) &&
      (!batch || (p.batchId || p.batch) === batch) &&
      (!filter ||
        p.connection === filter ||
        p.state === filter ||
        (filter === "Disconnected" &&
          p.connection === "Offline" &&
          !p.finished)),
  );
  return mode === "Overall"
    ? selected
    : selected.sort((a, b) => (b[mode] ?? -1) - (a[mode] ?? -1));
}

export function events(rows, settings) {
  const list = [];
  function add(date, message) {
    if (date == null) return;
    const time = toEpochMilliseconds(date);
    if (Number.isFinite(time)) list.push({ time, message });
  }
  for (const p of rows) {
    add(p.joinedAt, (p.name || p.id) + " joined");
    add(p.finishedAt || p.completedAt, (p.name || p.id) + " submitted");
  }
  add(settings.startedAt, "Competition started");
  add(settings.endedAt, "Competition ended");
  add(settings.finalizedAt, "Results finalized");
  return list.sort((a, b) => b.time - a.time);
}
