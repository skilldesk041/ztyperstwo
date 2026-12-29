/**
 * Z Typers — Smart Competitor Groups & Dynamic Matchmaking Engine
 * Pure, deterministic calculations shared between Cloud Functions and client previews.
 * Never mutates input arrays or objects.
 */

export const LANGUAGE_TRACKS = [
  { key: 'english', label: 'English', language: 'english', layout: 'qwerty' },
  { key: 'hindi_inscript', label: 'Hindi (Inscript)', language: 'hindi', layout: 'inscript' },
  { key: 'hindi_remington', label: 'Hindi (Remington / Gail)', language: 'hindi', layout: 'remington' },
  { key: 'hindi_krutidev', label: 'Hindi (Kruti Dev)', language: 'hindi', layout: 'krutidev' },
  { key: 'hindi_mangal', label: 'Hindi (Mangal)', language: 'hindi', layout: 'mangal' },
];

export const DEFAULT_GROUP_DEFINITIONS = [
  { slug: 'foundation', name: 'Foundation Typers', minWpm: 0, maxWpm: 14.99, order: 1, color: '#64748b', description: 'Building keyboard confidence and steady rhythm.' },
  { slug: 'developing', name: 'Developing Typers', minWpm: 15, maxWpm: 24.99, order: 2, color: '#0284c7', description: 'Developing reliable accuracy and growing speed.' },
  { slug: 'intermediate', name: 'Intermediate Typers', minWpm: 25, maxWpm: 34.99, order: 3, color: '#16a34a', description: 'Balanced typists ready for competitive rounds.' },
  { slug: 'advanced', name: 'Advanced Typers', minWpm: 35, maxWpm: 44.99, order: 4, color: '#d97706', description: 'Consistent speed and strong error control.' },
  { slug: 'expert', name: 'Expert Typers', minWpm: 45, maxWpm: 59.99, order: 5, color: '#7c3aed', description: 'High-velocity competitors with sharp precision.' },
  { slug: 'elite', name: 'Elite Typers', minWpm: 60, maxWpm: null, order: 6, color: '#db2777', description: 'Top-tier speed specialists and championship contenders.' },
];

export const PROVISIONAL_GROUP_SLUG = 'provisional';

export const DEFAULT_MATCHMAKING_SETTINGS = {
  autoGroupingEnabled: true,
  weights: {
    speed: 50,
    accuracy: 30,
    consistency: 15,
    competition: 5,
  },
  windowSize: 10,
  minEligibleTests: 3,
  minAccuracy: 70,
  promotionConsecutiveTests: 3,
  reassignmentConsecutiveTests: 3,
  promotionMarginWpm: 0.5,
  reassignmentMarginWpm: 1.5,
  cooldownHours: 24,
  matchWpmTolerance: 5,
  matchAccuracyTolerance: 5,
  minCompetitionSize: 2,
  maxCompetitionSize: 30,
  autoMatchFrequencyHours: 6,
  inactiveDays: 30,
  allowStudentCompetitorSuggestions: true,
};

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round1(value) {
  return Math.round(toNumber(value, 0) * 10) / 10;
}

function round2(value) {
  return Math.round(toNumber(value, 0) * 100) / 100;
}

export function toMillis(value) {
  if (value == null) return NaN;
  if (typeof value === 'object' && typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value === 'object' && typeof value.toDate === 'function') return value.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string') return Date.parse(value);
  return NaN;
}

/**
 * Normalizes language + keyboard layout into an isolated track key.
 */
export function normalizeTrackKey(language = 'english', keyboardLayout = '') {
  const lang = String(language || 'english').trim().toLowerCase();
  const layout = String(keyboardLayout || '').trim().toLowerCase();

  if (lang.includes('hindi') || lang === 'hi') {
    if (layout.includes('kruti')) return 'hindi_krutidev';
    if (layout.includes('remington') || layout.includes('gail')) return 'hindi_remington';
    if (layout.includes('mangal')) return 'hindi_mangal';
    return 'hindi_inscript';
  }
  return 'english';
}

export function getTrackMeta(trackKey) {
  return LANGUAGE_TRACKS.find((t) => t.key === trackKey) || LANGUAGE_TRACKS[0];
}

export function getDurationBucket(durationSeconds) {
  const d = Math.max(0, toNumber(durationSeconds, 60));
  if (d <= 60) return 'sprint_1m';
  if (d <= 180) return 'short_3m';
  if (d <= 300) return 'standard_5m';
  if (d <= 600) return 'extended_10m';
  return 'marathon_15m_plus';
}

export function normalizeDifficulty(raw) {
  const value = String(raw || 'medium').trim().toLowerCase();
  if (value === 'easy' || value === 'hard') return value;
  return 'medium';
}

export function normalizeSettings(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawWeights = src.weights && typeof src.weights === 'object' ? src.weights : {};
  const speed = Math.max(0, toNumber(rawWeights.speed, DEFAULT_MATCHMAKING_SETTINGS.weights.speed));
  const accuracy = Math.max(0, toNumber(rawWeights.accuracy, DEFAULT_MATCHMAKING_SETTINGS.weights.accuracy));
  const consistency = Math.max(0, toNumber(rawWeights.consistency, DEFAULT_MATCHMAKING_SETTINGS.weights.consistency));
  const competition = Math.max(0, toNumber(rawWeights.competition, DEFAULT_MATCHMAKING_SETTINGS.weights.competition));
  const totalWeight = speed + accuracy + consistency + competition;

  const weights = totalWeight > 0
    ? {
        speed: round1((speed / totalWeight) * 100),
        accuracy: round1((accuracy / totalWeight) * 100),
        consistency: round1((consistency / totalWeight) * 100),
        competition: round1((competition / totalWeight) * 100),
      }
    : { ...DEFAULT_MATCHMAKING_SETTINGS.weights };

  const minCompSize = Math.max(2, Math.floor(toNumber(src.minCompetitionSize, DEFAULT_MATCHMAKING_SETTINGS.minCompetitionSize)));
  const maxCompSize = Math.max(minCompSize, Math.min(200, Math.floor(toNumber(src.maxCompetitionSize, DEFAULT_MATCHMAKING_SETTINGS.maxCompetitionSize))));

  return {
    autoGroupingEnabled: src.autoGroupingEnabled !== false,
    weights,
    windowSize: clamp(Math.floor(toNumber(src.windowSize, DEFAULT_MATCHMAKING_SETTINGS.windowSize)), 3, 50),
    minEligibleTests: clamp(Math.floor(toNumber(src.minEligibleTests, DEFAULT_MATCHMAKING_SETTINGS.minEligibleTests)), 1, 20),
    minAccuracy: clamp(toNumber(src.minAccuracy, DEFAULT_MATCHMAKING_SETTINGS.minAccuracy), 0, 100),
    promotionConsecutiveTests: clamp(Math.floor(toNumber(src.promotionConsecutiveTests, DEFAULT_MATCHMAKING_SETTINGS.promotionConsecutiveTests)), 1, 10),
    reassignmentConsecutiveTests: clamp(Math.floor(toNumber(src.reassignmentConsecutiveTests, DEFAULT_MATCHMAKING_SETTINGS.reassignmentConsecutiveTests)), 1, 10),
    promotionMarginWpm: clamp(toNumber(src.promotionMarginWpm, DEFAULT_MATCHMAKING_SETTINGS.promotionMarginWpm), 0, 15),
    reassignmentMarginWpm: clamp(toNumber(src.reassignmentMarginWpm, DEFAULT_MATCHMAKING_SETTINGS.reassignmentMarginWpm), 0, 15),
    cooldownHours: clamp(toNumber(src.cooldownHours, DEFAULT_MATCHMAKING_SETTINGS.cooldownHours), 0, 720),
    matchWpmTolerance: clamp(toNumber(src.matchWpmTolerance, DEFAULT_MATCHMAKING_SETTINGS.matchWpmTolerance), 1, 30),
    matchAccuracyTolerance: clamp(toNumber(src.matchAccuracyTolerance, DEFAULT_MATCHMAKING_SETTINGS.matchAccuracyTolerance), 1, 30),
    minCompetitionSize: minCompSize,
    maxCompetitionSize: maxCompSize,
    autoMatchFrequencyHours: clamp(toNumber(src.autoMatchFrequencyHours, DEFAULT_MATCHMAKING_SETTINGS.autoMatchFrequencyHours), 1, 168),
    inactiveDays: clamp(Math.floor(toNumber(src.inactiveDays, DEFAULT_MATCHMAKING_SETTINGS.inactiveDays)), 1, 365),
    allowStudentCompetitorSuggestions: src.allowStudentCompetitorSuggestions !== false,
  };
}

export function makeDefaultGroupId(instituteId, trackKey, slug) {
  const safeInst = String(instituteId || 'default').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeTrack = String(trackKey || 'english').replace(/[^a-zA-Z0-9_-]/g, '');
  return `${safeInst}__${safeTrack}__${slug}`;
}

export function buildDefaultGroups(instituteId = 'default', trackKey = 'english', nowIso = new Date().toISOString()) {
  const meta = getTrackMeta(trackKey);
  const items = DEFAULT_GROUP_DEFINITIONS.map((def) => ({
    id: makeDefaultGroupId(instituteId, meta.key, def.slug),
    instituteId: instituteId || 'default',
    slug: def.slug,
    name: def.name,
    trackKey: meta.key,
    language: meta.language,
    keyboardLayout: meta.layout,
    minWpm: def.minWpm,
    maxWpm: def.maxWpm,
    minAccuracy: 0,
    order: def.order,
    color: def.color,
    description: def.description,
    isProvisional: false,
    isDefault: true,
    archived: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  items.push({
    id: makeDefaultGroupId(instituteId, meta.key, PROVISIONAL_GROUP_SLUG),
    instituteId: instituteId || 'default',
    slug: PROVISIONAL_GROUP_SLUG,
    name: 'Provisional Typers',
    trackKey: meta.key,
    language: meta.language,
    keyboardLayout: meta.layout,
    minWpm: 0,
    maxWpm: null,
    minAccuracy: 0,
    order: 0,
    color: '#94a3b8',
    description: 'Students completing their initial verified assessments.',
    isProvisional: true,
    isDefault: true,
    archived: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  return items;
}

/**
 * Checks whether a single typing result is eligible for performance grouping.
 */
export function isResultEligible(result, settings = DEFAULT_MATCHMAKING_SETTINGS, targetTrackKey = null) {
  if (!result || typeof result !== 'object') return false;
  if (result.disqualified === true) return false;
  if (result.verified === false && result.serverVerified !== true && result.source !== 'competition_history') {
    return false;
  }
  const wpm = toNumber(result.wpm ?? result.netWpm, NaN);
  const accuracy = toNumber(result.accuracy, NaN);
  if (!Number.isFinite(wpm) || wpm < 0 || wpm > 300) return false;
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100) return false;
  if (result.completed === false) return false;
  if (targetTrackKey) {
    const resultTrack = normalizeTrackKey(result.language, result.keyboardLayout);
    if (resultTrack !== targetTrackKey) return false;
  }
  return accuracy >= toNumber(settings.minAccuracy, 0) || result.countTowardProvisional === true;
}

/**
 * Filters results to strictly compatible language, keyboard layout, difficulty, and duration bucket.
 */
export function filterCompatibleResults(results, context = {}) {
  const targetTrack = context.trackKey || normalizeTrackKey(context.language, context.keyboardLayout);
  const targetDifficulty = context.difficulty ? normalizeDifficulty(context.difficulty) : null;
  const targetBucket = context.duration ? getDurationBucket(context.duration) : (context.durationBucket || null);

  return (Array.isArray(results) ? results : []).filter((r) => {
    const track = normalizeTrackKey(r?.language, r?.keyboardLayout);
    if (track !== targetTrack) return false;
    if (targetDifficulty && r?.difficulty && normalizeDifficulty(r.difficulty) !== targetDifficulty) return false;
    if (targetBucket && r?.duration && getDurationBucket(r.duration) !== targetBucket) return false;
    return true;
  });
}

function calculateStdDev(values) {
  if (!values.length) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + ((v - mean) ** 2), 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Computes a student's normalized performance profile from verified results within ONE isolated track.
 */
export function calculateStudentProfile(results, rawSettings = DEFAULT_MATCHMAKING_SETTINGS, options = {}) {
  const settings = normalizeSettings(rawSettings);
  const trackKey = options.trackKey || normalizeTrackKey(options.language, options.keyboardLayout);
  const meta = getTrackMeta(trackKey);
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();

  const trackResults = (Array.isArray(results) ? results : [])
    .filter((r) => {
      if (!r || typeof r !== 'object') return false;
      if (r.disqualified === true) return false;
      const rTrack = normalizeTrackKey(r.language, r.keyboardLayout);
      return rTrack === trackKey;
    })
    .map((r) => ({
      ...r,
      _wpm: clamp(toNumber(r.wpm ?? r.netWpm, 0), 0, 300),
      _acc: clamp(toNumber(r.accuracy, 0), 0, 100),
      _time: toMillis(r.completedAt ?? r.endedAt ?? r.createdAt ?? r.timestamp),
      _isCompetition: r.type === 'competition' || r.source === 'competition_history' || r.source === 'event' || r.isCompetition === true,
      _completed: r.completed !== false,
      _verified: r.serverVerified === true || r.verified === true || r.source === 'competition_history' || r.source === 'event',
      _durationBucket: getDurationBucket(r.duration),
      _difficulty: normalizeDifficulty(r.difficulty),
    }))
    .sort((a, b) => (Number.isFinite(b._time) ? b._time : 0) - (Number.isFinite(a._time) ? a._time : 0));

  const verifiedTrackResults = trackResults.filter((r) => r._verified);
  const completedCount = verifiedTrackResults.filter((r) => r._completed).length;
  const completionRate = verifiedTrackResults.length > 0
    ? round1((completedCount / verifiedTrackResults.length) * 100)
    : 0;

  const eligible = verifiedTrackResults
    .filter((r) => r._completed && r._acc >= settings.minAccuracy)
    .slice(0, settings.windowSize);

  if (eligible.length === 0) {
    return {
      studentId: options.studentId || '',
      studentName: options.studentName || '',
      originalBatch: options.originalBatch || '',
      instituteId: options.instituteId || '',
      trackKey,
      language: meta.language,
      keyboardLayout: meta.layout,
      difficulty: options.difficulty || 'mixed',
      durationBucket: options.durationBucket || 'mixed',
      avgNetWpm: 0,
      recentWpm: 0,
      bestVerifiedWpm: 0,
      avgAccuracy: 0,
      errorRate: 0,
      consistency: 0,
      completionRate,
      competitionPerformance: 0,
      improvementTrend: 0,
      skillScore: 0,
      eligibleCount: 0,
      totalVerifiedCount: verifiedTrackResults.length,
      isProvisional: true,
      lastActiveAt: Number.isFinite(trackResults[0]?._time) ? new Date(trackResults[0]._time).toISOString() : null,
      isInactive: true,
      recentSamples: [],
      updatedAt: new Date(nowMs).toISOString(),
    };
  }

  const wpms = eligible.map((r) => r._wpm);
  const accs = eligible.map((r) => r._acc);
  const avgNetWpm = round1(wpms.reduce((a, b) => a + b, 0) / wpms.length);
  const recentWindow = eligible.slice(0, Math.min(3, eligible.length));
  const recentWpm = round1(recentWindow.reduce((sum, r) => sum + r._wpm, 0) / recentWindow.length);
  const bestVerifiedWpm = round1(Math.max(...verifiedTrackResults.map((r) => r._wpm)));
  const avgAccuracy = round1(accs.reduce((a, b) => a + b, 0) / accs.length);
  const errorRate = round1(clamp(100 - avgAccuracy, 0, 100));

  // Consistency score: 100 when coefficient of variation is 0; lower as variance increases.
  const stdDev = calculateStdDev(wpms);
  const cv = avgNetWpm > 0 ? stdDev / avgNetWpm : 0;
  const consistency = eligible.length >= 2 ? round1(clamp(100 - cv * 100, 0, 100)) : 70;

  // Competition performance: normalized average competition net score (0-100) or blended baseline.
  const compResults = eligible.filter((r) => r._isCompetition);
  const competitionPerformance = compResults.length > 0
    ? round1(clamp(
        compResults.reduce((sum, r) => sum + ((r._wpm * (r._acc / 100)) / 80) * 100, 0) / compResults.length,
        0,
        100,
      ))
    : round1(clamp(((avgNetWpm * (avgAccuracy / 100)) / 80) * 100, 0, 100));

  // Improvement trend: delta in WPM between newest half and oldest half of the window.
  let improvementTrend = 0;
  if (eligible.length >= 4) {
    const mid = Math.floor(eligible.length / 2);
    const newer = eligible.slice(0, mid);
    const older = eligible.slice(mid);
    const newerAvg = newer.reduce((s, r) => s + r._wpm, 0) / newer.length;
    const olderAvg = older.reduce((s, r) => s + r._wpm, 0) / older.length;
    improvementTrend = round1(newerAvg - olderAvg);
  } else if (eligible.length >= 2) {
    improvementTrend = round1(eligible[0]._wpm - eligible[eligible.length - 1]._wpm);
  }

  // Normalized 0-100 combined skill score using configurable weights (80 WPM anchors 100%).
  const normalizedSpeed = clamp((avgNetWpm / 80) * 100, 0, 100);
  const normalizedAccuracy = clamp(avgAccuracy, 0, 100);
  const w = settings.weights;
  const skillScore = round1(clamp(
    (normalizedSpeed * (w.speed / 100)) +
    (normalizedAccuracy * (w.accuracy / 100)) +
    (consistency * (w.consistency / 100)) +
    (competitionPerformance * (w.competition / 100)),
    0,
    100,
  ));

  // Dominant difficulty & duration bucket in recent window for fair comparison metadata.
  const countBy = (arr, keyFn) => arr.reduce((map, item) => {
    const k = keyFn(item);
    map.set(k, (map.get(k) || 0) + 1);
    return map;
  }, new Map());
  const topKey = (map) => [...map.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 'mixed';

  const latestMs = eligible[0]._time;
  const isInactive = !Number.isFinite(latestMs) || ((nowMs - latestMs) / 86400000) >= settings.inactiveDays;

  return {
    studentId: options.studentId || '',
    studentName: options.studentName || '',
    originalBatch: options.originalBatch || '',
    instituteId: options.instituteId || '',
    trackKey,
    language: meta.language,
    keyboardLayout: meta.layout,
    difficulty: topKey(countBy(eligible, (r) => r._difficulty)),
    durationBucket: topKey(countBy(eligible, (r) => r._durationBucket)),
    avgNetWpm,
    recentWpm,
    bestVerifiedWpm,
    avgAccuracy,
    errorRate,
    consistency,
    completionRate,
    competitionPerformance,
    improvementTrend,
    skillScore,
    eligibleCount: eligible.length,
    totalVerifiedCount: verifiedTrackResults.length,
    isProvisional: eligible.length < settings.minEligibleTests,
    lastActiveAt: Number.isFinite(latestMs) ? new Date(latestMs).toISOString() : null,
    isInactive,
    recentSamples: eligible.slice(0, 10).map((r) => ({
      wpm: round1(r._wpm),
      accuracy: round1(r._acc),
      difficulty: r._difficulty,
      durationBucket: r._durationBucket,
      isCompetition: r._isCompetition,
      at: Number.isFinite(r._time) ? new Date(r._time).toISOString() : null,
    })),
    updatedAt: new Date(nowMs).toISOString(),
  };
}

/**
 * Resolves the appropriate non-archived group for a student's profile within its track.
 */
export function resolveTargetGroup(profile, groups, settings = DEFAULT_MATCHMAKING_SETTINGS) {
  const trackGroups = (Array.isArray(groups) ? groups : [])
    .filter((g) => !g.archived && g.trackKey === profile.trackKey);

  const provisionalGroup = trackGroups.find((g) => g.isProvisional || g.slug === PROVISIONAL_GROUP_SLUG) || null;
  const rankedGroups = trackGroups
    .filter((g) => !g.isProvisional && g.slug !== PROVISIONAL_GROUP_SLUG)
    .sort((a, b) => toNumber(a.order, 0) - toNumber(b.order, 0));

  if (!profile || profile.isProvisional || profile.eligibleCount < settings.minEligibleTests) {
    return provisionalGroup;
  }

  const wpm = toNumber(profile.avgNetWpm, 0);
  const acc = toNumber(profile.avgAccuracy, 0);

  for (const group of rankedGroups) {
    const minWpm = toNumber(group.minWpm, 0);
    const maxWpm = group.maxWpm == null ? Infinity : toNumber(group.maxWpm, Infinity);
    const minAcc = toNumber(group.minAccuracy, 0);
    if (wpm >= minWpm && wpm <= maxWpm && acc >= minAcc) {
      return group;
    }
  }

  // Fallback to closest band by WPM if ranges have gaps.
  if (rankedGroups.length === 0) return provisionalGroup;
  return rankedGroups.reduce((best, candidate) => {
    const bestDist = Math.abs(wpm - toNumber(best.minWpm, 0));
    const candDist = Math.abs(wpm - toNumber(candidate.minWpm, 0));
    return candDist < bestDist ? candidate : best;
  }, rankedGroups[0]);
}

/**
 * Decides whether a membership should change, honoring active competition locks,
 * manual locks, cooldown periods, and promotion/reassignment hysteresis.
 */
export function evaluateMembershipTransition(
  currentMembership,
  targetGroup,
  profile,
  rawSettings = DEFAULT_MATCHMAKING_SETTINGS,
  options = {},
) {
  const settings = normalizeSettings(rawSettings);
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const hasActiveCompetition = Boolean(options.hasActiveCompetition);

  if (!targetGroup) {
    return { shouldChange: false, reason: 'no_target_group', changeType: 'unchanged' };
  }

  if (!settings.autoGroupingEnabled && !options.forceAuto) {
    return { shouldChange: false, reason: 'automation_disabled', changeType: 'unchanged' };
  }

  // Never change a student's group during an active competition.
  if (hasActiveCompetition) {
    return { shouldChange: false, reason: 'active_competition_lock', changeType: 'blocked' };
  }

  // Honor manual override lock / temporary lock.
  if (currentMembership?.manualLock === true) {
    return { shouldChange: false, reason: 'manual_lock', changeType: 'blocked' };
  }
  const lockedUntilMs = toMillis(currentMembership?.lockedUntil);
  if (Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs) {
    return { shouldChange: false, reason: 'temporary_lock', changeType: 'blocked' };
  }

  // Initial assignment when student has no membership yet.
  if (!currentMembership?.groupId) {
    return {
      shouldChange: true,
      reason: profile.isProvisional ? 'initial_provisional' : 'initial_classification',
      changeType: 'initial',
      fromGroupId: null,
      toGroupId: targetGroup.id,
    };
  }

  if (currentMembership.groupId === targetGroup.id) {
    return { shouldChange: false, reason: 'already_in_group', changeType: 'unchanged' };
  }

  // Cooldown prevents frequent oscillation.
  const lastMovedMs = toMillis(currentMembership.lastMovedAt ?? currentMembership.joinedAt);
  if (!options.ignoreCooldown && Number.isFinite(lastMovedMs) && settings.cooldownHours > 0) {
    const elapsedHours = (nowMs - lastMovedMs) / 3600000;
    if (elapsedHours < settings.cooldownHours) {
      return { shouldChange: false, reason: 'cooldown_active', changeType: 'deferred' };
    }
  }

  const allGroups = Array.isArray(options.groups) ? options.groups : [];
  const currentGroup = allGroups.find((g) => g.id === currentMembership.groupId);
  const currentOrder = currentGroup?.isProvisional ? 0 : toNumber(currentGroup?.order, 0);
  const targetOrder = targetGroup?.isProvisional ? 0 : toNumber(targetGroup?.order, 0);

  // Moving out of provisional into a real tier once minimum eligible tests are met.
  if (currentOrder === 0 && targetOrder > 0 && !profile.isProvisional) {
    return {
      shouldChange: true,
      reason: 'graduated_from_provisional',
      changeType: 'promotion',
      fromGroupId: currentMembership.groupId,
      toGroupId: targetGroup.id,
    };
  }

  const samples = Array.isArray(profile.recentSamples) ? profile.recentSamples : [];
  const isPromotion = targetOrder > currentOrder;

  if (isPromotion) {
    const needed = settings.promotionConsecutiveTests;
    const threshold = toNumber(targetGroup.minWpm, 0) + settings.promotionMarginWpm;
    const recentQualifying = samples.slice(0, needed);
    const consistentAbove = recentQualifying.length >= needed && recentQualifying.every((s) => s.wpm >= threshold);
    if (!consistentAbove && !options.ignoreHysteresis) {
      return { shouldChange: false, reason: 'promotion_threshold_not_met', changeType: 'deferred' };
    }
    return {
      shouldChange: true,
      reason: 'consistent_improvement',
      changeType: 'promotion',
      fromGroupId: currentMembership.groupId,
      toGroupId: targetGroup.id,
    };
  }

  // Reassignment to a lower tier requires sustained lower performance (prevents punishing a bad day).
  const needed = settings.reassignmentConsecutiveTests;
  const currentMin = toNumber(currentGroup?.minWpm, 0);
  const reassignCutoff = Math.max(0, currentMin - settings.reassignmentMarginWpm);
  const recentLow = samples.slice(0, needed);
  const consistentBelow = recentLow.length >= needed && recentLow.every((s) => s.wpm < reassignCutoff);
  if (!consistentBelow && !options.ignoreHysteresis) {
    return { shouldChange: false, reason: 'temporary_dip_protected', changeType: 'deferred' };
  }
  return {
    shouldChange: true,
    reason: 'rebalanced_for_fair_matching',
    changeType: 'reassignment',
    fromGroupId: currentMembership.groupId,
    toGroupId: targetGroup.id,
  };
}

/**
 * Calculates compatibility (0–100) between two student performance profiles.
 */
export function calculateMatchCompatibility(profileA, profileB, rawSettings = DEFAULT_MATCHMAKING_SETTINGS) {
  const settings = normalizeSettings(rawSettings);
  if (!profileA || !profileB || profileA.studentId === profileB.studentId) {
    return { compatible: false, score: 0, wpmDiff: 0, accuracyDiff: 0, consistencyDiff: 0, skillDiff: 0, reasons: ['same_student'] };
  }

  const reasons = [];
  if (profileA.trackKey !== profileB.trackKey) {
    return { compatible: false, score: 0, wpmDiff: 999, accuracyDiff: 100, consistencyDiff: 100, skillDiff: 100, reasons: ['different_track'] };
  }
  if (profileA.isProvisional || profileB.isProvisional) {
    reasons.push('provisional_profile');
  }
  if (profileA.isInactive || profileB.isInactive) {
    reasons.push('inactive_player');
  }

  const wpmDiff = round1(Math.abs(toNumber(profileA.avgNetWpm, 0) - toNumber(profileB.avgNetWpm, 0)));
  const accuracyDiff = round1(Math.abs(toNumber(profileA.avgAccuracy, 0) - toNumber(profileB.avgAccuracy, 0)));
  const consistencyDiff = round1(Math.abs(toNumber(profileA.consistency, 0) - toNumber(profileB.consistency, 0)));
  const skillDiff = round1(Math.abs(toNumber(profileA.skillScore, 0) - toNumber(profileB.skillScore, 0)));

  const withinWpm = wpmDiff <= settings.matchWpmTolerance;
  const withinAcc = accuracyDiff <= settings.matchAccuracyTolerance;
  if (!withinWpm) reasons.push('wpm_diff_exceeded');
  if (!withinAcc) reasons.push('accuracy_diff_exceeded');

  const wpmScore = clamp(100 - (wpmDiff / Math.max(1, settings.matchWpmTolerance)) * 45, 0, 100);
  const accScore = clamp(100 - (accuracyDiff / Math.max(1, settings.matchAccuracyTolerance)) * 40, 0, 100);
  const consScore = clamp(100 - consistencyDiff, 0, 100);
  const skillCompScore = clamp(100 - skillDiff * 2.5, 0, 100);

  let activityBonus = 0;
  if (!profileA.isInactive && !profileB.isInactive) activityBonus += 4;
  if (profileA.difficulty === profileB.difficulty) activityBonus += 3;
  if (profileA.durationBucket === profileB.durationBucket) activityBonus += 3;

  const score = round1(clamp(
    wpmScore * 0.4 + accScore * 0.25 + skillCompScore * 0.2 + consScore * 0.1 + activityBonus * 0.5,
    0,
    100,
  ));

  const compatible = withinWpm && withinAcc && !profileA.isProvisional && !profileB.isProvisional;

  return {
    compatible,
    score,
    wpmDiff,
    accuracyDiff,
    consistencyDiff,
    skillDiff,
    reasons,
  };
}

/**
 * Generates duplicate-free competitor matches for a selected mode.
 * Returns empty array if no suitable opponents exist (never fabricates matches).
 */
export function generateCompetitorMatches(profiles, rawSettings = DEFAULT_MATCHMAKING_SETTINGS, options = {}) {
  const settings = normalizeSettings(rawSettings);
  const mode = options.mode || '1v1';
  const trackKey = options.trackKey || null;
  const includeInactive = Boolean(options.includeInactive);

  const pool = (Array.isArray(profiles) ? profiles : [])
    .filter((p) => {
      if (!p || !p.studentId) return false;
      if (p.isProvisional) return false;
      if (trackKey && p.trackKey !== trackKey) return false;
      if (!includeInactive && p.isInactive) return false;
      return true;
    })
    .sort((a, b) => toNumber(b.skillScore, 0) - toNumber(a.skillScore, 0));

  if (mode === '1v1') {
    const used = new Set();
    const candidates = [];
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        const cmp = calculateMatchCompatibility(pool[i], pool[j], settings);
        if (cmp.compatible) {
          candidates.push({ a: pool[i], b: pool[j], ...cmp });
        }
      }
    }
    candidates.sort((x, y) => y.score - x.score);
    const matches = [];
    for (const c of candidates) {
      if (used.has(c.a.studentId) || used.has(c.b.studentId)) continue;
      used.add(c.a.studentId);
      used.add(c.b.studentId);
      matches.push({
        id: `${c.a.trackKey}__1v1__${[c.a.studentId, c.b.studentId].sort().join('_')}`,
        mode: '1v1',
        trackKey: c.a.trackKey,
        compatibilityScore: c.score,
        wpmDiff: c.wpmDiff,
        accuracyDiff: c.accuracyDiff,
        participantIds: [c.a.studentId, c.b.studentId],
        participants: [c.a, c.b].map(compactMatchParticipant),
      });
    }
    return matches;
  }

  if (mode === '2v2') {
    const used = new Set();
    const matches = [];
    for (let i = 0; i <= pool.length - 4; i++) {
      const slice = pool.slice(i).filter((p) => !used.has(p.studentId));
      if (slice.length < 4) break;
      const quartet = slice.slice(0, 4);
      const trackOk = quartet.every((p) => p.trackKey === quartet[0].trackKey);
      if (!trackOk) continue;
      const spread = Math.max(...quartet.map((p) => p.avgNetWpm)) - Math.min(...quartet.map((p) => p.avgNetWpm));
      const accSpread = Math.max(...quartet.map((p) => p.avgAccuracy)) - Math.min(...quartet.map((p) => p.avgAccuracy));
      if (spread <= settings.matchWpmTolerance * 1.5 && accSpread <= settings.matchAccuracyTolerance * 1.5) {
        quartet.forEach((p) => used.add(p.studentId));
        // Snake draft balances teams: (1st + 4th) vs (2nd + 3rd).
        const teamA = [quartet[0], quartet[3]];
        const teamB = [quartet[1], quartet[2]];
        const compatibilityScore = round1(clamp(100 - spread * 4 - accSpread * 2, 0, 100));
        matches.push({
          id: `${quartet[0].trackKey}__2v2__${quartet.map((p) => p.studentId).sort().join('_')}`,
          mode: '2v2',
          trackKey: quartet[0].trackKey,
          compatibilityScore,
          wpmDiff: round1(spread),
          accuracyDiff: round1(accSpread),
          participantIds: quartet.map((p) => p.studentId),
          teams: [
            { name: 'Team Alpha', participantIds: teamA.map((p) => p.studentId) },
            { name: 'Team Beta', participantIds: teamB.map((p) => p.studentId) },
          ],
          participants: quartet.map(compactMatchParticipant),
        });
      }
    }
    return matches;
  }

  if (mode === 'small_group') {
    const groupSize = clamp(Math.floor(toNumber(options.groupSize, 4)), settings.minCompetitionSize, Math.min(8, settings.maxCompetitionSize));
    const matches = [];
    const byTrack = groupByTrack(pool);
    for (const [tKey, list] of byTrack.entries()) {
      for (let i = 0; i + groupSize <= list.length; i += groupSize) {
        const chunk = list.slice(i, i + groupSize);
        const spread = Math.max(...chunk.map((p) => p.avgNetWpm)) - Math.min(...chunk.map((p) => p.avgNetWpm));
        const accSpread = Math.max(...chunk.map((p) => p.avgAccuracy)) - Math.min(...chunk.map((p) => p.avgAccuracy));
        matches.push({
          id: `${tKey}__small__${chunk.map((p) => p.studentId).sort().join('_')}`,
          mode: 'small_group',
          trackKey: tKey,
          compatibilityScore: round1(clamp(100 - spread * 3 - accSpread * 1.5, 0, 100)),
          wpmDiff: round1(spread),
          accuracyDiff: round1(accSpread),
          participantIds: chunk.map((p) => p.studentId),
          participants: chunk.map(compactMatchParticipant),
        });
      }
    }
    return matches;
  }

  return [];
}

function groupByTrack(profiles) {
  const map = new Map();
  for (const p of profiles) {
    const list = map.get(p.trackKey) || [];
    list.push(p);
    map.set(p.trackKey, list);
  }
  return map;
}

function compactMatchParticipant(p) {
  return {
    studentId: p.studentId,
    studentName: p.studentName || p.studentId,
    originalBatch: p.originalBatch || '',
    avgNetWpm: p.avgNetWpm,
    avgAccuracy: p.avgAccuracy,
    consistency: p.consistency,
    skillScore: p.skillScore,
  };
}

/**
 * Generates a dry-run preview showing how new grouping settings would move existing students.
 */
export function computeDryRunDiff(profiles, membershipsMap, groups, newSettings, options = {}) {
  const normalized = normalizeSettings(newSettings);
  const activeCompStudentIds = new Set(Array.isArray(options.activeCompetitionStudentIds) ? options.activeCompetitionStudentIds : []);
  const results = {
    totalEvaluated: 0,
    initial: [],
    promotions: [],
    reassignments: [],
    blocked: [],
    deferred: [],
    unchanged: 0,
  };

  for (const profile of Array.isArray(profiles) ? profiles : []) {
    results.totalEvaluated++;
    const key = `${profile.studentId}__${profile.trackKey}`;
    const current = membershipsMap instanceof Map ? membershipsMap.get(key) : membershipsMap?.[key];
    const target = resolveTargetGroup(profile, groups, normalized);
    const decision = evaluateMembershipTransition(current, target, profile, normalized, {
      groups,
      nowMs: options.nowMs,
      ignoreCooldown: options.ignoreCooldown,
      ignoreHysteresis: options.ignoreHysteresis,
      hasActiveCompetition: activeCompStudentIds.has(profile.studentId),
    });

    const fromGroup = groups.find((g) => g.id === current?.groupId);
    const entry = {
      studentId: profile.studentId,
      studentName: profile.studentName || profile.studentId,
      trackKey: profile.trackKey,
      fromGroupId: current?.groupId || null,
      fromGroupName: fromGroup?.name || 'Unclassified',
      toGroupId: target?.id || null,
      toGroupName: target?.name || 'Unclassified',
      avgNetWpm: profile.avgNetWpm,
      skillScore: profile.skillScore,
      reason: decision.reason,
    };

    if (decision.changeType === 'initial') results.initial.push(entry);
    else if (decision.changeType === 'promotion') results.promotions.push(entry);
    else if (decision.changeType === 'reassignment') results.reassignments.push(entry);
    else if (decision.changeType === 'blocked') results.blocked.push(entry);
    else if (decision.changeType === 'deferred') results.deferred.push(entry);
    else results.unchanged++;
  }

  return results;
}

/**
 * Builds encouraging, privacy-safe student-facing group progress summary (zero shaming).
 */
export function buildEncouragingStudentSummary(profile, membership, groups, rawSettings = DEFAULT_MATCHMAKING_SETTINGS) {
  const settings = normalizeSettings(rawSettings);
  const trackKey = profile?.trackKey || membership?.trackKey || 'english';
  const trackGroups = (Array.isArray(groups) ? groups : [])
    .filter((g) => !g.archived && g.trackKey === trackKey && !g.isProvisional)
    .sort((a, b) => toNumber(a.order, 0) - toNumber(b.order, 0));

  const currentGroup = (Array.isArray(groups) ? groups : []).find((g) => g.id === membership?.groupId) || null;
  if (!profile || profile.isProvisional || !currentGroup || currentGroup.isProvisional) {
    const remainingTests = Math.max(0, settings.minEligibleTests - toNumber(profile?.eligibleCount, 0));
    return {
      groupName: currentGroup?.name || 'Provisional Typers',
      groupColor: currentGroup?.color || '#64748b',
      isProvisional: true,
      nextGroupName: trackGroups[0]?.name || null,
      progressPercent: clamp(round2((toNumber(profile?.eligibleCount, 0) / settings.minEligibleTests) * 100), 0, 100),
      message: remainingTests > 0
        ? `Complete ${remainingTests} more verified test${remainingTests === 1 ? '' : 's'} to unlock your personalized skill tier!`
        : 'Great start! Your personalized skill tier is being prepared.',
      nextMilestone: `${toNumber(profile?.eligibleCount, 0)} / ${settings.minEligibleTests} verified tests completed`,
    };
  }

  const currentIdx = trackGroups.findIndex((g) => g.id === currentGroup.id);
  const nextGroup = currentIdx >= 0 && currentIdx < trackGroups.length - 1 ? trackGroups[currentIdx + 1] : null;
  if (!nextGroup) {
    return {
      groupName: currentGroup.name,
      groupColor: currentGroup.color,
      isProvisional: false,
      nextGroupName: null,
      progressPercent: 100,
      message: 'You are competing in our highest tier — keep sharpening your consistency and accuracy!',
      nextMilestone: 'Top Performance Tier Reached',
    };
  }

  const floorWpm = toNumber(currentGroup.minWpm, 0);
  const targetWpm = toNumber(nextGroup.minWpm, floorWpm + 10);
  const span = Math.max(1, targetWpm - floorWpm);
  const progressPercent = round1(clamp(((toNumber(profile.avgNetWpm, 0) - floorWpm) / span) * 100, 0, 100));
  const wpmGap = round1(Math.max(0, targetWpm - toNumber(profile.avgNetWpm, 0)));

  return {
    groupName: currentGroup.name,
    groupColor: currentGroup.color,
    isProvisional: false,
    nextGroupName: nextGroup.name,
    progressPercent,
    message: wpmGap > 0
      ? `You are ${wpmGap} WPM away from reaching ${nextGroup.name}. Steady practice builds speed!`
      : `Awesome momentum! Keep up consistent runs to advance into ${nextGroup.name}.`,
    nextMilestone: `${toNumber(profile.avgNetWpm, 0)} / ${targetWpm} WPM target`,
  };
}
