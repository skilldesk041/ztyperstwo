import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from './firebase';
import { PARAGRAPH_LIBRARY } from '../constants/theme';
import {
  DEFAULT_TOURNAMENT_SETTINGS,
  MATCH_STATES,
  advanceBracketFixtures,
  assignFairParagraphPool,
  calculateTeamScore,
  calculateTournamentAwards,
  calculateTournamentStandings,
  canTransitionMatchState,
  decideMatchWinner,
  detectDuplicateTeamStudents,
  generateTournamentFixtures,
} from './tournamentEngine';

const USE_FUNCTIONS = import.meta.env.MODE === 'emulator' ||
  import.meta.env.VITE_ENABLE_TOURNAMENT_FUNCTIONS === 'true';

function requireInst(instituteId) {
  if (!instituteId) throw new Error('Institute ID is required.');
  return String(instituteId);
}

/**
 * Loads institute-scoped tournaments plus base students, batches, and smart groups.
 */
export async function fetchTournamentWorkspace(instituteId) {
  const instId = requireInst(instituteId);
  const [tSnap, studentsSnap, batchesSnap, groupsSnap, profilesSnap, membershipsSnap] = await Promise.all([
    getDocs(query(collection(db, 'tournaments'), where('instituteId', '==', instId), limit(100))),
    getDocs(query(collection(db, 'students'), where('instituteId', '==', instId))),
    getDocs(query(collection(db, 'batches'), where('instituteId', '==', instId))),
    getDocs(query(collection(db, 'smartGroups'), where('instituteId', '==', instId))),
    getDocs(query(collection(db, 'performanceProfiles'), where('instituteId', '==', instId))),
    getDocs(query(collection(db, 'groupMemberships'), where('instituteId', '==', instId))),
  ]);

  return {
    tournaments: tSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    students: studentsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    batches: batchesSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    smartGroups: groupsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    profiles: profilesSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    memberships: membershipsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
  };
}

/**
 * Loads all data for a single selected tournament.
 */
export async function fetchTournamentBundle(tournamentId) {
  if (!tournamentId) return null;
  const [tSnap, teamsSnap, matchesSnap, resultsSnap, attemptsSnap, standingsSnap, awardsSnap, logsSnap, assignmentsSnap] = await Promise.all([
    getDoc(doc(db, 'tournaments', tournamentId)),
    getDocs(query(collection(db, 'tournamentTeams'), where('tournamentId', '==', tournamentId))),
    getDocs(query(collection(db, 'tournamentMatches'), where('tournamentId', '==', tournamentId))),
    getDocs(query(collection(db, 'teamResults'), where('tournamentId', '==', tournamentId))),
    getDocs(query(collection(db, 'matchAttempts'), where('tournamentId', '==', tournamentId))),
    getDocs(query(collection(db, 'tournamentStandings'), where('tournamentId', '==', tournamentId))),
    getDoc(doc(db, 'tournamentAwards', tournamentId)),
    getDocs(query(collection(db, 'tournamentAuditLogs'), where('tournamentId', '==', tournamentId), limit(150))),
    getDocs(query(collection(db, 'paragraphAssignments'), where('tournamentId', '==', tournamentId))),
  ]);

  if (!tSnap.exists()) return null;
  return {
    tournament: { id: tSnap.id, ...tSnap.data() },
    teams: teamsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    matches: matchesSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.roundOrder ?? 0) - (b.roundOrder ?? 0) || (a.matchNumber ?? 0) - (b.matchNumber ?? 0)),
    results: resultsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    attempts: attemptsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    standings: standingsSnap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.position ?? 99) - (b.position ?? 99)),
    awards: awardsSnap.exists() ? awardsSnap.data() : null,
    auditLogs: logsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || ''))),
    paragraphAssignments: assignmentsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
  };
}

/**
 * Creates or publishes a full tournament with teams, rounds, fixtures, and initial standings.
 */
export async function saveTournament({ instituteId, draft, teams = [], actorUid = 'admin', publish = false }) {
  const instId = requireInst(instituteId);
  const duplicates = detectDuplicateTeamStudents(teams);
  if (duplicates.length > 0) {
    throw new Error(`Duplicate student detected across teams: ${duplicates[0].studentId}. Remove conflicts before saving.`);
  }

  const nowIso = new Date().toISOString();
  const tRef = draft.id ? doc(db, 'tournaments', draft.id) : doc(collection(db, 'tournaments'));
  const tournamentId = tRef.id;

  const normalizedTeams = teams.map((t, idx) => ({
    ...t,
    id: t.id || `T${idx + 1}_${tournamentId.slice(0, 6)}`,
    tournamentId,
    instituteId: instId,
    playingSquad: [...new Set(t.playingSquad || t.memberIds || [])].slice(0, Math.max(1, Number(draft.playingSquadSize) || 5)),
    substitutes: [...new Set(t.substitutes || [])].slice(0, Math.max(0, Number(draft.substituteLimit) || 2)),
    memberIds: [...new Set([...(t.memberIds || []), ...(t.playingSquad || []), ...(t.substitutes || [])])],
    locked: Boolean(publish),
    updatedAt: nowIso,
    createdAt: t.createdAt || nowIso,
  }));

  const generated = generateTournamentFixtures(normalizedTeams, {
    format: draft.format || 'single_elimination',
    startDate: draft.startDate,
    duration: Number(draft.duration) || 300,
    matchIntervalMinutes: Number(draft.matchIntervalMinutes) || 30,
    matchesPerDay: Number(draft.matchesPerDay) || 4,
    includeThirdPlace: Boolean(draft.includeThirdPlace),
    venue: draft.venue || 'Main Computer Lab',
    difficulty: draft.difficulty || 'medium',
    language: draft.language || 'english',
    keyboardLayout: draft.keyboardLayout || 'qwerty',
    playingSquadSize: Number(draft.playingSquadSize) || 5,
    seriesLength: Number(draft.seriesLength) || 3,
  });

  const tournamentDoc = {
    id: tournamentId,
    instituteId: instId,
    name: String(draft.name || 'Untitled Tournament').trim(),
    description: String(draft.description || ''),
    bannerUrl: String(draft.bannerUrl || ''),
    startDate: draft.startDate || nowIso.slice(0, 10),
    endDate: draft.endDate || draft.startDate || nowIso.slice(0, 10),
    registrationDeadline: draft.registrationDeadline || null,
    rules: String(draft.rules || ''),
    organizer: String(draft.organizer || 'Z Typers Institute'),
    visibility: draft.visibility === 'private' ? 'private' : 'public',
    language: draft.language || 'english',
    keyboardLayout: draft.keyboardLayout || 'qwerty',
    difficulty: draft.difficulty || 'medium',
    eligibility: String(draft.eligibility || 'all'),
    format: draft.format || 'single_elimination',
    scoringMethod: draft.scoringMethod || 'combined_net_wpm',
    playingSquadSize: Math.max(1, Number(draft.playingSquadSize) || 5),
    substituteLimit: Math.max(0, Number(draft.substituteLimit) || 2),
    duration: Math.max(30, Number(draft.duration) || 300),
    warmUpDuration: Math.max(0, Number(draft.warmUpDuration) || 30),
    readyCheckDuration: Math.max(0, Number(draft.readyCheckDuration) || 60),
    minAccuracy: Math.max(0, Math.min(100, Number(draft.minAccuracy) || 70)),
    pointsWin: Number(draft.pointsWin ?? DEFAULT_TOURNAMENT_SETTINGS.pointsWin),
    pointsDraw: Number(draft.pointsDraw ?? DEFAULT_TOURNAMENT_SETTINGS.pointsDraw),
    pointsLoss: Number(draft.pointsLoss ?? DEFAULT_TOURNAMENT_SETTINGS.pointsLoss),
    autoAdvance: draft.autoAdvance !== false,
    manualResultApproval: Boolean(draft.manualResultApproval),
    allowSubstitutionsBetweenRounds: draft.allowSubstitutionsBetweenRounds !== false,
    normalizeUnequalSquads: Boolean(draft.normalizeUnequalSquads),
    includeThirdPlace: Boolean(draft.includeThirdPlace),
    venue: draft.venue || 'Main Computer Lab',
    matchIntervalMinutes: Number(draft.matchIntervalMinutes) || 30,
    matchesPerDay: Number(draft.matchesPerDay) || 4,
    status: publish ? 'published' : 'draft',
    teamCount: normalizedTeams.length,
    fixtureCount: generated.fixtures.length,
    byeCount: generated.byeCount || 0,
    scoringFrozen: Boolean(publish),
    createdBy: actorUid,
    createdAt: draft.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const batch = writeBatch(db);
  batch.set(tRef, tournamentDoc, { merge: true });
  for (const team of normalizedTeams) {
    batch.set(doc(db, 'tournamentTeams', team.id), team, { merge: true });
  }
  for (const r of generated.rounds) {
    batch.set(doc(db, 'tournamentRounds', `${tournamentId}__${r.id}`), {
      ...r,
      tournamentId,
      instituteId: instId,
    }, { merge: true });
  }
  for (const fx of generated.fixtures) {
    batch.set(doc(db, 'tournamentMatches', `${tournamentId}__${fx.id}`), {
      ...fx,
      matchId: fx.id,
      tournamentId,
      instituteId: instId,
      createdAt: nowIso,
      updatedAt: nowIso,
    }, { merge: true });
  }

  batch.set(doc(collection(db, 'tournamentAuditLogs')), {
    instituteId: instId,
    tournamentId,
    action: publish ? 'TOURNAMENT_PUBLISHED' : 'TOURNAMENT_DRAFT_SAVED',
    actorUid,
    timestamp: nowIso,
    createdAt: serverTimestamp(),
  });

  await batch.commit();
  return { tournament: tournamentDoc, teams: normalizedTeams, fixtures: generated.fixtures, rounds: generated.rounds };
}

export async function updateTournamentRecord(tournamentId, patch, actorUid = 'admin', instituteId = '') {
  const nowIso = new Date().toISOString();
  await updateDoc(doc(db, 'tournaments', tournamentId), { ...patch, updatedAt: nowIso });
  if (instituteId) {
    await setDoc(doc(collection(db, 'tournamentAuditLogs')), {
      instituteId,
      tournamentId,
      action: 'TOURNAMENT_UPDATED',
      actorUid,
      timestamp: nowIso,
      createdAt: serverTimestamp(),
    });
  }
}

export async function saveTournamentTeam(tournamentId, instituteId, team) {
  const instId = requireInst(instituteId);
  const nowIso = new Date().toISOString();
  const teamId = team.id || `T_${Date.now().toString(36)}`;
  const record = {
    ...team,
    id: teamId,
    tournamentId,
    instituteId: instId,
    playingSquad: [...new Set(team.playingSquad || [])],
    substitutes: [...new Set(team.substitutes || [])],
    memberIds: [...new Set([...(team.memberIds || []), ...(team.playingSquad || []), ...(team.substitutes || [])])],
    updatedAt: nowIso,
    createdAt: team.createdAt || nowIso,
  };
  await setDoc(doc(db, 'tournamentTeams', teamId), record, { merge: true });
  return record;
}

export async function toggleTeamRosterLock(teamId, locked) {
  await updateDoc(doc(db, 'tournamentTeams', teamId), { locked: Boolean(locked), updatedAt: new Date().toISOString() });
}

/**
 * Generates and stores immutable fair paragraph assignments for a match.
 */
export async function assignParagraphsToMatch({ tournament, match, teams = [], usedHashes = [], actorUid = 'admin' }) {
  const teamA = teams.find((t) => t.id === match.teamAId);
  const teamB = teams.find((t) => t.id === match.teamBId);
  if (!teamA || !teamB) throw new Error('Both teams must be set before assigning paragraphs.');

  const bank = PARAGRAPH_LIBRARY.filter((p) => !match.difficulty || p.difficulty === match.difficulty);
  const effectiveBank = bank.length >= Math.max(teamA.playingSquad.length, teamB.playingSquad.length)
    ? bank
    : PARAGRAPH_LIBRARY;

  const { pool, assignments, complexitySpread, withinTolerance } = assignFairParagraphPool({
    matchId: match.matchId || match.id,
    teams: [teamA, teamB],
    paragraphBank: effectiveBank,
    duration: Number(match.duration) || Number(tournament.duration) || 300,
    language: match.language || tournament.language || 'english',
    keyboardLayout: match.keyboardLayout || tournament.keyboardLayout || 'qwerty',
    difficulty: match.difficulty || tournament.difficulty || 'medium',
    difficultyTolerance: Number(tournament.difficultyTolerance) || 25,
    usedParagraphHashes: usedHashes,
  });

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.set(doc(db, 'paragraphPools', `${tournament.id}__${match.matchId || match.id}`), {
    tournamentId: tournament.id,
    instituteId: tournament.instituteId,
    matchId: match.matchId || match.id,
    pool,
    complexitySpread,
    withinTolerance,
    createdBy: actorUid,
    createdAt: nowIso,
  });

  for (const a of assignments) {
    batch.set(doc(db, 'paragraphAssignments', `${tournament.id}__${a.id}`), {
      ...a,
      tournamentId: tournament.id,
      instituteId: tournament.instituteId,
      assignedAt: nowIso,
    });
  }

  batch.update(doc(db, 'tournamentMatches', `${tournament.id}__${match.matchId || match.id}`), {
    paragraphPoolAssigned: true,
    paragraphCount: pool.length,
    complexitySpread,
    updatedAt: nowIso,
  });

  await batch.commit();
  return { pool, assignments, complexitySpread, withinTolerance };
}

/**
 * Transitions a match along the strict server-compatible state machine.
 */
export async function changeMatchState({ tournamentId, instituteId, match, nextState, reason = '', actorUid = 'admin' }) {
  const mId = match.matchId || match.id;
  if (USE_FUNCTIONS) {
    const fn = httpsCallable(functions, 'transitionTournamentMatchState');
    await fn({ tournamentId, matchId: mId, nextState, reason });
    return;
  }

  if (!canTransitionMatchState(match.state, nextState)) {
    throw new Error(`Invalid transition: ${match.state} → ${nextState}`);
  }
  const nowIso = new Date().toISOString();
  const patch = { state: nextState, updatedAt: nowIso };
  if (nextState === MATCH_STATES.LIVE && !match.startedAt) {
    const duration = Number(match.duration) || 300;
    patch.startedAt = nowIso;
    patch.endsAt = new Date(Date.now() + duration * 1000).toISOString();
    patch.rosterFrozen = true;
  }
  if (nextState === MATCH_STATES.SUBMISSION_CLOSED) patch.closedAt = nowIso;

  await updateDoc(doc(db, 'tournamentMatches', `${tournamentId}__${mId}`), patch);
  await setDoc(doc(collection(db, 'tournamentAuditLogs')), {
    instituteId,
    tournamentId,
    matchId: mId,
    action: 'MATCH_STATE_TRANSITION',
    fromState: match.state,
    toState: nextState,
    reason,
    actorUid,
    timestamp: nowIso,
    createdAt: serverTimestamp(),
  });
}

/**
 * Reschedules a match date/time/venue with audit logging.
 */
export async function rescheduleMatch({ tournamentId, instituteId, matchId, scheduledAt, venue, reason = 'rescheduled', actorUid = 'admin' }) {
  const nowIso = new Date().toISOString();
  await updateDoc(doc(db, 'tournamentMatches', `${tournamentId}__${matchId}`), {
    scheduledAt,
    venue,
    state: MATCH_STATES.SCHEDULED,
    updatedAt: nowIso,
  });
  await setDoc(doc(collection(db, 'tournamentAuditLogs')), {
    instituteId,
    tournamentId,
    matchId,
    action: 'MATCH_RESCHEDULED',
    scheduledAt,
    venue,
    reason,
    actorUid,
    timestamp: nowIso,
    createdAt: serverTimestamp(),
  });
}

/**
 * Idempotently finalizes a match, calculates combined team scores + tie-breakers,
 * advances bracket winners, and refreshes league standings.
 */
export async function finalizeMatchAndAdvance({ tournament, match, teams = [], allMatches = [], actorUid = 'admin' }) {
  const mId = match.matchId || match.id;
  if (USE_FUNCTIONS) {
    const fn = httpsCallable(functions, 'finalizeTournamentMatch');
    const res = await fn({ tournamentId: tournament.id, matchId: mId });
    return res.data;
  }

  const resRef = doc(db, 'teamResults', `${tournament.id}__${mId}`);
  const mRef = doc(db, 'tournamentMatches', `${tournament.id}__${mId}`);
  const attemptsSnap = await getDocs(
    query(collection(db, 'matchAttempts'), where('tournamentId', '==', tournament.id), where('matchId', '==', mId)),
  );
  const attempts = attemptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const teamAAttempts = attempts.filter((a) => a.teamId === match.teamAId);
  const teamBAttempts = attempts.filter((a) => a.teamId === match.teamBId);

  const scoringOpts = {
    scoringMethod: tournament.scoringMethod || 'combined_net_wpm',
    expectedSquadSize: Number(match.playingSquadSize) || Math.max(teamAAttempts.length, teamBAttempts.length, 1),
    normalizeUnequalSquads: Boolean(tournament.normalizeUnequalSquads),
  };
  const teamAResult = calculateTeamScore(teamAAttempts, scoringOpts);
  const teamBResult = calculateTeamScore(teamBAttempts, scoringOpts);
  const decision = decideMatchWinner(teamAResult, teamBResult, match.teamAId, match.teamBId);
  const winnerTeamName = decision.winnerTeamId === match.teamAId ? match.teamAName : decision.winnerTeamId === match.teamBId ? match.teamBName : null;
  const loserTeamName = decision.loserTeamId === match.teamAId ? match.teamAName : decision.loserTeamId === match.teamBId ? match.teamBName : null;
  const nowIso = new Date().toISOString();

  await runTransaction(db, async (tx) => {
    const existing = await tx.get(resRef);
    if (existing.exists()) return; // Idempotent guard
    tx.set(resRef, {
      id: `${tournament.id}__${mId}`,
      instituteId: tournament.instituteId,
      tournamentId: tournament.id,
      matchId: mId,
      roundName: match.roundName || '',
      teamAId: match.teamAId,
      teamAName: match.teamAName,
      teamAResult,
      teamBId: match.teamBId,
      teamBName: match.teamBName,
      teamBResult,
      ...decision,
      winnerTeamName,
      loserTeamName,
      verifiedAt: nowIso,
      verifiedBy: actorUid,
      finalizedAt: serverTimestamp(),
    });
    tx.update(mRef, {
      state: MATCH_STATES.COMPLETED,
      teamAScore: teamAResult.primaryScore,
      teamAAccuracy: teamAResult.teamAccuracy,
      teamBScore: teamBResult.primaryScore,
      teamBAccuracy: teamBResult.teamAccuracy,
      winnerTeamId: decision.winnerTeamId,
      winnerTeamName,
      loserTeamId: decision.loserTeamId,
      loserTeamName,
      isDraw: decision.isDraw,
      tieBreakerUsed: decision.tieBreakerUsed,
      decisionReason: decision.decisionReason,
      scoreDiff: decision.scoreDiff,
      finalizedAt: nowIso,
      updatedAt: nowIso,
    });
    tx.set(doc(collection(db, 'tournamentAuditLogs')), {
      instituteId: tournament.instituteId,
      tournamentId: tournament.id,
      matchId: mId,
      action: 'MATCH_FINALIZED',
      winnerTeamId: decision.winnerTeamId,
      decisionReason: decision.decisionReason,
      actorUid,
      timestamp: nowIso,
      createdAt: serverTimestamp(),
    });
  });

  // Advance dependent bracket slots & refresh league standings
  const updatedLocal = advanceBracketFixtures(
    allMatches.map((m) => ({ ...m, id: m.matchId || m.id })),
    mId,
    decision.winnerTeamId,
    winnerTeamName,
    decision.loserTeamId,
    loserTeamName,
  );

  const batch = writeBatch(db);
  if (tournament.autoAdvance !== false && decision.winnerTeamId) {
    for (const fx of updatedLocal.fixtures) {
      if (fx.sourceMatchAId === mId || fx.sourceMatchBId === mId) {
        batch.update(doc(db, 'tournamentMatches', `${tournament.id}__${fx.id}`), {
          teamAId: fx.teamAId,
          teamAName: fx.teamAName,
          teamBId: fx.teamBId,
          teamBName: fx.teamBName,
          updatedAt: nowIso,
        });
      }
    }
  }

  const standings = calculateTournamentStandings(teams, updatedLocal.fixtures, tournament, 2);
  for (const row of standings) {
    batch.set(doc(db, 'tournamentStandings', `${tournament.id}__${row.teamId}`), {
      ...row,
      tournamentId: tournament.id,
      instituteId: tournament.instituteId,
      updatedAt: nowIso,
    }, { merge: true });
  }
  await batch.commit();
  return { success: true, decision, winnerTeamName, teamAResult, teamBResult, standings };
}

/**
 * Publishes final champion, podium, and individual awards atomically.
 */
export async function declareTournamentChampion({ tournament, teams = [], attempts = [], championTeamId, runnerUpTeamId = null, thirdPlaceTeamId = null, actorUid = 'admin' }) {
  const nowIso = new Date().toISOString();
  const awards = calculateTournamentAwards(attempts, teams, championTeamId, runnerUpTeamId, thirdPlaceTeamId);
  const batch = writeBatch(db);
  batch.set(doc(db, 'tournamentAwards', tournament.id), {
    ...awards,
    tournamentId: tournament.id,
    instituteId: tournament.instituteId,
    publishedAt: nowIso,
    publishedBy: actorUid,
  });
  batch.update(doc(db, 'tournaments', tournament.id), {
    status: 'completed',
    championTeamId,
    championTeamName: awards.champion?.name || null,
    runnerUpTeamId,
    thirdPlaceTeamId,
    completedAt: nowIso,
    updatedAt: nowIso,
  });
  batch.set(doc(collection(db, 'tournamentAuditLogs')), {
    instituteId: tournament.instituteId,
    tournamentId: tournament.id,
    action: 'CHAMPION_DECLARED',
    championTeamId,
    actorUid,
    timestamp: nowIso,
    createdAt: serverTimestamp(),
  });
  await batch.commit();
  return awards;
}

/**
 * Advances top qualified teams from group stage into knockout bracket matches.
 */
export async function pushQualifiedTeamsToKnockout({ tournament, matches = [], standings = [], actorUid = 'admin' }) {
  const nowIso = new Date().toISOString();
  const sfMatches = matches.filter((m) => m.bracketSide === 'knockout' && (m.teamADependency?.includes('Group') || m.teamBDependency?.includes('Group')));
  if (sfMatches.length === 0 || standings.length < 2) {
    throw new Error('No knockout placeholders or insufficient standings to advance.');
  }
  const batch = writeBatch(db);
  sfMatches.forEach((fx) => {
    const patch = { updatedAt: nowIso };
    if (fx.teamADependency === 'Group A #1' && standings[0]) { patch.teamAId = standings[0].teamId; patch.teamAName = standings[0].teamName; }
    if (fx.teamBDependency === 'Group A #2' && standings[1]) { patch.teamBId = standings[1].teamId; patch.teamBName = standings[1].teamName; }
    if (fx.teamBDependency === 'Group B #2' && standings[3]) { patch.teamBId = standings[3].teamId; patch.teamBName = standings[3].teamName; }
    if (fx.teamADependency === 'Group B #1' && standings[2]) { patch.teamAId = standings[2].teamId; patch.teamAName = standings[2].teamName; }
    batch.update(doc(db, 'tournamentMatches', `${tournament.id}__${fx.matchId || fx.id}`), patch);
  });
  batch.set(doc(collection(db, 'tournamentAuditLogs')), {
    instituteId: tournament.instituteId,
    tournamentId: tournament.id,
    action: 'QUALIFIED_TEAMS_ADVANCED',
    actorUid,
    timestamp: nowIso,
    createdAt: serverTimestamp(),
  });
  await batch.commit();
}

/**
 * Records an audited admin dispute / score correction note without silently mutating downstream history.
 */
export async function logDisputeResolution({ tournamentId, instituteId, matchId, resolutionNote, adjustedTeamAScore = null, adjustedTeamBScore = null, actorUid = 'admin' }) {
  const nowIso = new Date().toISOString();
  const mRef = doc(db, 'tournamentMatches', `${tournamentId}__${matchId}`);
  const patch = { updatedAt: nowIso, disputeNote: resolutionNote, disputeResolvedAt: nowIso };
  if (adjustedTeamAScore != null) patch.teamAScore = Number(adjustedTeamAScore);
  if (adjustedTeamBScore != null) patch.teamBScore = Number(adjustedTeamBScore);
  await updateDoc(mRef, patch);
  await setDoc(doc(collection(db, 'tournamentAuditLogs')), {
    instituteId,
    tournamentId,
    matchId,
    action: 'DISPUTE_RESOLVED',
    resolutionNote,
    actorUid,
    timestamp: nowIso,
    createdAt: serverTimestamp(),
  });
}
