import {
  addDoc,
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
import {
  DEFAULT_MATCHMAKING_SETTINGS,
  buildDefaultGroups,
  calculateStudentProfile,
  computeDryRunDiff,
  evaluateMembershipTransition,
  generateCompetitorMatches,
  getTrackMeta,
  normalizeSettings,
  resolveTargetGroup,
} from './smartGroupsEngine';
import { getParagraphForDuration } from '../constants/theme';

const USE_FUNCTIONS = import.meta.env.MODE === 'emulator' ||
  import.meta.env.VITE_ENABLE_SMART_GROUPS_FUNCTIONS === 'true';

function requireInstituteId(instituteId) {
  if (!instituteId) throw new Error('Institute ID is required.');
  return String(instituteId);
}

/**
 * Loads institute-scoped Smart Groups workspace data using bounded one-shot reads.
 */
export async function fetchSmartGroupsWorkspace(instituteId, trackKey = 'english') {
  const instId = requireInstituteId(instituteId);
  const [
    settingsSnap,
    groupsSnap,
    profilesSnap,
    membershipsSnap,
    matchesSnap,
    historySnap,
    studentsSnap,
    batchesSnap,
    compsSnap,
  ] = await Promise.all([
    getDoc(doc(db, 'matchmakingSettings', instId)),
    getDocs(query(collection(db, 'smartGroups'), where('instituteId', '==', instId))),
    getDocs(query(collection(db, 'performanceProfiles'), where('instituteId', '==', instId))),
    getDocs(query(collection(db, 'groupMemberships'), where('instituteId', '==', instId))),
    getDocs(query(collection(db, 'competitorMatches'), where('instituteId', '==', instId), limit(150))),
    getDocs(query(collection(db, 'groupMovementHistory'), where('instituteId', '==', instId), limit(250))),
    getDocs(query(collection(db, 'students'), where('instituteId', '==', instId))),
    getDocs(query(collection(db, 'batches'), where('instituteId', '==', instId))),
    getDocs(query(collection(db, 'competitions'), where('instituteId', '==', instId), limit(100))),
  ]);

  const settings = normalizeSettings(settingsSnap.exists() ? settingsSnap.data() : DEFAULT_MATCHMAKING_SETTINGS);
  const groups = groupsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const profiles = profilesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const memberships = membershipsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const matches = matchesSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.compatibilityScore ?? 0) - (a.compatibilityScore ?? 0));
  const history = historySnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
  const students = studentsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const batches = batchesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const competitions = compsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(b.createdAt || b.date || '').localeCompare(String(a.createdAt || a.date || '')));

  return {
    settings,
    groups,
    trackGroups: groups.filter((g) => g.trackKey === trackKey),
    profiles,
    trackProfiles: profiles.filter((p) => p.trackKey === trackKey),
    memberships,
    trackMemberships: memberships.filter((m) => m.trackKey === trackKey),
    matches,
    trackMatches: matches.filter((m) => m.trackKey === trackKey),
    history,
    students,
    batches,
    competitions,
  };
}

/**
 * Ensures the 6 default tiers + Provisional group exist for a language/layout track.
 */
export async function initializeDefaultGroupsForTrack(instituteId, trackKey = 'english') {
  const instId = requireInstituteId(instituteId);
  const existing = await getDocs(
    query(collection(db, 'smartGroups'), where('instituteId', '==', instId), where('trackKey', '==', trackKey)),
  );
  if (!existing.empty) {
    return existing.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  const defaults = buildDefaultGroups(instId, trackKey);
  const batch = writeBatch(db);
  for (const g of defaults) {
    batch.set(doc(db, 'smartGroups', g.id), g, { merge: true });
  }
  await batch.commit();
  return defaults;
}

/**
 * Loads leaderboard rows from real verified session_logs + competition_history for a group.
 */
export async function fetchVerifiedResultsForInstitute(instituteId) {
  const instId = requireInstituteId(instituteId);
  const [logsSnap, historySnap] = await Promise.all([
    getDocs(query(collection(db, 'session_logs'), where('instituteId', '==', instId), limit(500))),
    getDocs(query(collection(db, 'competition_history'), where('instituteId', '==', instId), limit(100))),
  ]);

  const rows = [];
  for (const d of logsSnap.docs) {
    const r = d.data() || {};
    rows.push({
      id: `session_${d.id}`,
      source: 'session_logs',
      studentId: r.studentId || '',
      studentName: r.studentName || '',
      wpm: Number(r.wpm) || 0,
      accuracy: Number(r.accuracy) || 0,
      duration: Number(r.duration) || 60,
      difficulty: r.difficulty || 'medium',
      language: r.language || 'english',
      keyboardLayout: r.keyboardLayout || '',
      type: r.type || 'practice',
      isCompetition: r.type === 'competition',
      verified: r.serverVerified === true || r.verified === true || r.type === 'competition',
      serverVerified: Boolean(r.serverVerified),
      completed: true,
      completedAt: r.completedAt || r.createdAt || null,
      historicalGroupId: r.groupId || null,
    });
  }

  for (const h of historySnap.docs) {
    const data = h.data() || {};
    const participants = Array.isArray(data.participants) ? data.participants : [];
    for (const p of participants) {
      rows.push({
        id: `history_${h.id}_${p.id || p.studentId}`,
        source: 'competition_history',
        studentId: p.id || p.studentId || '',
        studentName: p.name || p.studentName || '',
        wpm: Number(p.wpm) || 0,
        accuracy: Number(p.accuracy) || 0,
        duration: Number(data.duration) || 60,
        difficulty: data.difficulty || 'medium',
        language: data.language || 'english',
        keyboardLayout: data.keyboardLayout || '',
        type: 'competition',
        isCompetition: true,
        verified: true,
        serverVerified: Boolean(p.serverVerified ?? data.finalizedAt),
        disqualified: Boolean(p.disqualified),
        completed: p.finished !== false,
        completedAt: data.endedAt || data.startedAt || null,
        historicalGroupId: p.groupId || data.groupId || null,
        historicalGroupName: p.groupName || data.groupName || null,
      });
    }
  }
  return rows;
}

/**
 * Recomputes profiles & group memberships (dry-run or live commit).
 * Uses Cloud Functions when enabled; otherwise runs transaction-safe admin Firestore updates.
 */
export async function reconcileTrack({
  instituteId,
  trackKey = 'english',
  dryRun = false,
  settingsOverride = null,
  actorUid = 'admin',
}) {
  const instId = requireInstituteId(instituteId);
  if (USE_FUNCTIONS) {
    const fn = httpsCallable(functions, 'reconcileSmartGroups');
    const res = await fn({ instituteId: instId, trackKey, dryRun, settingsOverride });
    return res.data;
  }

  const workspace = await fetchSmartGroupsWorkspace(instId, trackKey);
  const settings = settingsOverride ? normalizeSettings(settingsOverride) : workspace.settings;
  const groups = workspace.trackGroups.length > 0
    ? workspace.trackGroups
    : await initializeDefaultGroupsForTrack(instId, trackKey);

  const allResults = await fetchVerifiedResultsForInstitute(instId);
  // Also fallback to legacy session_logs that lack instituteId by querying per-batch only when needed.
  const activeIds = new Set();
  for (const c of workspace.competitions) {
    if (c.status === 'active') {
      for (const pid of (c.frozenParticipantIds || c.targetStudents || [])) {
        activeIds.add(pid);
      }
    }
  }

  const profiles = workspace.students.map((s) => {
    const sResults = allResults.filter((r) => r.studentId === s.id || r.studentId === s.studentId);
    return calculateStudentProfile(sResults, settings, {
      studentId: s.id,
      studentName: s.name || s.studentId || s.id,
      originalBatch: s.batch || '',
      instituteId: instId,
      trackKey,
    });
  });

  const membershipMap = new Map();
  for (const m of workspace.trackMemberships) {
    membershipMap.set(`${m.studentId}__${m.trackKey}`, m);
  }

  if (dryRun) {
    const diff = computeDryRunDiff(profiles, membershipMap, groups, settings, {
      activeCompetitionStudentIds: [...activeIds],
    });
    return {
      success: true,
      dryRun: true,
      summary: {
        total: diff.totalEvaluated,
        initial: diff.initial.length,
        promotions: diff.promotions.length,
        reassignments: diff.reassignments.length,
        blocked: diff.blocked.length,
        deferred: diff.deferred.length,
        unchanged: diff.unchanged,
        changes: [
          ...diff.initial.map((c) => ({ ...c, changeType: 'initial' })),
          ...diff.promotions.map((c) => ({ ...c, changeType: 'promotion' })),
          ...diff.reassignments.map((c) => ({ ...c, changeType: 'reassignment' })),
          ...diff.blocked.map((c) => ({ ...c, changeType: 'blocked' })),
          ...diff.deferred.map((c) => ({ ...c, changeType: 'deferred' })),
        ],
      },
    };
  }

  const summary = { initial: 0, promotions: 0, reassignments: 0, blocked: 0, deferred: 0, unchanged: 0, total: profiles.length, changes: [] };
  const nowIso = new Date().toISOString();

  for (const profile of profiles) {
    const docId = `${profile.studentId}__${trackKey}`;
    const targetGroup = resolveTargetGroup(profile, groups, settings);
    const profileRef = doc(db, 'performanceProfiles', docId);
    const membershipRef = doc(db, 'groupMemberships', docId);

    const txOutcome = await runTransaction(db, async (tx) => {
      const [prevPSnap, currMSnap] = await Promise.all([tx.get(profileRef), tx.get(membershipRef)]);
      const prevProfile = prevPSnap.exists() ? prevPSnap.data() : null;
      const current = currMSnap.exists() ? currMSnap.data() : null;

      const decision = evaluateMembershipTransition(current, targetGroup, profile, settings, {
        groups,
        hasActiveCompetition: activeIds.has(profile.studentId),
      });

      tx.set(profileRef, {
        ...profile,
        id: docId,
        currentGroupId: decision.shouldChange ? targetGroup?.id : (current?.groupId || targetGroup?.id || null),
        currentGroupName: decision.shouldChange ? targetGroup?.name : (current?.groupName || targetGroup?.name || 'Unclassified'),
        updatedAt: nowIso,
      }, { merge: true });

      if (decision.shouldChange && targetGroup) {
        tx.set(membershipRef, {
          id: docId,
          instituteId: instId,
          studentId: profile.studentId,
          studentName: profile.studentName,
          originalBatch: profile.originalBatch,
          trackKey,
          language: profile.language,
          keyboardLayout: profile.keyboardLayout,
          groupId: targetGroup.id,
          groupName: targetGroup.name,
          groupColor: targetGroup.color || '#64748b',
          avgNetWpm: profile.avgNetWpm,
          bestVerifiedWpm: profile.bestVerifiedWpm,
          avgAccuracy: profile.avgAccuracy,
          consistency: profile.consistency,
          skillScore: profile.skillScore,
          improvementTrend: profile.improvementTrend,
          assignmentMode: 'automatic',
          manualLock: current?.manualLock === true,
          lockedUntil: current?.lockedUntil || null,
          joinedAt: current?.groupId === targetGroup.id ? (current.joinedAt || nowIso) : nowIso,
          lastMovedAt: nowIso,
          updatedAt: nowIso,
        }, { merge: true });

        const histRef = doc(collection(db, 'groupMovementHistory'));
        tx.set(histRef, {
          instituteId: instId,
          studentId: profile.studentId,
          studentName: profile.studentName,
          trackKey,
          previousGroupId: current?.groupId || null,
          previousGroupName: current?.groupName || 'Unclassified',
          newGroupId: targetGroup.id,
          newGroupName: targetGroup.name,
          previousSkillScore: prevProfile?.skillScore ?? 0,
          updatedSkillScore: profile.skillScore,
          changeType: decision.changeType,
          reason: decision.reason,
          assignmentMode: 'automatic',
          adminId: actorUid,
          timestamp: nowIso,
          createdAt: serverTimestamp(),
        });
      } else if (current) {
        tx.set(membershipRef, {
          avgNetWpm: profile.avgNetWpm,
          bestVerifiedWpm: profile.bestVerifiedWpm,
          avgAccuracy: profile.avgAccuracy,
          consistency: profile.consistency,
          skillScore: profile.skillScore,
          improvementTrend: profile.improvementTrend,
          updatedAt: nowIso,
        }, { merge: true });
      }
      return { decision, current };
    });

    const ct = txOutcome.decision?.changeType || 'unchanged';
    if (ct === 'initial') summary.initial++;
    else if (ct === 'promotion') summary.promotions++;
    else if (ct === 'reassignment') summary.reassignments++;
    else if (ct === 'blocked') summary.blocked++;
    else if (ct === 'deferred') summary.deferred++;
    else summary.unchanged++;

    if (txOutcome.decision?.shouldChange) {
      summary.changes.push({
        studentId: profile.studentId,
        studentName: profile.studentName,
        fromGroupName: txOutcome.current?.groupName || 'Unclassified',
        toGroupName: targetGroup?.name || 'Unclassified',
        changeType: ct,
        reason: txOutcome.decision.reason,
        avgNetWpm: profile.avgNetWpm,
        skillScore: profile.skillScore,
      });
    }
  }

  return { success: true, dryRun: false, summary };
}

export async function manageGroupAction({ instituteId, action, groupId = null, payload = {}, actorUid = 'admin' }) {
  const instId = requireInstituteId(instituteId);
  if (USE_FUNCTIONS) {
    const fn = httpsCallable(functions, 'manageSmartGroup');
    const res = await fn({ instituteId: instId, action, groupId, payload });
    return res.data;
  }

  const nowIso = new Date().toISOString();
  if (action === 'create') {
    const meta = getTrackMeta(payload.trackKey || 'english');
    const name = String(payload.name || '').trim();
    if (!name) throw new Error('Group name is required.');
    const ref = doc(collection(db, 'smartGroups'));
    const data = {
      id: ref.id,
      instituteId: instId,
      name,
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || ref.id,
      trackKey: meta.key,
      language: meta.language,
      keyboardLayout: meta.layout,
      minWpm: Math.max(0, Number(payload.minWpm) || 0),
      maxWpm: payload.maxWpm === '' || payload.maxWpm == null ? null : Number(payload.maxWpm),
      minAccuracy: Math.max(0, Math.min(100, Number(payload.minAccuracy) || 0)),
      order: Number(payload.order) || 10,
      color: String(payload.color || '#2563eb'),
      description: String(payload.description || ''),
      isProvisional: false,
      isDefault: false,
      archived: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await setDoc(ref, data);
    return { success: true, group: data };
  }

  if (!groupId) throw new Error('Group ID is required.');
  const ref = doc(db, 'smartGroups', groupId);

  if (action === 'update' || action === 'rename') {
    const updates = { updatedAt: nowIso };
    if (payload.name != null) updates.name = String(payload.name).trim();
    if (payload.description != null) updates.description = String(payload.description);
    if (payload.color != null) updates.color = String(payload.color);
    if (payload.minWpm != null) updates.minWpm = Math.max(0, Number(payload.minWpm) || 0);
    if ('maxWpm' in payload) updates.maxWpm = payload.maxWpm === '' || payload.maxWpm == null ? null : Number(payload.maxWpm);
    if (payload.minAccuracy != null) updates.minAccuracy = Math.max(0, Math.min(100, Number(payload.minAccuracy) || 0));
    if (payload.order != null) updates.order = Number(payload.order) || 0;
    await updateDoc(ref, updates);
    return { success: true };
  }

  if (action === 'archive') {
    await updateDoc(ref, { archived: Boolean(payload.archived ?? true), updatedAt: nowIso });
    return { success: true };
  }

  if (action === 'merge') {
    const targetGroupId = payload.targetGroupId;
    if (!targetGroupId || targetGroupId === groupId) throw new Error('Choose a valid target group to merge into.');
    const [sourceSnap, targetSnap] = await Promise.all([
      getDoc(ref),
      getDoc(doc(db, 'smartGroups', targetGroupId)),
    ]);
    if (!sourceSnap.exists() || !targetSnap.exists()) throw new Error('Group not found.');
    const sourceData = sourceSnap.data();
    const targetData = targetSnap.data();

    const membersSnap = await getDocs(
      query(collection(db, 'groupMemberships'), where('instituteId', '==', instId), where('groupId', '==', groupId)),
    );
    const batch = writeBatch(db);
    for (const mDoc of membersSnap.docs) {
      const m = mDoc.data();
      batch.update(mDoc.ref, {
        groupId: targetGroupId,
        groupName: targetData.name,
        groupColor: targetData.color || '#64748b',
        lastMovedAt: nowIso,
        updatedAt: nowIso,
      });
      batch.set(doc(collection(db, 'groupMovementHistory')), {
        instituteId: instId,
        studentId: m.studentId,
        studentName: m.studentName || m.studentId,
        trackKey: m.trackKey,
        previousGroupId: groupId,
        previousGroupName: sourceData.name,
        newGroupId: targetGroupId,
        newGroupName: targetData.name,
        previousSkillScore: m.skillScore || 0,
        updatedSkillScore: m.skillScore || 0,
        changeType: 'merge',
        reason: 'group_merged',
        assignmentMode: 'manual',
        adminId: actorUid,
        timestamp: nowIso,
        createdAt: serverTimestamp(),
      });
    }
    batch.update(ref, { archived: true, mergedInto: targetGroupId, updatedAt: nowIso });
    await batch.commit();
    return { success: true, movedCount: membersSnap.size };
  }

  throw new Error(`Unsupported group action: ${action}`);
}

export async function assignStudentGroup({
  instituteId,
  studentId,
  studentName = '',
  originalBatch = '',
  trackKey = 'english',
  targetGroupId,
  reason = 'manual_override',
  manualLock = false,
  lockedUntil = null,
  actorUid = 'admin',
}) {
  const instId = requireInstituteId(instituteId);
  if (USE_FUNCTIONS) {
    const fn = httpsCallable(functions, 'assignStudentToSmartGroup');
    const res = await fn({ instituteId: instId, studentId, trackKey, targetGroupId, reason, manualLock, lockedUntil });
    return res.data;
  }

  const nowIso = new Date().toISOString();
  const targetSnap = await getDoc(doc(db, 'smartGroups', targetGroupId));
  if (!targetSnap.exists()) throw new Error('Target group not found.');
  const target = targetSnap.data();
  const docId = `${studentId}__${trackKey}`;
  const membershipRef = doc(db, 'groupMemberships', docId);
  const profileRef = doc(db, 'performanceProfiles', docId);

  await runTransaction(db, async (tx) => {
    const [mSnap, pSnap] = await Promise.all([tx.get(membershipRef), tx.get(profileRef)]);
    const current = mSnap.exists() ? mSnap.data() : null;
    const profile = pSnap.exists() ? pSnap.data() : {};

    tx.set(membershipRef, {
      id: docId,
      instituteId: instId,
      studentId,
      studentName: studentName || current?.studentName || studentId,
      originalBatch: originalBatch || current?.originalBatch || '',
      trackKey,
      language: target.language || 'english',
      keyboardLayout: target.keyboardLayout || 'qwerty',
      groupId: targetGroupId,
      groupName: target.name,
      groupColor: target.color || '#64748b',
      avgNetWpm: profile.avgNetWpm || 0,
      bestVerifiedWpm: profile.bestVerifiedWpm || 0,
      avgAccuracy: profile.avgAccuracy || 0,
      consistency: profile.consistency || 0,
      skillScore: profile.skillScore || 0,
      improvementTrend: profile.improvementTrend || 0,
      assignmentMode: 'manual',
      manualLock: Boolean(manualLock),
      lockedUntil: lockedUntil || null,
      joinedAt: current?.groupId === targetGroupId ? (current.joinedAt || nowIso) : nowIso,
      lastMovedAt: nowIso,
      updatedAt: nowIso,
    }, { merge: true });

    tx.set(doc(collection(db, 'groupMovementHistory')), {
      instituteId: instId,
      studentId,
      studentName: studentName || current?.studentName || studentId,
      trackKey,
      previousGroupId: current?.groupId || null,
      previousGroupName: current?.groupName || 'Unclassified',
      newGroupId: targetGroupId,
      newGroupName: target.name,
      previousSkillScore: profile.skillScore || 0,
      updatedSkillScore: profile.skillScore || 0,
      changeType: 'manual',
      reason: String(reason || 'manual_override'),
      assignmentMode: 'manual',
      adminId: actorUid,
      timestamp: nowIso,
      createdAt: serverTimestamp(),
    });
  });

  return { success: true };
}

export async function saveMatchmakingSettings(instituteId, settings, actorUid = 'admin') {
  const instId = requireInstituteId(instituteId);
  const normalized = normalizeSettings(settings);
  if (USE_FUNCTIONS) {
    const fn = httpsCallable(functions, 'saveSmartGroupSettings');
    const res = await fn({ instituteId: instId, settings: normalized });
    return res.data;
  }
  await setDoc(doc(db, 'matchmakingSettings', instId), {
    ...normalized,
    instituteId: instId,
    updatedBy: actorUid,
    updatedAt: new Date().toISOString(),
  }, { merge: true });
  return { success: true, settings: normalized };
}

export async function persistGeneratedMatches({ instituteId, trackKey = 'english', mode = '1v1', groupSize = 4, profiles, settings, actorUid = 'admin' }) {
  const instId = requireInstituteId(instituteId);
  if (USE_FUNCTIONS) {
    const fn = httpsCallable(functions, 'generateSmartGroupMatches');
    const res = await fn({ instituteId: instId, trackKey, mode, groupSize });
    return res.data;
  }

  const matches = generateCompetitorMatches(profiles, settings, { mode, trackKey, groupSize });
  const batch = writeBatch(db);
  const nowIso = new Date().toISOString();
  for (const m of matches) {
    batch.set(doc(db, 'competitorMatches', `${instId}__${m.id}`), {
      ...m,
      instituteId: instId,
      status: 'suggested',
      generatedBy: actorUid,
      updatedAt: nowIso,
    }, { merge: true });
  }
  if (matches.length > 0) await batch.commit();
  return { success: true, matches };
}

/**
 * Integrates Smart Groups directly with Z Typers' existing competitions collection.
 * Freezes participant IDs and skill snapshots at creation/start so later group moves never affect the match.
 */
export async function createGroupCompetition({
  instituteId,
  title,
  competitionType = 'group',
  group = null,
  secondaryGroup = null,
  originalBatch = '',
  participantProfiles = [],
  duration = 60,
  difficulty = 'medium',
  language = 'english',
  keyboardLayout = 'qwerty',
  backspaceEnabled = true,
  scheduledAt = null,
  startNow = false,
  prize = 0,
  entryFee = 0,
  paragraph = '',
  actorUid = 'admin',
}) {
  const instId = requireInstituteId(instituteId);
  const uniqueIds = [...new Set(participantProfiles.map((p) => p.studentId).filter(Boolean))];
  if (uniqueIds.length < 2) {
    throw new Error('Select at least 2 unique participants for a fair group competition.');
  }

  const nowIso = new Date().toISOString();
  const durationSec = Math.max(15, Number(duration) || 60);
  const skillSnapshots = {};
  for (const p of participantProfiles) {
    if (!p.studentId || skillSnapshots[p.studentId]) continue;
    skillSnapshots[p.studentId] = {
      studentId: p.studentId,
      studentName: p.studentName || p.studentId,
      groupId: p.currentGroupId || group?.id || null,
      groupName: p.currentGroupName || group?.name || null,
      avgNetWpm: p.avgNetWpm || 0,
      avgAccuracy: p.avgAccuracy || 0,
      consistency: p.consistency || 0,
      skillScore: p.skillScore || 0,
      snapshotAt: nowIso,
    };
  }

  const compDoc = {
    title: String(title || `${group?.name || 'Smart Group'} Match`).trim(),
    duration: durationSec,
    difficulty,
    language,
    keyboardLayout,
    paragraph: paragraph.trim() || getParagraphForDuration({ durationSeconds: durationSec, difficulty }),
    backspaceEnabled: backspaceEnabled !== false,
    prize: Math.max(0, Number(prize) || 0),
    entryFee: Math.max(0, Number(entryFee) || 0),
    date: scheduledAt ? String(scheduledAt).slice(0, 10) : nowIso.slice(0, 10),
    scheduledAt: scheduledAt || null,
    status: startNow ? 'active' : 'upcoming',
    startTime: startNow ? new Date() : null,
    endsAt: startNow ? new Date(Date.now() + durationSec * 1000) : null,
    instituteId: instId,
    source: 'smart_groups',
    competitionType,
    groupId: group?.id || null,
    groupName: group?.name || null,
    secondaryGroupId: secondaryGroup?.id || null,
    secondaryGroupName: secondaryGroup?.name || null,
    targetMode: 'students',
    targetBatches: originalBatch ? [originalBatch] : [],
    targetStudents: uniqueIds,
    frozenParticipantIds: uniqueIds,
    skillSnapshots,
    createdBy: actorUid,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const ref = await addDoc(collection(db, 'competitions'), compDoc);
  return { id: ref.id, ...compDoc };
}
