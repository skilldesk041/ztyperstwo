import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_MATCHMAKING_SETTINGS,
  buildDefaultGroups,
  buildEncouragingStudentSummary,
  calculateMatchCompatibility,
  calculateStudentProfile,
  computeDryRunDiff,
  evaluateMembershipTransition,
  filterCompatibleResults,
  generateCompetitorMatches,
  normalizeTrackKey,
  resolveTargetGroup,
} from '../smartGroupsEngine.js';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const isoDaysAgo = (days) => new Date(NOW - days * 86400000).toISOString();

function makeResult(wpm, accuracy = 95, overrides = {}) {
  return {
    wpm,
    accuracy,
    duration: 60,
    difficulty: 'medium',
    language: 'english',
    keyboardLayout: 'qwerty',
    verified: true,
    completed: true,
    completedAt: isoDaysAgo(1),
    ...overrides,
  };
}

test('New student with no typing history stays provisional and unclassified', () => {
  const groups = buildDefaultGroups('inst1', 'english');
  const profile = calculateStudentProfile([], DEFAULT_MATCHMAKING_SETTINGS, {
    studentId: 's_new',
    studentName: 'New Student',
    trackKey: 'english',
    nowMs: NOW,
  });
  assert.equal(profile.isProvisional, true);
  assert.equal(profile.eligibleCount, 0);
  const target = resolveTargetGroup(profile, groups, DEFAULT_MATCHMAKING_SETTINGS);
  assert.equal(target?.isProvisional, true);
  const summary = buildEncouragingStudentSummary(profile, null, groups, DEFAULT_MATCHMAKING_SETTINGS);
  assert.match(summary.message, /verified tests/i);
});

test('Automatic initial group assignment classifies eligible verified student', () => {
  const groups = buildDefaultGroups('inst1', 'english');
  const results = [
    makeResult(30, 96, { completedAt: isoDaysAgo(1) }),
    makeResult(31, 95, { completedAt: isoDaysAgo(2) }),
    makeResult(29, 97, { completedAt: isoDaysAgo(3) }),
  ];
  const profile = calculateStudentProfile(results, DEFAULT_MATCHMAKING_SETTINGS, {
    studentId: 's1',
    studentName: 'Aarav',
    trackKey: 'english',
    nowMs: NOW,
  });
  assert.equal(profile.isProvisional, false);
  const target = resolveTargetGroup(profile, groups, DEFAULT_MATCHMAKING_SETTINGS);
  assert.equal(target?.name, 'Intermediate Typers');
  const decision = evaluateMembershipTransition(null, target, profile, DEFAULT_MATCHMAKING_SETTINGS, {
    groups,
    nowMs: NOW,
  });
  assert.equal(decision.shouldChange, true);
  assert.equal(decision.changeType, 'initial');
});

test('Consistent improvement promotes student after threshold and cooldown', () => {
  const groups = buildDefaultGroups('inst1', 'english');
  const intermediate = groups.find((g) => g.slug === 'intermediate');
  const advanced = groups.find((g) => g.slug === 'advanced');
  const results = [
    makeResult(38, 97, { completedAt: isoDaysAgo(0.1) }),
    makeResult(39, 96, { completedAt: isoDaysAgo(0.5) }),
    makeResult(37, 96, { completedAt: isoDaysAgo(1) }),
    makeResult(36, 95, { completedAt: isoDaysAgo(2) }),
  ];
  const profile = calculateStudentProfile(results, DEFAULT_MATCHMAKING_SETTINGS, {
    studentId: 's2',
    trackKey: 'english',
    nowMs: NOW,
  });
  const decision = evaluateMembershipTransition(
    { groupId: intermediate.id, lastMovedAt: isoDaysAgo(5) },
    advanced,
    profile,
    DEFAULT_MATCHMAKING_SETTINGS,
    { groups, nowMs: NOW },
  );
  assert.equal(decision.shouldChange, true);
  assert.equal(decision.changeType, 'promotion');
});

test('Temporary poor performance does NOT trigger premature reassignment', () => {
  const groups = buildDefaultGroups('inst1', 'english');
  const advanced = groups.find((g) => g.slug === 'advanced');
  const intermediate = groups.find((g) => g.slug === 'intermediate');
  // 1 bad run followed by strong runs
  const results = [
    makeResult(28, 90, { completedAt: isoDaysAgo(0.1) }),
    makeResult(38, 96, { completedAt: isoDaysAgo(1) }),
    makeResult(39, 97, { completedAt: isoDaysAgo(2) }),
  ];
  const profile = calculateStudentProfile(results, DEFAULT_MATCHMAKING_SETTINGS, {
    studentId: 's3',
    trackKey: 'english',
    nowMs: NOW,
  });
  const decision = evaluateMembershipTransition(
    { groupId: advanced.id, lastMovedAt: isoDaysAgo(10) },
    intermediate,
    profile,
    DEFAULT_MATCHMAKING_SETTINGS,
    { groups, nowMs: NOW },
  );
  assert.equal(decision.shouldChange, false);
  assert.equal(decision.reason, 'temporary_dip_protected');
});

test('Sustained lower performance triggers reassignment after threshold', () => {
  const groups = buildDefaultGroups('inst1', 'english');
  const advanced = groups.find((g) => g.slug === 'advanced');
  const intermediate = groups.find((g) => g.slug === 'intermediate');
  const results = [
    makeResult(29, 92, { completedAt: isoDaysAgo(0.1) }),
    makeResult(30, 91, { completedAt: isoDaysAgo(1) }),
    makeResult(28, 93, { completedAt: isoDaysAgo(2) }),
  ];
  const profile = calculateStudentProfile(results, DEFAULT_MATCHMAKING_SETTINGS, {
    studentId: 's4',
    trackKey: 'english',
    nowMs: NOW,
  });
  const decision = evaluateMembershipTransition(
    { groupId: advanced.id, lastMovedAt: isoDaysAgo(10) },
    intermediate,
    profile,
    DEFAULT_MATCHMAKING_SETTINGS,
    { groups, nowMs: NOW },
  );
  assert.equal(decision.shouldChange, true);
  assert.equal(decision.changeType, 'reassignment');
});

test('Active competition and manual/temporary locks block automatic reassignment', () => {
  const groups = buildDefaultGroups('inst1', 'english');
  const intermediate = groups.find((g) => g.slug === 'intermediate');
  const advanced = groups.find((g) => g.slug === 'advanced');
  const results = [makeResult(42), makeResult(43), makeResult(44)];
  const profile = calculateStudentProfile(results, DEFAULT_MATCHMAKING_SETTINGS, {
    studentId: 's5',
    trackKey: 'english',
    nowMs: NOW,
  });

  const activeBlock = evaluateMembershipTransition(
    { groupId: intermediate.id, lastMovedAt: isoDaysAgo(10) },
    advanced,
    profile,
    DEFAULT_MATCHMAKING_SETTINGS,
    { groups, nowMs: NOW, hasActiveCompetition: true },
  );
  assert.equal(activeBlock.shouldChange, false);
  assert.equal(activeBlock.reason, 'active_competition_lock');

  const manualBlock = evaluateMembershipTransition(
    { groupId: intermediate.id, manualLock: true, lastMovedAt: isoDaysAgo(10) },
    advanced,
    profile,
    DEFAULT_MATCHMAKING_SETTINGS,
    { groups, nowMs: NOW },
  );
  assert.equal(manualBlock.shouldChange, false);
  assert.equal(manualBlock.reason, 'manual_lock');

  const tempBlock = evaluateMembershipTransition(
    { groupId: intermediate.id, lockedUntil: new Date(NOW + 86400000).toISOString(), lastMovedAt: isoDaysAgo(10) },
    advanced,
    profile,
    DEFAULT_MATCHMAKING_SETTINGS,
    { groups, nowMs: NOW },
  );
  assert.equal(tempBlock.shouldChange, false);
  assert.equal(tempBlock.reason, 'temporary_lock');
});

test('Equal-skill matching avoids duplicates and returns empty array when no opponent fits', () => {
  const p = (id, wpm, acc, trackKey = 'english') => ({
    studentId: id,
    studentName: id,
    trackKey,
    avgNetWpm: wpm,
    avgAccuracy: acc,
    consistency: 90,
    skillScore: wpm + acc * 0.3,
    isProvisional: false,
    isInactive: false,
  });

  const pairs = generateCompetitorMatches(
    [p('a', 32, 95), p('b', 34, 94), p('c', 33, 96), p('d', 70, 99)],
    DEFAULT_MATCHMAKING_SETTINGS,
    { mode: '1v1', trackKey: 'english' },
  );
  assert.equal(pairs.length, 1);
  assert.equal(new Set(pairs[0].participantIds).size, 2);

  // Far apart WPM => zero fake matches
  const none = generateCompetitorMatches(
    [p('x', 15, 90), p('y', 65, 99)],
    DEFAULT_MATCHMAKING_SETTINGS,
    { mode: '1v1', trackKey: 'english' },
  );
  assert.equal(none.length, 0);

  // 2v2 balanced snake draft
  const teams = generateCompetitorMatches(
    [p('t1', 35, 96), p('t2', 34, 95), p('t3', 33, 94), p('t4', 32, 94)],
    DEFAULT_MATCHMAKING_SETTINGS,
    { mode: '2v2', trackKey: 'english' },
  );
  assert.equal(teams.length, 1);
  assert.equal(teams[0].teams.length, 2);
  assert.equal(new Set(teams[0].participantIds).size, 4);
});

test('English and Hindi keyboard layouts stay strictly separated', () => {
  assert.equal(normalizeTrackKey('english', 'qwerty'), 'english');
  assert.equal(normalizeTrackKey('hindi', 'inscript'), 'hindi_inscript');
  assert.equal(normalizeTrackKey('hindi', 'remington'), 'hindi_remington');
  assert.equal(normalizeTrackKey('hindi', 'krutidev'), 'hindi_krutidev');
  assert.equal(normalizeTrackKey('hindi', 'mangal'), 'hindi_mangal');

  const compat = calculateMatchCompatibility(
    { studentId: 'a', trackKey: 'english', avgNetWpm: 30, avgAccuracy: 95 },
    { studentId: 'b', trackKey: 'hindi_krutidev', avgNetWpm: 30, avgAccuracy: 95 },
    DEFAULT_MATCHMAKING_SETTINGS,
  );
  assert.equal(compat.compatible, false);
  assert.deepEqual(compat.reasons, ['different_track']);

  const mixedResults = [
    makeResult(40, 95, { language: 'english', difficulty: 'easy', duration: 60 }),
    makeResult(25, 95, { language: 'hindi', keyboardLayout: 'krutidev', difficulty: 'hard', duration: 300 }),
  ];
  const compatible = filterCompatibleResults(mixedResults, { language: 'hindi', keyboardLayout: 'krutidev', difficulty: 'hard', duration: 300 });
  assert.equal(compatible.length, 1);
  assert.equal(compatible[0].wpm, 25);
});

test('Dry-run preview accurately reports initial, promotion, and blocked moves', () => {
  const groups = buildDefaultGroups('inst1', 'english');
  const intermediate = groups.find((g) => g.slug === 'intermediate');
  const profiles = [
    { studentId: 'new1', studentName: 'New1', trackKey: 'english', avgNetWpm: 20, avgAccuracy: 95, eligibleCount: 4, isProvisional: false, skillScore: 55, recentSamples: [{ wpm: 20 }, { wpm: 20 }, { wpm: 20 }] },
    { studentId: 'up1', studentName: 'Up1', trackKey: 'english', avgNetWpm: 39, avgAccuracy: 96, eligibleCount: 5, isProvisional: false, skillScore: 72, recentSamples: [{ wpm: 39 }, { wpm: 38 }, { wpm: 38 }] },
    { studentId: 'lock1', studentName: 'Lock1', trackKey: 'english', avgNetWpm: 45, avgAccuracy: 97, eligibleCount: 5, isProvisional: false, skillScore: 78, recentSamples: [{ wpm: 45 }, { wpm: 45 }, { wpm: 45 }] },
  ];
  const memberships = new Map([
    ['up1__english', { groupId: intermediate.id, lastMovedAt: isoDaysAgo(5) }],
    ['lock1__english', { groupId: intermediate.id, manualLock: true, lastMovedAt: isoDaysAgo(5) }],
  ]);

  const diff = computeDryRunDiff(profiles, memberships, groups, DEFAULT_MATCHMAKING_SETTINGS, { nowMs: NOW });
  assert.equal(diff.initial.length, 1);
  assert.equal(diff.promotions.length, 1);
  assert.equal(diff.blocked.length, 1);
});

test('Encouraging student summary never shames lower tiers and tracks next level', () => {
  const groups = buildDefaultGroups('inst1', 'english');
  const foundation = groups.find((g) => g.slug === 'foundation');
  const summary = buildEncouragingStudentSummary(
    { trackKey: 'english', avgNetWpm: 12, eligibleCount: 5, isProvisional: false },
    { groupId: foundation.id },
    groups,
    DEFAULT_MATCHMAKING_SETTINGS,
  );
  assert.equal(summary.nextGroupName, 'Developing Typers');
  assert.ok(summary.progressPercent >= 0 && summary.progressPercent <= 100);
  assert.doesNotMatch(summary.message, /fail|bad|worst|weak|slow/i);
});
