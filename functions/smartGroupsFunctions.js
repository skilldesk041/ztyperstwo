const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { FieldValue } = require("firebase-admin/firestore");

let enginePromise;
function getEngine() {
    if (!enginePromise) enginePromise = import("./smartGroupsEngine.mjs");
    return enginePromise;
}

function assertAdmin(request) {
    if (!request.auth) throw new HttpsError("unauthenticated", "Authentication required.");
    const role = request.auth.token?.role;
    if (role !== "admin" && role !== "superadmin") {
        throw new HttpsError("permission-denied", "Admin privileges required.");
    }
    return {
        uid: request.auth.uid,
        role,
        instituteId: request.auth.token?.instituteId || request.auth.uid,
    };
}

function resolveInstituteId(caller, requestedInstituteId) {
    if (caller.role === "superadmin" && requestedInstituteId) return String(requestedInstituteId);
    if (requestedInstituteId && requestedInstituteId !== caller.instituteId) {
        throw new HttpsError("permission-denied", "Cross-institute access denied.");
    }
    return caller.instituteId;
}

function registerSmartGroupFunctions({ db, ALLOWED_CORS_ORIGINS }) {
    const opts = { region: "asia-south1", cors: ALLOWED_CORS_ORIGINS };

    async function loadInstituteSettings(instituteId, engine) {
        const snap = await db.collection("matchmakingSettings").doc(instituteId).get();
        return engine.normalizeSettings(snap.exists ? snap.data() : {});
    }

    async function ensureGroupsForTrack(instituteId, trackKey, engine) {
        const existing = await db.collection("smartGroups")
            .where("instituteId", "==", instituteId)
            .where("trackKey", "==", trackKey)
            .get();
        if (!existing.empty) {
            return existing.docs.map((d) => ({ id: d.id, ...d.data() }));
        }
        const defaults = engine.buildDefaultGroups(instituteId, trackKey);
        const batch = db.batch();
        for (const group of defaults) {
            batch.set(db.collection("smartGroups").doc(group.id), group, { merge: true });
        }
        await batch.commit();
        return defaults;
    }

    async function collectActiveCompetitionStudentIds(instituteId) {
        const activeIds = new Set();
        const activeSnap = await db.collection("competitions")
            .where("instituteId", "==", instituteId)
            .where("status", "==", "active")
            .get();
        for (const comp of activeSnap.docs) {
            const data = comp.data() || {};
            for (const pid of (data.frozenParticipantIds || data.targetStudents || [])) {
                activeIds.add(pid);
            }
        }
        return activeIds;
    }

    async function gatherVerifiedResultsForStudent(studentDoc, instituteId) {
        const studentId = studentDoc.id;
        const code = studentDoc.data()?.studentId || studentId;
        const results = [];

        const logsSnap = await db.collection("session_logs")
            .where("studentId", "in", code !== studentId ? [studentId, code] : [studentId])
            .limit(100)
            .get();
        for (const d of logsSnap.docs) {
            const row = d.data() || {};
            if (row.instituteId && row.instituteId !== instituteId) continue;
            results.push({
                id: `session_${d.id}`,
                ...row,
                verified: row.serverVerified === true || row.verified === true || row.type === "competition",
                completed: true,
            });
        }

        const historySnap = await db.collection("competition_history")
            .where("instituteId", "==", instituteId)
            .limit(50)
            .get();
        for (const h of historySnap.docs) {
            const data = h.data() || {};
            const participants = Array.isArray(data.participants) ? data.participants : [];
            const match = participants.find((p) => p.id === studentId || p.studentId === code || p.studentId === studentId);
            if (!match) continue;
            results.push({
                id: `history_${h.id}`,
                source: "competition_history",
                type: "competition",
                isCompetition: true,
                verified: true,
                serverVerified: Boolean(match.serverVerified ?? data.finalizedAt),
                wpm: Number(match.wpm) || 0,
                accuracy: Number(match.accuracy) || 0,
                duration: Number(data.duration) || 60,
                difficulty: data.difficulty || "medium",
                language: data.language || "english",
                keyboardLayout: data.keyboardLayout || "",
                disqualified: Boolean(match.disqualified),
                completed: match.finished !== false,
                completedAt: data.endedAt || data.startedAt || null,
            });
        }
        return results;
    }

    async function reconcileStudentTrack({ studentDoc, instituteId, trackKey, settings, groups, activeIds, actorUid, dryRun, engine }) {
        const results = await gatherVerifiedResultsForStudent(studentDoc, instituteId);
        const sData = studentDoc.data() || {};
        const profile = engine.calculateStudentProfile(results, settings, {
            studentId: studentDoc.id,
            studentName: sData.name || sData.studentId || studentDoc.id,
            originalBatch: sData.batch || "",
            instituteId,
            trackKey,
        });

        const profileId = `${studentDoc.id}__${trackKey}`;
        const membershipId = `${studentDoc.id}__${trackKey}`;
        const targetGroup = engine.resolveTargetGroup(profile, groups, settings);

        if (dryRun) {
            const currentSnap = await db.collection("groupMemberships").doc(membershipId).get();
            const current = currentSnap.exists ? currentSnap.data() : null;
            const decision = engine.evaluateMembershipTransition(current, targetGroup, profile, settings, {
                groups,
                hasActiveCompetition: activeIds.has(studentDoc.id),
            });
            return { profile, targetGroup, current, decision };
        }

        const profileRef = db.collection("performanceProfiles").doc(profileId);
        const membershipRef = db.collection("groupMemberships").doc(membershipId);

        const txResult = await db.runTransaction(async (tx) => {
            const [prevProfileSnap, currentSnap] = await Promise.all([
                tx.get(profileRef),
                tx.get(membershipRef),
            ]);
            const prevProfile = prevProfileSnap.exists ? prevProfileSnap.data() : null;
            const current = currentSnap.exists ? currentSnap.data() : null;

            const decision = engine.evaluateMembershipTransition(current, targetGroup, profile, settings, {
                groups,
                hasActiveCompetition: activeIds.has(studentDoc.id),
            });

            tx.set(profileRef, {
                ...profile,
                id: profileId,
                currentGroupId: decision.shouldChange ? targetGroup.id : (current?.groupId || targetGroup?.id || null),
                currentGroupName: decision.shouldChange ? targetGroup.name : (current?.groupName || targetGroup?.name || "Unclassified"),
                updatedAtServer: FieldValue.serverTimestamp(),
            }, { merge: true });

            if (decision.shouldChange && targetGroup) {
                const nowIso = new Date().toISOString();
                tx.set(membershipRef, {
                    id: membershipId,
                    instituteId,
                    studentId: studentDoc.id,
                    studentName: profile.studentName,
                    originalBatch: profile.originalBatch,
                    trackKey,
                    language: profile.language,
                    keyboardLayout: profile.keyboardLayout,
                    groupId: targetGroup.id,
                    groupName: targetGroup.name,
                    groupColor: targetGroup.color || "#64748b",
                    avgNetWpm: profile.avgNetWpm,
                    bestVerifiedWpm: profile.bestVerifiedWpm,
                    avgAccuracy: profile.avgAccuracy,
                    consistency: profile.consistency,
                    skillScore: profile.skillScore,
                    improvementTrend: profile.improvementTrend,
                    assignmentMode: "automatic",
                    manualLock: current?.manualLock === true,
                    lockedUntil: current?.lockedUntil || null,
                    joinedAt: current?.groupId === targetGroup.id ? (current.joinedAt || nowIso) : nowIso,
                    lastMovedAt: nowIso,
                    updatedAt: nowIso,
                }, { merge: true });

                const historyRef = db.collection("groupMovementHistory").doc();
                tx.set(historyRef, {
                    instituteId,
                    studentId: studentDoc.id,
                    studentName: profile.studentName,
                    trackKey,
                    previousGroupId: current?.groupId || null,
                    previousGroupName: current?.groupName || "Unclassified",
                    newGroupId: targetGroup.id,
                    newGroupName: targetGroup.name,
                    previousSkillScore: prevProfile?.skillScore ?? 0,
                    updatedSkillScore: profile.skillScore,
                    changeType: decision.changeType,
                    reason: decision.reason,
                    assignmentMode: "automatic",
                    adminId: actorUid || "system",
                    timestamp: nowIso,
                    createdAt: FieldValue.serverTimestamp(),
                });
            } else if (current) {
                tx.set(membershipRef, {
                    avgNetWpm: profile.avgNetWpm,
                    bestVerifiedWpm: profile.bestVerifiedWpm,
                    avgAccuracy: profile.avgAccuracy,
                    consistency: profile.consistency,
                    skillScore: profile.skillScore,
                    improvementTrend: profile.improvementTrend,
                    updatedAt: new Date().toISOString(),
                }, { merge: true });
            }

            return { decision, profile };
        });

        return txResult;
    }

    const reconcileSmartGroups = onCall(opts, async (request) => {
        const caller = assertAdmin(request);
        const engine = await getEngine();
        const instituteId = resolveInstituteId(caller, request.data?.instituteId);
        const trackKey = request.data?.trackKey || "english";
        const dryRun = Boolean(request.data?.dryRun);
        const previewSettings = request.data?.settingsOverride
            ? engine.normalizeSettings(request.data.settingsOverride)
            : await loadInstituteSettings(instituteId, engine);

        const groups = await ensureGroupsForTrack(instituteId, trackKey, engine);
        const [studentsSnap, activeIds] = await Promise.all([
            db.collection("students").where("instituteId", "==", instituteId).get(),
            collectActiveCompetitionStudentIds(instituteId),
        ]);

        const summary = { initial: 0, promotions: 0, reassignments: 0, blocked: 0, deferred: 0, unchanged: 0, total: studentsSnap.size, changes: [] };
        for (const studentDoc of studentsSnap.docs) {
            const res = await reconcileStudentTrack({
                studentDoc,
                instituteId,
                trackKey,
                settings: previewSettings,
                groups,
                activeIds,
                actorUid: caller.uid,
                dryRun,
                engine,
            });
            const ct = res.decision?.changeType || "unchanged";
            if (ct === "initial") summary.initial++;
            else if (ct === "promotion") summary.promotions++;
            else if (ct === "reassignment") summary.reassignments++;
            else if (ct === "blocked") summary.blocked++;
            else if (ct === "deferred") summary.deferred++;
            else summary.unchanged++;

            if (res.decision?.shouldChange || (dryRun && ct !== "unchanged")) {
                summary.changes.push({
                    studentId: studentDoc.id,
                    studentName: res.profile.studentName,
                    fromGroupName: res.current?.groupName || "Unclassified",
                    toGroupName: res.targetGroup?.name || "Unclassified",
                    changeType: ct,
                    reason: res.decision?.reason,
                    avgNetWpm: res.profile.avgNetWpm,
                    skillScore: res.profile.skillScore,
                });
            }
        }
        return { success: true, dryRun, summary };
    });

    const manageSmartGroup = onCall(opts, async (request) => {
        const caller = assertAdmin(request);
        const engine = await getEngine();
        const instituteId = resolveInstituteId(caller, request.data?.instituteId);
        const { action, groupId, payload = {} } = request.data || {};
        const nowIso = new Date().toISOString();

        if (action === "create") {
            const trackKey = payload.trackKey || "english";
            const meta = engine.getTrackMeta(trackKey);
            const name = String(payload.name || "").trim();
            if (!name) throw new HttpsError("invalid-argument", "Group name is required.");
            const ref = db.collection("smartGroups").doc();
            const docData = {
                id: ref.id,
                instituteId,
                name,
                slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || ref.id,
                trackKey: meta.key,
                language: meta.language,
                keyboardLayout: meta.layout,
                minWpm: Math.max(0, Number(payload.minWpm) || 0),
                maxWpm: payload.maxWpm === "" || payload.maxWpm == null ? null : Number(payload.maxWpm),
                minAccuracy: Math.max(0, Math.min(100, Number(payload.minAccuracy) || 0)),
                order: Number(payload.order) || 10,
                color: String(payload.color || "#2563eb"),
                description: String(payload.description || ""),
                isProvisional: false,
                isDefault: false,
                archived: false,
                createdAt: nowIso,
                updatedAt: nowIso,
            };
            await ref.set(docData);
            return { success: true, group: docData };
        }

        if (!groupId) throw new HttpsError("invalid-argument", "groupId is required.");
        const ref = db.collection("smartGroups").doc(groupId);
        const snap = await ref.get();
        if (!snap.exists || snap.data().instituteId !== instituteId) {
            throw new HttpsError("not-found", "Group not found.");
        }

        if (action === "update" || action === "rename") {
            const updates = { updatedAt: nowIso };
            if (payload.name != null) updates.name = String(payload.name).trim();
            if (payload.description != null) updates.description = String(payload.description);
            if (payload.color != null) updates.color = String(payload.color);
            if (payload.minWpm != null) updates.minWpm = Math.max(0, Number(payload.minWpm) || 0);
            if ("maxWpm" in payload) updates.maxWpm = payload.maxWpm === "" || payload.maxWpm == null ? null : Number(payload.maxWpm);
            if (payload.minAccuracy != null) updates.minAccuracy = Math.max(0, Math.min(100, Number(payload.minAccuracy) || 0));
            if (payload.order != null) updates.order = Number(payload.order) || 0;
            await ref.update(updates);
            return { success: true };
        }

        if (action === "archive") {
            await ref.update({ archived: Boolean(payload.archived ?? true), updatedAt: nowIso });
            return { success: true };
        }

        if (action === "merge") {
            const targetGroupId = payload.targetGroupId;
            if (!targetGroupId || targetGroupId === groupId) {
                throw new HttpsError("invalid-argument", "Valid targetGroupId required.");
            }
            const targetSnap = await db.collection("smartGroups").doc(targetGroupId).get();
            if (!targetSnap.exists || targetSnap.data().instituteId !== instituteId) {
                throw new HttpsError("not-found", "Target group not found.");
            }
            const target = targetSnap.data();
            const membersSnap = await db.collection("groupMemberships")
                .where("instituteId", "==", instituteId)
                .where("groupId", "==", groupId)
                .get();
            const batch = db.batch();
            for (const mDoc of membersSnap.docs) {
                const m = mDoc.data();
                batch.update(mDoc.ref, {
                    groupId: targetGroupId,
                    groupName: target.name,
                    groupColor: target.color || "#64748b",
                    lastMovedAt: nowIso,
                    updatedAt: nowIso,
                });
                const hRef = db.collection("groupMovementHistory").doc();
                batch.set(hRef, {
                    instituteId,
                    studentId: m.studentId,
                    studentName: m.studentName || m.studentId,
                    trackKey: m.trackKey,
                    previousGroupId: groupId,
                    previousGroupName: snap.data().name,
                    newGroupId: targetGroupId,
                    newGroupName: target.name,
                    previousSkillScore: m.skillScore || 0,
                    updatedSkillScore: m.skillScore || 0,
                    changeType: "merge",
                    reason: "group_merged",
                    assignmentMode: "manual",
                    adminId: caller.uid,
                    timestamp: nowIso,
                    createdAt: FieldValue.serverTimestamp(),
                });
            }
            batch.update(ref, { archived: true, mergedInto: targetGroupId, updatedAt: nowIso });
            await batch.commit();
            return { success: true, movedCount: membersSnap.size };
        }

        throw new HttpsError("invalid-argument", `Unsupported action: ${action}`);
    });

    const assignStudentToSmartGroup = onCall(opts, async (request) => {
        const caller = assertAdmin(request);
        const instituteId = resolveInstituteId(caller, request.data?.instituteId);
        const { studentId, trackKey = "english", targetGroupId, reason = "manual_override", manualLock = false, lockedUntil = null } = request.data || {};
        if (!studentId || !targetGroupId) {
            throw new HttpsError("invalid-argument", "studentId and targetGroupId are required.");
        }

        const nowIso = new Date().toISOString();
        const studentSnap = await db.collection("students").doc(studentId).get();
        if (!studentSnap.exists || studentSnap.data().instituteId !== instituteId) {
            throw new HttpsError("not-found", "Student not found.");
        }
        const targetSnap = await db.collection("smartGroups").doc(targetGroupId).get();
        if (!targetSnap.exists || targetSnap.data().instituteId !== instituteId) {
            throw new HttpsError("not-found", "Target group not found.");
        }
        const target = targetSnap.data();
        const membershipId = `${studentId}__${trackKey}`;
        const membershipRef = db.collection("groupMemberships").doc(membershipId);
        const profileRef = db.collection("performanceProfiles").doc(membershipId);

        await db.runTransaction(async (tx) => {
            const [mSnap, pSnap] = await Promise.all([tx.get(membershipRef), tx.get(profileRef)]);
            const current = mSnap.exists ? mSnap.data() : null;
            const profile = pSnap.exists ? pSnap.data() : {};
            tx.set(membershipRef, {
                id: membershipId,
                instituteId,
                studentId,
                studentName: studentSnap.data().name || studentId,
                originalBatch: studentSnap.data().batch || "",
                trackKey,
                language: target.language || "english",
                keyboardLayout: target.keyboardLayout || "qwerty",
                groupId: targetGroupId,
                groupName: target.name,
                groupColor: target.color || "#64748b",
                avgNetWpm: profile.avgNetWpm || 0,
                bestVerifiedWpm: profile.bestVerifiedWpm || 0,
                avgAccuracy: profile.avgAccuracy || 0,
                consistency: profile.consistency || 0,
                skillScore: profile.skillScore || 0,
                improvementTrend: profile.improvementTrend || 0,
                assignmentMode: "manual",
                manualLock: Boolean(manualLock),
                lockedUntil: lockedUntil || null,
                joinedAt: current?.groupId === targetGroupId ? (current.joinedAt || nowIso) : nowIso,
                lastMovedAt: nowIso,
                updatedAt: nowIso,
            }, { merge: true });

            tx.set(db.collection("groupMovementHistory").doc(), {
                instituteId,
                studentId,
                studentName: studentSnap.data().name || studentId,
                trackKey,
                previousGroupId: current?.groupId || null,
                previousGroupName: current?.groupName || "Unclassified",
                newGroupId: targetGroupId,
                newGroupName: target.name,
                previousSkillScore: profile.skillScore || 0,
                updatedSkillScore: profile.skillScore || 0,
                changeType: "manual",
                reason: String(reason || "manual_override"),
                assignmentMode: "manual",
                adminId: caller.uid,
                timestamp: nowIso,
                createdAt: FieldValue.serverTimestamp(),
            });
        });

        return { success: true };
    });

    const saveSmartGroupSettings = onCall(opts, async (request) => {
        const caller = assertAdmin(request);
        const engine = await getEngine();
        const instituteId = resolveInstituteId(caller, request.data?.instituteId);
        const normalized = engine.normalizeSettings(request.data?.settings || {});
        await db.collection("matchmakingSettings").doc(instituteId).set({
            ...normalized,
            instituteId,
            updatedBy: caller.uid,
            updatedAt: new Date().toISOString(),
        }, { merge: true });
        return { success: true, settings: normalized };
    });

    const generateSmartGroupMatches = onCall(opts, async (request) => {
        const caller = assertAdmin(request);
        const engine = await getEngine();
        const instituteId = resolveInstituteId(caller, request.data?.instituteId);
        const { trackKey = "english", mode = "1v1", groupSize = 4 } = request.data || {};
        const settings = await loadInstituteSettings(instituteId, engine);
        const profilesSnap = await db.collection("performanceProfiles")
            .where("instituteId", "==", instituteId)
            .where("trackKey", "==", trackKey)
            .get();
        const profiles = profilesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const matches = engine.generateCompetitorMatches(profiles, settings, { mode, trackKey, groupSize });

        const batch = db.batch();
        const nowIso = new Date().toISOString();
        for (const m of matches) {
            batch.set(db.collection("competitorMatches").doc(`${instituteId}__${m.id}`), {
                ...m,
                instituteId,
                status: "suggested",
                generatedBy: caller.uid,
                updatedAt: nowIso,
            }, { merge: true });
        }
        await batch.commit();
        return { success: true, matches };
    });

    const scheduledSmartGroupsReconciliation = onSchedule({ schedule: "every 24 hours", region: "asia-south1" }, async () => {
        const engine = await getEngine();
        const settingsSnap = await db.collection("matchmakingSettings").where("autoGroupingEnabled", "==", true).get();
        for (const sDoc of settingsSnap.docs) {
            const instituteId = sDoc.id;
            const settings = engine.normalizeSettings(sDoc.data());
            const groups = await ensureGroupsForTrack(instituteId, "english", engine);
            const [studentsSnap, activeIds] = await Promise.all([
                db.collection("students").where("instituteId", "==", instituteId).get(),
                collectActiveCompetitionStudentIds(instituteId),
            ]);
            for (const studentDoc of studentsSnap.docs) {
                await reconcileStudentTrack({
                    studentDoc,
                    instituteId,
                    trackKey: "english",
                    settings,
                    groups,
                    activeIds,
                    actorUid: "scheduler",
                    dryRun: false,
                    engine,
                });
            }
        }
    });

    return {
        reconcileSmartGroups,
        manageSmartGroup,
        assignStudentToSmartGroup,
        saveSmartGroupSettings,
        generateSmartGroupMatches,
        scheduledSmartGroupsReconciliation,
    };
}

module.exports = { registerSmartGroupFunctions };
