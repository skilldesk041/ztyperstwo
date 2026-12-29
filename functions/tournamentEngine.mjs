/**
 * Z Typers — Advanced Tournament, Team Battle & Championship Engine
 * Pure, deterministic core shared between Cloud Functions and client previews.
 * Never mutates input arrays or objects.
 */

export const TOURNAMENT_FORMATS = [
  { id: 'single_elimination', label: 'Single Elimination' },
  { id: 'double_elimination', label: 'Double Elimination' },
  { id: 'round_robin', label: 'Round Robin League' },
  { id: 'group_knockout', label: 'Group Stage + Knockout' },
  { id: 'best_of_3', label: 'Best of 3 Series' },
  { id: 'best_of_5', label: 'Best of 5 Series' },
  { id: 'custom_series', label: 'Custom Series' },
  { id: 'seasonal_championship', label: 'Seasonal Championship' },
];

export const SCORING_METHODS = [
  { id: 'combined_net_wpm', label: 'Combined Verified Net WPM (Default)' },
  { id: 'total_correct_chars', label: 'Total Correct Characters' },
  { id: 'average_net_wpm', label: 'Average Verified Net WPM' },
  { id: 'accuracy_adjusted', label: 'Accuracy-Adjusted Score' },
  { id: 'normalized_weighted', label: 'Normalized Weighted Team Score' },
];

export const MATCH_STATES = {
  DRAFT: 'draft',
  SCHEDULED: 'scheduled',
  AWAITING_PARTICIPANTS: 'awaiting_participants',
  CHECK_IN_OPEN: 'check_in_open',
  READY_CHECK: 'ready_check',
  WARM_UP: 'warm_up',
  COUNTDOWN: 'countdown',
  LIVE: 'live',
  SUBMISSION_CLOSED: 'submission_closed',
  FINALIZING: 'finalizing',
  UNDER_REVIEW: 'under_review',
  RESULT_CONFIRMED: 'result_confirmed',
  COMPLETED: 'completed',
  POSTPONED: 'postponed',
  CANCELLED: 'cancelled',
};

export const MATCH_STATE_LABELS = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  awaiting_participants: 'Awaiting Participants',
  check_in_open: 'Check-In Open',
  ready_check: 'Ready Check',
  warm_up: 'Warm-Up',
  countdown: 'Countdown',
  live: 'Live',
  submission_closed: 'Submission Closed',
  finalizing: 'Finalizing',
  under_review: 'Under Review',
  result_confirmed: 'Result Confirmed',
  completed: 'Completed',
  postponed: 'Postponed',
  cancelled: 'Cancelled',
};

export const ALLOWED_MATCH_TRANSITIONS = {
  draft: ['scheduled', 'cancelled'],
  scheduled: ['awaiting_participants', 'check_in_open', 'postponed', 'cancelled'],
  awaiting_participants: ['check_in_open', 'ready_check', 'postponed', 'cancelled'],
  check_in_open: ['ready_check', 'warm_up', 'countdown', 'postponed', 'cancelled'],
  ready_check: ['warm_up', 'countdown', 'postponed', 'cancelled'],
  warm_up: ['countdown', 'live', 'postponed', 'cancelled'],
  countdown: ['live', 'postponed', 'cancelled'],
  live: ['submission_closed', 'finalizing', 'postponed', 'cancelled'],
  submission_closed: ['finalizing', 'under_review'],
  finalizing: ['under_review', 'result_confirmed', 'completed'],
  under_review: ['result_confirmed', 'completed', 'cancelled'],
  result_confirmed: ['completed', 'under_review'],
  completed: [],
  postponed: ['scheduled', 'check_in_open', 'cancelled'],
  cancelled: [],
};

export const DEFAULT_TOURNAMENT_SETTINGS = {
  pointsWin: 3,
  pointsDraw: 1,
  pointsLoss: 0,
  autoAdvance: true,
  manualResultApproval: false,
  allowSubstitutionsBetweenRounds: true,
  normalizeUnequalSquads: false,
  difficultyTolerance: 25,
  restPeriodMinutes: 20,
  dailyMatchLimitPerTeam: 4,
  defaultLabCapacity: 40,
  disconnectGraceSeconds: 60,
  minAccuracy: 70,
  scoringMethod: 'combined_net_wpm',
};

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function round1(v) {
  return Math.round(num(v, 0) * 10) / 10;
}

function round2(v) {
  return Math.round(num(v, 0) * 100) / 100;
}

export function stableHash(input) {
  const str = String(input || '');
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

export function canTransitionMatchState(fromState, toState) {
  const allowed = ALLOWED_MATCH_TRANSITIONS[fromState] || [];
  return allowed.includes(toState);
}

/**
 * Validates that no student belongs to two conflicting teams in the same tournament.
 */
export function detectDuplicateTeamStudents(teams = []) {
  const seen = new Map();
  const duplicates = [];
  for (const team of teams) {
    const roster = [...new Set([...(team.playingSquad || []), ...(team.substitutes || []), ...(team.memberIds || [])])];
    for (const sid of roster) {
      if (seen.has(sid) && seen.get(sid) !== team.id) {
        duplicates.push({
          studentId: sid,
          teamAId: seen.get(sid),
          teamBId: team.id,
        });
      } else {
        seen.set(sid, team.id);
      }
    }
  }
  return duplicates;
}

/**
 * Checks whether a substitution is valid between rounds (never during live/locked match).
 */
export function validateSubstitution(match, teamRoster, outgoingId, incomingId, settings = DEFAULT_TOURNAMENT_SETTINGS) {
  if (!settings.allowSubstitutionsBetweenRounds) {
    return { valid: false, reason: 'substitutions_disabled' };
  }
  if (!match || ['live', 'countdown', 'warm_up', 'submission_closed', 'finalizing', 'completed'].includes(match.state)) {
    return { valid: false, reason: 'roster_frozen_during_match' };
  }
  if (teamRoster?.locked) {
    return { valid: false, reason: 'roster_locked' };
  }
  const playing = teamRoster?.playingSquad || [];
  const subs = teamRoster?.substitutes || [];
  if (!playing.includes(outgoingId)) return { valid: false, reason: 'outgoing_not_in_squad' };
  if (!subs.includes(incomingId)) return { valid: false, reason: 'incoming_not_substitute' };
  return { valid: true, reason: 'ok' };
}

/**
 * Generates automatic balanced teams from a list of students/profiles using snake draft.
 */
export function buildBalancedTeams(students = [], teamCount = 2, prefix = 'Team') {
  const count = Math.max(2, Math.floor(num(teamCount, 2)));
  const sorted = [...students].sort((a, b) => num(b.avgNetWpm ?? b.wpm, 0) - num(a.avgNetWpm ?? a.wpm, 0));
  const palette = ['#2563eb', '#dc2626', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#4f46e5'];
  const teams = Array.from({ length: count }, (_, i) => ({
    id: `balanced_${i + 1}`,
    name: `${prefix} ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ''}`,
    color: palette[i % palette.length],
    memberIds: [],
    playingSquad: [],
    substitutes: [],
  }));

  sorted.forEach((student, idx) => {
    const round = Math.floor(idx / count);
    const pos = idx % count;
    const teamIdx = round % 2 === 0 ? pos : (count - 1 - pos);
    const sid = student.studentId || student.id;
    teams[teamIdx].memberIds.push(sid);
    teams[teamIdx].playingSquad.push(sid);
  });
  return teams;
}

function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

function addMinutesIso(baseIso, minutes) {
  const baseMs = Date.parse(baseIso);
  const start = Number.isFinite(baseMs) ? baseMs : Date.now();
  return new Date(start + minutes * 60000).toISOString();
}

/**
 * Generates fixtures & complete bracket dependencies for any supported tournament format.
 */
export function generateTournamentFixtures(teams = [], config = {}) {
  const cleanTeams = (Array.isArray(teams) ? teams : []).filter((t) => t && t.id);
  if (cleanTeams.length < 2) {
    return { rounds: [], fixtures: [], format: config.format || 'single_elimination', byeCount: 0 };
  }

  const format = config.format || 'single_elimination';
  const startDateIso = config.startDate ? `${String(config.startDate).slice(0, 10)}T09:00:00.000Z` : new Date().toISOString();
  const durationMinutes = Math.max(1, Math.ceil(num(config.duration, 300) / 60));
  const intervalMinutes = Math.max(5, num(config.matchIntervalMinutes, 30));
  const includeThirdPlace = Boolean(config.includeThirdPlace);
  const labName = config.venue || 'Main Computer Lab';
  const seriesLength = format === 'best_of_3' ? 3 : format === 'best_of_5' ? 5 : Math.max(1, Math.floor(num(config.seriesLength, 1)));

  let matchCounter = 1;
  const fixtures = [];
  const rounds = [];

  const pushFixture = (data) => {
    const numId = matchCounter++;
    const fixture = {
      id: `M${numId}`,
      matchNumber: numId,
      state: MATCH_STATES.SCHEDULED,
      venue: labName,
      duration: num(config.duration, 300),
      difficulty: config.difficulty || 'medium',
      language: config.language || 'english',
      keyboardLayout: config.keyboardLayout || 'qwerty',
      playingSquadSize: Math.max(1, Math.floor(num(config.playingSquadSize, 5))),
      teamAId: null,
      teamAName: null,
      teamBId: null,
      teamBName: null,
      teamADependency: null,
      teamBDependency: null,
      winnerTeamId: null,
      loserTeamId: null,
      isBye: false,
      bracketSide: 'winners',
      ...data,
    };
    fixtures.push(fixture);
    return fixture;
  };

  if (format === 'round_robin' || format === 'seasonal_championship') {
    const list = [...cleanTeams];
    if (list.length % 2 === 1) list.push({ id: '__BYE__', name: 'BYE', isBye: true });
    const n = list.length;
    const totalRounds = n - 1;
    let slotOffset = 0;

    for (let r = 0; r < totalRounds; r++) {
      const roundId = `R${r + 1}`;
      rounds.push({ id: roundId, name: `Round ${r + 1}`, order: r + 1, bracketSide: 'league' });
      for (let i = 0; i < n / 2; i++) {
        const home = list[i];
        const away = list[n - 1 - i];
        if (home.isBye || away.isBye) continue;
        const scheduledAt = addMinutesIso(startDateIso, slotOffset * (durationMinutes + intervalMinutes));
        pushFixture({
          roundId,
          roundName: `Round ${r + 1}`,
          roundOrder: r + 1,
          dayNumber: Math.floor(r / Math.max(1, num(config.matchesPerDay, 2))) + 1,
          scheduledAt,
          bracketSide: 'league',
          teamAId: home.id,
          teamAName: home.name,
          teamBId: away.id,
          teamBName: away.name,
        });
        slotOffset++;
      }
      // Rotate teams keeping index 0 fixed (circle method).
      const fixed = list[0];
      const rotating = list.slice(1);
      rotating.unshift(rotating.pop());
      list.splice(0, list.length, fixed, ...rotating);
    }

    return { rounds, fixtures, format, byeCount: cleanTeams.length % 2 };
  }

  if (format === 'best_of_3' || format === 'best_of_5' || format === 'custom_series') {
    const teamA = cleanTeams[0];
    const teamB = cleanTeams[1];
    rounds.push({ id: 'SERIES', name: `Best of ${seriesLength} Series`, order: 1, bracketSide: 'series' });
    for (let g = 1; g <= seriesLength; g++) {
      pushFixture({
        roundId: 'SERIES',
        roundName: `Game ${g} of ${seriesLength}`,
        roundOrder: g,
        dayNumber: 1,
        seriesGameNumber: g,
        seriesLength,
        bracketSide: 'series',
        scheduledAt: addMinutesIso(startDateIso, (g - 1) * (durationMinutes + intervalMinutes)),
        teamAId: teamA.id,
        teamAName: teamA.name,
        teamBId: teamB.id,
        teamBName: teamB.name,
      });
    }
    return { rounds, fixtures, format, byeCount: 0, seriesLength };
  }

  if (format === 'group_knockout') {
    const groupCount = cleanTeams.length >= 8 ? 2 : 1;
    const groups = Array.from({ length: groupCount }, () => []);
    cleanTeams.forEach((team, idx) => groups[idx % groupCount].push(team));

    let slotOffset = 0;
    groups.forEach((gTeams, gIdx) => {
      const label = `Group ${String.fromCharCode(65 + gIdx)}`;
      const rId = `G_${String.fromCharCode(65 + gIdx)}`;
      rounds.push({ id: rId, name: label, order: gIdx + 1, bracketSide: 'group' });
      for (let i = 0; i < gTeams.length; i++) {
        for (let j = i + 1; j < gTeams.length; j++) {
          pushFixture({
            roundId: rId,
            roundName: label,
            roundOrder: 1,
            groupLabel: label,
            dayNumber: 1,
            bracketSide: 'group',
            scheduledAt: addMinutesIso(startDateIso, slotOffset * (durationMinutes + intervalMinutes)),
            teamAId: gTeams[i].id,
            teamAName: gTeams[i].name,
            teamBId: gTeams[j].id,
            teamBName: gTeams[j].name,
          });
          slotOffset++;
        }
      }
    });

    if (groupCount === 2) {
      rounds.push({ id: 'KO_SF', name: 'Semifinals', order: groupCount + 1, bracketSide: 'knockout' });
      rounds.push({ id: 'KO_F', name: 'Grand Final', order: groupCount + 2, bracketSide: 'knockout' });
      const sf1 = pushFixture({
        roundId: 'KO_SF', roundName: 'Semifinal 1', roundOrder: 2, dayNumber: 2, bracketSide: 'knockout',
        scheduledAt: addMinutesIso(startDateIso, 1440),
        teamADependency: 'Group A #1', teamBDependency: 'Group B #2',
        teamAName: 'Group A #1', teamBName: 'Group B #2',
      });
      const sf2 = pushFixture({
        roundId: 'KO_SF', roundName: 'Semifinal 2', roundOrder: 2, dayNumber: 2, bracketSide: 'knockout',
        scheduledAt: addMinutesIso(startDateIso, 1440 + durationMinutes + intervalMinutes),
        teamADependency: 'Group B #1', teamBDependency: 'Group A #2',
        teamAName: 'Group B #1', teamBName: 'Group A #2',
      });
      pushFixture({
        roundId: 'KO_F', roundName: 'Grand Final', roundOrder: 3, dayNumber: 3, bracketSide: 'knockout',
        scheduledAt: addMinutesIso(startDateIso, 2880),
        teamADependency: `Winner ${sf1.id}`, teamBDependency: `Winner ${sf2.id}`,
        teamAName: `Winner ${sf1.id}`, teamBName: `Winner ${sf2.id}`,
        sourceMatchAId: sf1.id, sourceMatchBId: sf2.id,
        isGrandFinal: true,
      });
    } else {
      rounds.push({ id: 'KO_F', name: 'Grand Final', order: 2, bracketSide: 'knockout' });
      pushFixture({
        roundId: 'KO_F', roundName: 'Grand Final', roundOrder: 2, dayNumber: 2, bracketSide: 'knockout',
        scheduledAt: addMinutesIso(startDateIso, 1440),
        teamADependency: 'Group A #1', teamBDependency: 'Group A #2',
        teamAName: 'Group A #1', teamBName: 'Group A #2',
        isGrandFinal: true,
      });
    }

    return { rounds, fixtures, format, byeCount: 0 };
  }

  // Single Elimination & Double Elimination bracket builder
  const bracketSize = nextPowerOfTwo(cleanTeams.length);
  const byeCount = bracketSize - cleanTeams.length;
  const totalRounds = Math.log2(bracketSize);
  const seeded = [...cleanTeams];
  while (seeded.length < bracketSize) seeded.push({ id: '__BYE__', name: 'BYE', isBye: true });

  const roundMatches = [];
  for (let r = 1; r <= totalRounds; r++) {
    const label = r === totalRounds
      ? 'Grand Final'
      : r === totalRounds - 1
        ? 'Semifinals'
        : r === totalRounds - 2
          ? 'Quarterfinals'
          : `Round ${r}`;
    rounds.push({ id: `W_R${r}`, name: label, order: r, bracketSide: 'winners' });
    const countInRound = bracketSize / (2 ** r);
    const matchesHere = [];

    for (let m = 0; m < countInRound; m++) {
      if (r === 1) {
        const teamA = seeded[m];
        const teamB = seeded[bracketSize - 1 - m];
        const isBye = Boolean(teamA?.isBye || teamB?.isBye);
        const autoWinner = isBye ? (teamA.isBye ? teamB : teamA) : null;
        const fx = pushFixture({
          roundId: `W_R${r}`,
          roundName: label,
          roundOrder: r,
          dayNumber: r,
          bracketSide: 'winners',
          scheduledAt: addMinutesIso(startDateIso, m * (durationMinutes + intervalMinutes)),
          teamAId: teamA.isBye ? null : teamA.id,
          teamAName: teamA.isBye ? 'BYE' : teamA.name,
          teamBId: teamB.isBye ? null : teamB.id,
          teamBName: teamB.isBye ? 'BYE' : teamB.name,
          isBye,
          state: isBye ? MATCH_STATES.COMPLETED : MATCH_STATES.SCHEDULED,
          winnerTeamId: autoWinner?.id || null,
          winnerTeamName: autoWinner?.name || null,
        });
        matchesHere.push(fx);
      } else {
        const prevA = roundMatches[r - 2][m * 2];
        const prevB = roundMatches[r - 2][m * 2 + 1];
        const fx = pushFixture({
          roundId: `W_R${r}`,
          roundName: r === totalRounds ? 'Grand Final' : `${label} ${m + 1}`,
          roundOrder: r,
          dayNumber: r,
          bracketSide: 'winners',
          scheduledAt: addMinutesIso(startDateIso, (r - 1) * 1440 + m * (durationMinutes + intervalMinutes)),
          sourceMatchAId: prevA.id,
          sourceMatchBId: prevB.id,
          teamADependency: `Winner ${prevA.id}`,
          teamBDependency: `Winner ${prevB.id}`,
          teamAId: prevA.isBye ? prevA.winnerTeamId : null,
          teamAName: prevA.isBye ? prevA.winnerTeamName : `Winner ${prevA.id}`,
          teamBId: prevB.isBye ? prevB.winnerTeamId : null,
          teamBName: prevB.isBye ? prevB.winnerTeamName : `Winner ${prevB.id}`,
          isGrandFinal: r === totalRounds && format !== 'double_elimination',
        });
        matchesHere.push(fx);
      }
    }
    roundMatches.push(matchesHere);
  }

  // Optional 3rd-place playoff match
  if (includeThirdPlace && totalRounds >= 2) {
    const sfMatches = roundMatches[totalRounds - 2];
    if (sfMatches.length === 2) {
      rounds.push({ id: 'THIRD_PLACE', name: 'Third-Place Match', order: totalRounds, bracketSide: 'consolation' });
      pushFixture({
        roundId: 'THIRD_PLACE',
        roundName: 'Third-Place Match',
        roundOrder: totalRounds,
        dayNumber: totalRounds,
        bracketSide: 'consolation',
        scheduledAt: addMinutesIso(startDateIso, (totalRounds - 1) * 1440 - 60),
        sourceMatchAId: sfMatches[0].id,
        sourceMatchBId: sfMatches[1].id,
        sourceAUsesLoser: true,
        sourceBUsesLoser: true,
        teamADependency: `Loser ${sfMatches[0].id}`,
        teamBDependency: `Loser ${sfMatches[1].id}`,
        teamAName: `Loser ${sfMatches[0].id}`,
        teamBName: `Loser ${sfMatches[1].id}`,
        isThirdPlace: true,
      });
    }
  }

  // Double elimination adds losers bracket + true Grand Final
  if (format === 'double_elimination') {
    const r1 = roundMatches[0];
    const lbMatches = [];
    rounds.push({ id: 'L_R1', name: 'Losers Bracket', order: totalRounds + 1, bracketSide: 'losers' });
    for (let i = 0; i < r1.length; i += 2) {
      const mA = r1[i];
      const mB = r1[i + 1];
      if (!mB) break;
      const lb = pushFixture({
        roundId: 'L_R1',
        roundName: `Losers Match ${i / 2 + 1}`,
        roundOrder: totalRounds + 1,
        dayNumber: 2,
        bracketSide: 'losers',
        scheduledAt: addMinutesIso(startDateIso, 1440 + i * (durationMinutes + intervalMinutes)),
        sourceMatchAId: mA.id,
        sourceMatchBId: mB.id,
        sourceAUsesLoser: true,
        sourceBUsesLoser: true,
        teamADependency: `Loser ${mA.id}`,
        teamBDependency: `Loser ${mB.id}`,
        teamAName: `Loser ${mA.id}`,
        teamBName: `Loser ${mB.id}`,
      });
      lbMatches.push(lb);
    }

    const wbFinal = roundMatches[totalRounds - 1][0];
    const lbFinal = lbMatches[lbMatches.length - 1];
    if (wbFinal && lbFinal) {
      rounds.push({ id: 'GRAND_FINAL', name: 'Grand Final', order: totalRounds + 2, bracketSide: 'finals' });
      pushFixture({
        roundId: 'GRAND_FINAL',
        roundName: 'Grand Final',
        roundOrder: totalRounds + 2,
        dayNumber: totalRounds + 1,
        bracketSide: 'finals',
        scheduledAt: addMinutesIso(startDateIso, totalRounds * 1440),
        sourceMatchAId: wbFinal.id,
        sourceMatchBId: lbFinal.id,
        teamADependency: `Winner ${wbFinal.id}`,
        teamBDependency: `Winner ${lbFinal.id}`,
        teamAName: `Winner ${wbFinal.id}`,
        teamBName: `Winner ${lbFinal.id}`,
        isGrandFinal: true,
      });
    }
  }

  return { rounds, fixtures, format, byeCount };
}

/**
 * Advances a confirmed match result to any dependent downstream fixtures (idempotently).
 */
export function advanceBracketFixtures(fixtures, completedMatchId, winnerTeamId, winnerTeamName, loserTeamId = null, loserTeamName = null) {
  let updatedCount = 0;
  const nextFixtures = (Array.isArray(fixtures) ? fixtures : []).map((fx) => {
    const patch = { ...fx };
    let changed = false;

    if (fx.id === completedMatchId) {
      if (fx.winnerTeamId !== winnerTeamId || fx.state !== MATCH_STATES.COMPLETED) {
        patch.winnerTeamId = winnerTeamId;
        patch.winnerTeamName = winnerTeamName;
        patch.loserTeamId = loserTeamId;
        patch.loserTeamName = loserTeamName;
        patch.state = MATCH_STATES.COMPLETED;
        changed = true;
      }
    }

    if (fx.sourceMatchAId === completedMatchId) {
      const targetId = fx.sourceAUsesLoser ? loserTeamId : winnerTeamId;
      const targetName = fx.sourceAUsesLoser ? loserTeamName : winnerTeamName;
      if (targetId && fx.teamAId !== targetId) {
        patch.teamAId = targetId;
        patch.teamAName = targetName;
        changed = true;
      }
    }

    if (fx.sourceMatchBId === completedMatchId) {
      const targetId = fx.sourceBUsesLoser ? loserTeamId : winnerTeamId;
      const targetName = fx.sourceBUsesLoser ? loserTeamName : winnerTeamName;
      if (targetId && fx.teamBId !== targetId) {
        patch.teamBId = targetId;
        patch.teamBName = targetName;
        changed = true;
      }
    }

    if (changed) updatedCount++;
    return patch;
  });

  return { fixtures: nextFixtures, updatedCount };
}

/**
 * Analyzes paragraph complexity metrics for fair paragraph pairing.
 */
export function analyzeParagraphMetrics(text = '') {
  const clean = String(text || '').trim();
  const charCount = clean.length;
  const words = clean.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const avgWordLength = wordCount > 0 ? round2(words.reduce((s, w) => s + w.length, 0) / wordCount) : 0;
  const punctuationCount = (clean.match(/[.,;:!?'"()-]/g) || []).length;
  const numberCount = (clean.match(/\d/g) || []).length;
  const specialCount = (clean.match(/[^a-zA-Z0-9\s.,;:!?'"()-]/g) || []).length;
  const upperCount = (clean.match(/[A-Z]/g) || []).length;

  const denom = Math.max(1, charCount);
  const punctuationDensity = round2((punctuationCount / denom) * 100);
  const numberDensity = round2((numberCount / denom) * 100);
  const specialCharDensity = round2((specialCount / denom) * 100);
  const capitalizationComplexity = round2((upperCount / denom) * 100);

  const complexityScore = round1(
    avgWordLength * 8 +
    punctuationDensity * 4 +
    numberDensity * 5 +
    specialCharDensity * 6 +
    capitalizationComplexity * 2,
  );

  return {
    charCount,
    wordCount,
    avgWordLength,
    punctuationDensity,
    numberDensity,
    specialCharDensity,
    capitalizationComplexity,
    complexityScore,
  };
}

/**
 * Ensures a paragraph is long enough for high-speed typists during match duration.
 */
function ensureMinimumLength(text, minChars) {
  let out = String(text || '').trim();
  if (!out) return '';
  while (out.length < minChars) {
    out = `${out} ${String(text || '').trim()}`;
  }
  return out;
}

/**
 * Fair Paragraph Pairing Algorithm:
 * - Same team NEVER gets duplicate paragraphs.
 * - Competing teams share the exact same balanced paragraph pool (Slot i on Team A === Slot i on Team B).
 */
export function assignFairParagraphPool({
  matchId,
  teams = [],
  paragraphBank = [],
  duration = 300,
  language = 'english',
  keyboardLayout = 'qwerty',
  difficulty = 'medium',
  difficultyTolerance = 25,
  usedParagraphHashes = [],
}) {
  const squadSize = Math.max(1, ...teams.map((t) => (t.playingSquad || []).length));
  // Estimate 110 WPM peak * 5 chars/word * minutes so fast typists never finish prematurely.
  const minChars = Math.max(300, Math.ceil((duration / 60) * 110 * 5));
  const usedSet = new Set(usedParagraphHashes);

  const candidates = (Array.isArray(paragraphBank) ? paragraphBank : [])
    .map((item, index) => {
      const text = typeof item === 'string' ? item : item?.text;
      if (!text || String(text).trim().length < 80) return null;
      const extended = ensureMinimumLength(text, minChars);
      const metrics = analyzeParagraphMetrics(extended);
      const hash = stableHash(`${language}:${keyboardLayout}:${extended}`);
      return {
        sourceId: item?.id || `bank_${index}`,
        text: extended,
        metrics,
        difficulty: item?.difficulty || difficulty,
        language: item?.language || language,
        keyboardLayout: item?.keyboardLayout || keyboardLayout,
        contentHash: hash,
      };
    })
    .filter(Boolean);

  // Deduplicate by content hash and prefer fresh paragraphs matching difficulty.
  const unique = [];
  const seenHashes = new Set();
  for (const c of candidates) {
    if (seenHashes.has(c.contentHash)) continue;
    seenHashes.add(c.contentHash);
    unique.push(c);
  }

  const fresh = unique.filter((c) => !usedSet.has(c.contentHash));
  const basePool = fresh.length >= squadSize ? fresh : unique;

  if (basePool.length < squadSize) {
    throw new Error(`Not enough unique paragraphs available (${basePool.length}/${squadSize}). Add more paragraphs to the bank.`);
  }

  // Pick a balanced cluster closest in complexityScore within tolerance.
  const sorted = [...basePool].sort((a, b) => a.metrics.complexityScore - b.metrics.complexityScore);
  let chosen = sorted.slice(0, squadSize);
  let bestSpread = Infinity;

  for (let i = 0; i <= sorted.length - squadSize; i++) {
    const windowSlice = sorted.slice(i, i + squadSize);
    const spread = windowSlice[windowSlice.length - 1].metrics.complexityScore - windowSlice[0].metrics.complexityScore;
    if (spread < bestSpread) {
      bestSpread = spread;
      chosen = windowSlice;
    }
  }

  const withinTolerance = bestSpread <= Math.max(1, num(difficultyTolerance, 25));

  const pool = chosen.map((p, slotIndex) => ({
    slotIndex,
    paragraphId: `${matchId}__P${slotIndex + 1}`,
    contentHash: p.contentHash,
    version: 1,
    text: p.text,
    metrics: p.metrics,
    difficulty: p.difficulty,
    language: p.language,
    keyboardLayout: p.keyboardLayout,
  }));

  // Map Slot i of EVERY team to pool[i] so teams face identical difficulty while teammates differ.
  const assignments = [];
  for (const team of teams) {
    const squad = team.playingSquad || [];
    squad.forEach((studentId, slotIndex) => {
      const assigned = pool[slotIndex % pool.length];
      assignments.push({
        id: `${matchId}__${team.id}__${studentId}`,
        assignmentId: `${matchId}_${team.id}_S${slotIndex + 1}_${assigned.contentHash.slice(0, 6)}`,
        matchId,
        teamId: team.id,
        studentId,
        slotIndex,
        paragraphId: assigned.paragraphId,
        contentHash: assigned.contentHash,
        version: assigned.version,
        text: assigned.text,
        metrics: assigned.metrics,
      });
    });
  }

  return {
    pool,
    assignments,
    complexitySpread: round1(bestSpread),
    withinTolerance,
  };
}

/**
 * Computes combined team score using totalCorrect / totalAttempted accuracy (never average of %).
 */
export function calculateTeamScore(attempts = [], options = {}) {
  const scoringMethod = options.scoringMethod || 'combined_net_wpm';
  const expectedSlots = Math.max(1, Math.floor(num(options.expectedSquadSize, attempts.length || 1)));
  const normalizeUnequal = Boolean(options.normalizeUnequalSquads);

  const valid = (Array.isArray(attempts) ? attempts : []).filter((a) => a && !a.disqualified);
  const totalNetWpm = valid.reduce((s, a) => s + Math.max(0, num(a.wpm ?? a.netWpm, 0)), 0);
  const totalCorrectChars = valid.reduce((s, a) => s + Math.max(0, num(a.correctChars, 0)), 0);
  const totalAttemptedChars = valid.reduce((s, a) => s + Math.max(0, num(a.totalTyped ?? a.attemptedChars, 0)), 0);
  const totalIncorrectChars = Math.max(0, totalAttemptedChars - totalCorrectChars);
  const completedCount = valid.filter((a) => a.finished === true || a.completed === true).length;

  const avgNetWpm = expectedSlots > 0 ? round1(totalNetWpm / expectedSlots) : 0;
  const combinedNetWpm = round1(totalNetWpm);
  const teamAccuracy = totalAttemptedChars > 0 ? round1((totalCorrectChars / totalAttemptedChars) * 100) : 0;
  const errorRate = totalAttemptedChars > 0 ? round1((totalIncorrectChars / totalAttemptedChars) * 100) : 0;

  let primaryScore = combinedNetWpm;
  if (scoringMethod === 'total_correct_chars') primaryScore = totalCorrectChars;
  else if (scoringMethod === 'average_net_wpm') primaryScore = avgNetWpm;
  else if (scoringMethod === 'accuracy_adjusted') primaryScore = round1(combinedNetWpm * (teamAccuracy / 100));
  else if (scoringMethod === 'normalized_weighted') primaryScore = round1((avgNetWpm * 0.7) + (teamAccuracy * 0.3));
  else if (normalizeUnequal) primaryScore = avgNetWpm;

  return {
    primaryScore,
    combinedNetWpm,
    averageNetWpm: avgNetWpm,
    totalCorrectChars,
    totalAttemptedChars,
    totalIncorrectChars,
    teamAccuracy,
    errorRate,
    expectedSlots,
    submittedCount: valid.length,
    completedCount,
    completionRate: round1((completedCount / expectedSlots) * 100),
  };
}

/**
 * Decides match winner using frozen scoring formula + predefined tie-breaker cascade.
 */
export function decideMatchWinner(teamAResult, teamBResult, teamAId, teamBId) {
  if (teamAResult.primaryScore !== teamBResult.primaryScore) {
    const aWins = teamAResult.primaryScore > teamBResult.primaryScore;
    return {
      winnerTeamId: aWins ? teamAId : teamBId,
      loserTeamId: aWins ? teamBId : teamAId,
      isDraw: false,
      tieBreakerUsed: false,
      decisionReason: 'higher_team_score',
      scoreDiff: round1(Math.abs(teamAResult.primaryScore - teamBResult.primaryScore)),
    };
  }
  if (teamAResult.teamAccuracy !== teamBResult.teamAccuracy) {
    const aWins = teamAResult.teamAccuracy > teamBResult.teamAccuracy;
    return {
      winnerTeamId: aWins ? teamAId : teamBId,
      loserTeamId: aWins ? teamBId : teamAId,
      isDraw: false,
      tieBreakerUsed: true,
      decisionReason: 'tie_breaker_higher_team_accuracy',
      scoreDiff: 0,
    };
  }
  if (teamAResult.totalCorrectChars !== teamBResult.totalCorrectChars) {
    const aWins = teamAResult.totalCorrectChars > teamBResult.totalCorrectChars;
    return {
      winnerTeamId: aWins ? teamAId : teamBId,
      loserTeamId: aWins ? teamBId : teamAId,
      isDraw: false,
      tieBreakerUsed: true,
      decisionReason: 'tie_breaker_more_correct_chars',
      scoreDiff: 0,
    };
  }
  if (teamAResult.errorRate !== teamBResult.errorRate) {
    const aWins = teamAResult.errorRate < teamBResult.errorRate;
    return {
      winnerTeamId: aWins ? teamAId : teamBId,
      loserTeamId: aWins ? teamBId : teamAId,
      isDraw: false,
      tieBreakerUsed: true,
      decisionReason: 'tie_breaker_lower_error_rate',
      scoreDiff: 0,
    };
  }
  return {
    winnerTeamId: null,
    loserTeamId: null,
    isDraw: true,
    tieBreakerUsed: true,
    decisionReason: 'tie_breaker_match_required',
    scoreDiff: 0,
  };
}

/**
 * Calculates league / group-stage points table with head-to-head tie-breaking.
 */
export function calculateTournamentStandings(teams = [], completedMatches = [], settings = DEFAULT_TOURNAMENT_SETTINGS, qualifyTopN = 2) {
  const ptsWin = num(settings.pointsWin, 3);
  const ptsDraw = num(settings.pointsDraw, 1);
  const ptsLoss = num(settings.pointsLoss, 0);

  const table = new Map();
  for (const t of teams) {
    table.set(t.id, {
      teamId: t.id,
      teamName: t.name,
      color: t.color || '#2563eb',
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      points: 0,
      scoreFor: 0,
      scoreAgainst: 0,
      scoreDiff: 0,
      accuracySum: 0,
      avgAccuracy: 0,
      recentForm: [],
    });
  }

  for (const m of completedMatches) {
    if (m.state !== MATCH_STATES.COMPLETED || m.isBye) continue;
    const rowA = table.get(m.teamAId);
    const rowB = table.get(m.teamBId);
    if (!rowA || !rowB) continue;

    const scoreA = num(m.teamAScore, 0);
    const scoreB = num(m.teamBScore, 0);
    rowA.played++;
    rowB.played++;
    rowA.scoreFor = round1(rowA.scoreFor + scoreA);
    rowA.scoreAgainst = round1(rowA.scoreAgainst + scoreB);
    rowB.scoreFor = round1(rowB.scoreFor + scoreB);
    rowB.scoreAgainst = round1(rowB.scoreAgainst + scoreA);
    rowA.accuracySum += num(m.teamAAccuracy, 0);
    rowB.accuracySum += num(m.teamBAccuracy, 0);

    if (m.isDraw || (!m.winnerTeamId && scoreA === scoreB)) {
      rowA.draws++;
      rowB.draws++;
      rowA.points += ptsDraw;
      rowB.points += ptsDraw;
      rowA.recentForm.push('D');
      rowB.recentForm.push('D');
    } else if (m.winnerTeamId === m.teamAId) {
      rowA.wins++;
      rowB.losses++;
      rowA.points += ptsWin;
      rowB.points += ptsLoss;
      rowA.recentForm.push('W');
      rowB.recentForm.push('L');
    } else if (m.winnerTeamId === m.teamBId) {
      rowB.wins++;
      rowA.losses++;
      rowB.points += ptsWin;
      rowA.points += ptsLoss;
      rowB.recentForm.push('W');
      rowA.recentForm.push('L');
    }
  }

  const rows = [...table.values()].map((r) => ({
    ...r,
    scoreDiff: round1(r.scoreFor - r.scoreAgainst),
    avgAccuracy: r.played > 0 ? round1(r.accuracySum / r.played) : 0,
    recentForm: r.recentForm.slice(-5),
  }));

  rows.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    // Head-to-head check
    const h2h = completedMatches.find(
      (m) => m.state === MATCH_STATES.COMPLETED &&
        ((m.teamAId === a.teamId && m.teamBId === b.teamId) || (m.teamAId === b.teamId && m.teamBId === a.teamId)),
    );
    if (h2h?.winnerTeamId === a.teamId) return -1;
    if (h2h?.winnerTeamId === b.teamId) return 1;
    if (b.scoreDiff !== a.scoreDiff) return b.scoreDiff - a.scoreDiff;
    if (b.scoreFor !== a.scoreFor) return b.scoreFor - a.scoreFor;
    return b.avgAccuracy - a.avgAccuracy;
  });

  return rows.map((r, i) => ({
    ...r,
    position: i + 1,
    qualificationStatus: i < qualifyTopN ? 'Qualified' : 'Contending',
  }));
}

/**
 * Detects overlapping team schedules, rest-period violations, and lab capacity conflicts.
 */
export function detectScheduleConflicts(fixtures = [], settings = DEFAULT_TOURNAMENT_SETTINGS) {
  const conflicts = [];
  const restMs = Math.max(0, num(settings.restPeriodMinutes, 20)) * 60000;
  const active = fixtures.filter((f) => f && f.state !== MATCH_STATES.CANCELLED && f.scheduledAt && !f.isBye);

  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      const aStart = Date.parse(a.scheduledAt);
      const bStart = Date.parse(b.scheduledAt);
      if (!Number.isFinite(aStart) || !Number.isFinite(bStart)) continue;
      const aEnd = aStart + num(a.duration, 300) * 1000;
      const bEnd = bStart + num(b.duration, 300) * 1000;

      const sharedTeams = [a.teamAId, a.teamBId].filter((id) => id && (id === b.teamAId || id === b.teamBId));
      if (sharedTeams.length > 0) {
        const overlaps = aStart < bEnd && bStart < aEnd;
        const violatesRest = !overlaps && Math.min(Math.abs(aStart - bEnd), Math.abs(bStart - aEnd)) < restMs;
        if (overlaps) {
          conflicts.push({ type: 'team_overlap', matchA: a.id, matchB: b.id, teamIds: sharedTeams });
        } else if (violatesRest) {
          conflicts.push({ type: 'rest_period_violation', matchA: a.id, matchB: b.id, teamIds: sharedTeams });
        }
      }
    }
  }
  return conflicts;
}

/**
 * Computes individual awards from verified match attempts without replacing the team championship.
 */
export function calculateTournamentAwards(attempts = [], teams = [], championTeamId = null, runnerUpTeamId = null, thirdPlaceTeamId = null) {
  const teamMap = new Map(teams.map((t) => [t.id, t]));
  const byPlayer = new Map();

  for (const a of attempts) {
    if (!a || a.disqualified) continue;
    const key = a.studentId;
    if (!key) continue;
    const entry = byPlayer.get(key) || {
      studentId: key,
      studentName: a.studentName || key,
      teamId: a.teamId || '',
      teamName: teamMap.get(a.teamId)?.name || '',
      wpms: [],
      accs: [],
      correctSum: 0,
    };
    entry.wpms.push(num(a.wpm ?? a.netWpm, 0));
    entry.accs.push(num(a.accuracy, 0));
    entry.correctSum += num(a.correctChars, 0);
    byPlayer.set(key, entry);
  }

  const players = [...byPlayer.values()].map((p) => {
    const avgWpm = round1(p.wpms.reduce((s, v) => s + v, 0) / p.wpms.length);
    const avgAcc = round1(p.accs.reduce((s, v) => s + v, 0) / p.accs.length);
    const variance = p.wpms.reduce((s, v) => s + ((v - avgWpm) ** 2), 0) / p.wpms.length;
    const consistency = p.wpms.length >= 2 ? round1(Math.max(0, 100 - (Math.sqrt(variance) / Math.max(1, avgWpm)) * 100)) : 75;
    const improvement = p.wpms.length >= 2 ? round1(p.wpms[p.wpms.length - 1] - p.wpms[0]) : 0;
    return { ...p, avgWpm, avgAcc, consistency, improvement };
  });

  const pick = (sorter) => [...players].sort(sorter)[0] || null;
  return {
    champion: teamMap.get(championTeamId) || null,
    runnerUp: teamMap.get(runnerUpTeamId) || null,
    thirdPlace: teamMap.get(thirdPlaceTeamId) || null,
    individual: {
      mvp: pick((a, b) => (b.avgWpm * b.avgAcc) - (a.avgWpm * a.avgAcc)),
      highestAccuracy: pick((a, b) => b.avgAcc - a.avgAcc || b.avgWpm - a.avgWpm),
      mostImproved: pick((a, b) => b.improvement - a.improvement || b.avgWpm - a.avgWpm),
      bestConsistency: pick((a, b) => b.consistency - a.consistency || b.avgWpm - a.avgWpm),
      bestTeamContribution: pick((a, b) => b.correctSum - a.correctSum),
    },
  };
}

/**
 * Generates formula-injection-safe CSV string for tournament results export.
 */
export function exportTournamentResultsCsv(matches = []) {
  const headers = ['Match', 'Round', 'Team A', 'Team A Score', 'Team A Acc%', 'Team B', 'Team B Score', 'Team B Acc%', 'Winner', 'Reason', 'Status'];
  const escape = (raw) => {
    const str = String(raw ?? '');
    const safe = /^[\s=+@-]/.test(str) ? `'${str}` : str;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const lines = [headers.join(',')];
  for (const m of matches) {
    lines.push([
      m.id,
      m.roundName || '',
      m.teamAName || '',
      m.teamAScore ?? '',
      m.teamAAccuracy ?? '',
      m.teamBName || '',
      m.teamBScore ?? '',
      m.teamBAccuracy ?? '',
      m.winnerTeamName || (m.isDraw ? 'Draw' : ''),
      m.decisionReason || '',
      m.state || '',
    ].map(escape).join(','));
  }
  return lines.join('\r\n');
}
