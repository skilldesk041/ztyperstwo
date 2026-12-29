import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_TOURNAMENT_SETTINGS,
  MATCH_STATES,
  advanceBracketFixtures,
  assignFairParagraphPool,
  buildBalancedTeams,
  calculateTeamScore,
  calculateTournamentAwards,
  calculateTournamentStandings,
  canTransitionMatchState,
  decideMatchWinner,
  detectDuplicateTeamStudents,
  detectScheduleConflicts,
  exportTournamentResultsCsv,
  generateTournamentFixtures,
  validateSubstitution,
} from '../tournamentEngine.js';

const makeTeams = (count) => Array.from({ length: count }, (_, i) => ({
  id: `T${i + 1}`,
  name: `Team ${String.fromCharCode(65 + i)}`,
  color: '#2563eb',
  playingSquad: Array.from({ length: 5 }, (__, p) => `T${i + 1}_P${p + 1}`),
  substitutes: [`T${i + 1}_S1`],
  memberIds: Array.from({ length: 5 }, (__, p) => `T${i + 1}_P${p + 1}`),
}));

const BANK = [
  'Technology transforms daily communication, education, and software development across schools worldwide with reliable keyboard precision and speed.',
  'Collaborative teamwork empowers students to practice consistently, share constructive strategies, and reach stronger results during timed matches.',
  'Structured typing drills improve finger placement, rhythm, error awareness, and overall reading flow across extended paragraphs and essays.',
  'Balanced competition formats create exciting tournaments where every participant contributes directly toward their squad victory and ranking.',
  'Dedicated practice builds confidence under pressure while careful accuracy prevents costly mistakes during decisive championship finals.',
  'Effective preparation includes warming up hands, checking posture, maintaining steady breathing, and focusing cleanly on upcoming words.',
];

test('8-team single elimination bracket generates QF, SF, Grand Final, 3rd place and advances idempotently', () => {
  const { fixtures, rounds, byeCount } = generateTournamentFixtures(makeTeams(8), {
    format: 'single_elimination',
    includeThirdPlace: true,
    startDate: '2026-12-30',
  });
  assert.equal(byeCount, 0);
  assert.equal(rounds.length, 4);
  assert.equal(fixtures.length, 8); // 4 QF + 2 SF + 1 Final + 1 3rd Place

  const afterM1 = advanceBracketFixtures(fixtures, 'M1', 'T1', 'Team A', 'T8', 'Team H');
  const sf1 = afterM1.fixtures.find((f) => f.sourceMatchAId === 'M1');
  assert.equal(sf1.teamAId, 'T1');

  // Duplicate finalization request must be completely idempotent.
  const duplicate = advanceBracketFixtures(afterM1.fixtures, 'M1', 'T1', 'Team A', 'T8', 'Team H');
  assert.equal(duplicate.updatedCount, 0);
});

test('6-team knockout allocates 2 transparent byes and auto-advances winners', () => {
  const { fixtures, byeCount } = generateTournamentFixtures(makeTeams(6), {
    format: 'single_elimination',
    startDate: '2026-12-30',
  });
  assert.equal(byeCount, 2);
  const byes = fixtures.filter((f) => f.isBye);
  assert.equal(byes.length, 2);
  assert.ok(byes.every((b) => b.state === MATCH_STATES.COMPLETED && b.winnerTeamId));
});

test('Double elimination, round robin, group+knockout, and best-of-3 fixtures generate properly', () => {
  const dbl = generateTournamentFixtures(makeTeams(4), { format: 'double_elimination' });
  assert.ok(dbl.fixtures.some((f) => f.bracketSide === 'losers'));
  assert.ok(dbl.fixtures.some((f) => f.isGrandFinal));

  const rr = generateTournamentFixtures(makeTeams(4), { format: 'round_robin' });
  assert.equal(rr.fixtures.length, 6);

  const gk = generateTournamentFixtures(makeTeams(8), { format: 'group_knockout' });
  assert.ok(gk.fixtures.some((f) => f.bracketSide === 'group'));
  assert.ok(gk.fixtures.some((f) => f.bracketSide === 'knockout'));

  const bo3 = generateTournamentFixtures(makeTeams(2), { format: 'best_of_3' });
  assert.equal(bo3.fixtures.length, 3);
});

test('Fair 5v5 paragraph pairing gives unique paragraphs inside each team and identical pool across teams', () => {
  const teams = makeTeams(2);
  const { pool, assignments } = assignFairParagraphPool({
    matchId: 'M1',
    teams,
    paragraphBank: BANK,
    duration: 180,
  });
  assert.equal(pool.length, 5);
  assert.equal(assignments.length, 10);

  const teamA = assignments.filter((a) => a.teamId === 'T1');
  const teamB = assignments.filter((a) => a.teamId === 'T2');

  // Unique within Team A & within Team B
  assert.equal(new Set(teamA.map((a) => a.contentHash)).size, 5);
  assert.equal(new Set(teamB.map((a) => a.contentHash)).size, 5);

  // Corresponding slots across Team A and Team B match identically
  for (let slot = 0; slot < 5; slot++) {
    const a = teamA.find((x) => x.slotIndex === slot);
    const b = teamB.find((x) => x.slotIndex === slot);
    assert.equal(a.contentHash, b.contentHash);
    assert.ok(a.text.length >= 180 / 60 * 110 * 5);
  }
});

test('Team accuracy uses totalCorrect / totalAttempted (never average of %) and tie-breakers cascade properly', () => {
  const teamA = calculateTeamScore([
    { wpm: 40, correctChars: 200, totalTyped: 200, finished: true },
    { wpm: 40, correctChars: 50, totalTyped: 100, finished: true },
  ], { expectedSquadSize: 2 });
  // (200 + 50) / (200 + 100) = 250/300 = 83.3% (NOT average of 100% and 50% = 75%!)
  assert.equal(teamA.teamAccuracy, 83.3);
  assert.equal(teamA.combinedNetWpm, 80);

  const teamB = calculateTeamScore([
    { wpm: 40, correctChars: 260, totalTyped: 300, finished: true },
    { wpm: 40, correctChars: 0, totalTyped: 0, finished: true },
  ], { expectedSquadSize: 2 });
  const dec = decideMatchWinner(teamA, teamB, 'TA', 'TB');
  assert.equal(dec.tieBreakerUsed, true);
  assert.equal(dec.winnerTeamId, 'TB');
  assert.equal(dec.decisionReason, 'tie_breaker_higher_team_accuracy');

  // Exact tie requires tie-breaker match
  const exactTie = decideMatchWinner(teamA, teamA, 'TA', 'TB');
  assert.equal(exactTie.isDraw, true);
  assert.equal(exactTie.decisionReason, 'tie_breaker_match_required');
});

test('Strict match state machine rejects illegal jumps and blocks edits during live matches', () => {
  assert.equal(canTransitionMatchState(MATCH_STATES.SCHEDULED, MATCH_STATES.CHECK_IN_OPEN), true);
  assert.equal(canTransitionMatchState(MATCH_STATES.SCHEDULED, MATCH_STATES.LIVE), false);
  assert.equal(canTransitionMatchState(MATCH_STATES.COMPLETED, MATCH_STATES.LIVE), false);
});

test('Roster duplicate check, locking, substitutions, balanced teams, and schedule conflict detection work', () => {
  const dup = detectDuplicateTeamStudents([
    { id: 'TA', playingSquad: ['S1', 'S2'] },
    { id: 'TB', playingSquad: ['S2', 'S3'] },
  ]);
  assert.equal(dup.length, 1);

  assert.equal(
    validateSubstitution({ state: MATCH_STATES.LIVE }, { playingSquad: ['S1'], substitutes: ['SUB1'] }, 'S1', 'SUB1').valid,
    false,
  );
  assert.equal(
    validateSubstitution({ state: MATCH_STATES.SCHEDULED }, { locked: true, playingSquad: ['S1'], substitutes: ['SUB1'] }, 'S1', 'SUB1').valid,
    false,
  );
  assert.equal(
    validateSubstitution({ state: MATCH_STATES.SCHEDULED }, { locked: false, playingSquad: ['S1'], substitutes: ['SUB1'] }, 'S1', 'SUB1').valid,
    true,
  );

  const balanced = buildBalancedTeams([
    { id: '1', avgNetWpm: 60 },
    { id: '2', avgNetWpm: 50 },
    { id: '3', avgNetWpm: 40 },
    { id: '4', avgNetWpm: 30 },
  ], 2);
  assert.deepEqual(balanced[0].playingSquad, ['1', '4']);
  assert.deepEqual(balanced[1].playingSquad, ['2', '3']);

  const conflicts = detectScheduleConflicts([
    { id: 'M1', teamAId: 'TA', teamBId: 'TB', scheduledAt: '2026-12-30T10:00:00Z', duration: 600, state: 'scheduled' },
    { id: 'M2', teamAId: 'TA', teamBId: 'TC', scheduledAt: '2026-12-30T10:05:00Z', duration: 600, state: 'scheduled' },
  ], DEFAULT_TOURNAMENT_SETTINGS);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].type, 'team_overlap');
});

test('Standings, awards, and formula-safe CSV export work accurately', () => {
  const teams = makeTeams(2);
  const standings = calculateTournamentStandings(teams, [
    { state: MATCH_STATES.COMPLETED, teamAId: 'T1', teamBId: 'T2', teamAScore: 200, teamBScore: 180, teamAAccuracy: 96, teamBAccuracy: 94, winnerTeamId: 'T1' },
  ], DEFAULT_TOURNAMENT_SETTINGS, 1);
  assert.equal(standings[0].teamId, 'T1');
  assert.equal(standings[0].points, 3);
  assert.equal(standings[0].qualificationStatus, 'Qualified');

  const awards = calculateTournamentAwards([
    { studentId: 'P1', studentName: 'Riya', teamId: 'T1', wpm: 55, accuracy: 98, correctChars: 1200 },
    { studentId: 'P2', studentName: 'Aman', teamId: 'T2', wpm: 42, accuracy: 92, correctChars: 950 },
  ], teams, 'T1', 'T2');
  assert.equal(awards.champion.id, 'T1');
  assert.equal(awards.individual.mvp.studentName, 'Riya');

  const csv = exportTournamentResultsCsv([{ id: 'M1', teamAName: '=EVIL', teamBName: 'Team B', state: 'completed' }]);
  assert.match(csv, /"'=EVIL"/);
});
