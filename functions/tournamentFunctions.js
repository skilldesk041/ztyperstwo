const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { FieldValue } = require("firebase-admin/firestore");

let enginePromise;
function getEngine() {
    if (!enginePromise) enginePromise = import("./tournamentEngine.mjs");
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

function registerTournamentFunctions({ db, ALLOWED_CORS_ORIGINS }) {
    const opts = { region: "asia-south1", cors: ALLOWED_CORS_ORIGINS };

    const transitionTournamentMatchState = onCall(opts, async (request) => {
        const caller = assertAdmin(request);
        const engine = await getEngine();
        const { tournamentId, matchId, nextState, reason = "" } = request.data || {};
        if (!tournamentId || !matchId || !nextState) {
            throw new HttpsError("invalid-argument", "tournamentId, matchId, and nextState are required.");
        }

        const tRef = db.collection("tournaments").doc(tournamentId);
        const mRef = db.collection("tournamentMatches").doc(`${tournamentId}__${matchId}`);

        await db.runTransaction(async (tx) => {
            const [tSnap, mSnap] = await Promise.all([tx.get(tRef), tx.get(mRef)]);
            if (!tSnap.exists) throw new HttpsError("not-found", "Tournament not found.");
            resolveInstituteId(caller, tSnap.data().instituteId);
            if (!mSnap.exists) throw new HttpsError("not-found", "Match not found.");
            const match = mSnap.data();
            if (!engine.canTransitionMatchState(match.state, nextState)) {
                throw new HttpsError("failed-precondition", `Cannot transition match from ${match.state} to ${nextState}.`);
            }
            const patch = { state: nextState, updatedAt: new Date().toISOString() };
            if (nextState === "live" && !match.startedAt) {
                const startMs = Date.now();
                const duration = Number(match.duration) || 300;
                patch.startedAt = new Date(startMs).toISOString();
                patch.endsAt = new Date(startMs + duration * 1000).toISOString();
                patch.rosterFrozen = true;
            }
            if (nextState === "submission_closed") {
                patch.closedAt = new Date().toISOString();
            }
            tx.update(mRef, patch);
            tx.set(db.collection("tournamentAuditLogs").doc(), {
                instituteId: tSnap.data().instituteId,
                tournamentId,
                matchId,
                action: "MATCH_STATE_TRANSITION",
                fromState: match.state,
                toState: nextState,
                reason: String(reason || ""),
                actorUid: caller.uid,
                timestamp: new Date().toISOString(),
                createdAt: FieldValue.serverTimestamp(),
            });
        });
        return { success: true };
    });

    const finalizeTournamentMatch = onCall(opts, async (request) => {
        const caller = assertAdmin(request);
        const engine = await getEngine();
        const { tournamentId, matchId } = request.data || {};
        if (!tournamentId || !matchId) {
            throw new HttpsError("invalid-argument", "tournamentId and matchId are required.");
        }

        const tRef = db.collection("tournaments").doc(tournamentId);
        const mRef = db.collection("tournamentMatches").doc(`${tournamentId}__${matchId}`);
        const resRef = db.collection("teamResults").doc(`${tournamentId}__${matchId}`);

        const outcome = await db.runTransaction(async (tx) => {
            const [tSnap, mSnap, existingResult] = await Promise.all([
                tx.get(tRef),
                tx.get(mRef),
                tx.get(resRef),
            ]);
            if (!tSnap.exists) throw new HttpsError("not-found", "Tournament not found.");
            const tournament = tSnap.data();
            resolveInstituteId(caller, tournament.instituteId);
            if (!mSnap.exists) throw new HttpsError("not-found", "Match not found.");
            if (existingResult.exists) {
                return { alreadyFinalized: true, result: existingResult.data() };
            }
            const match = mSnap.data();
            if (!match.teamAId || !match.teamBId) {
                throw new HttpsError("failed-precondition", "Both teams must be assigned before finalization.");
            }

            const attemptsSnap = await tx.get(
                db.collection("matchAttempts")
                    .where("tournamentId", "==", tournamentId)
                    .where("matchId", "==", matchId),
            );
            const attempts = attemptsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
            const teamAAttempts = attempts.filter((a) => a.teamId === match.teamAId);
            const teamBAttempts = attempts.filter((a) => a.teamId === match.teamBId);

            const scoringOpts = {
                scoringMethod: tournament.scoringMethod || "combined_net_wpm",
                expectedSquadSize: Number(match.playingSquadSize) || Math.max(teamAAttempts.length, teamBAttempts.length, 1),
                normalizeUnequalSquads: Boolean(tournament.normalizeUnequalSquads),
            };
            const teamAResult = engine.calculateTeamScore(teamAAttempts, scoringOpts);
            const teamBResult = engine.calculateTeamScore(teamBAttempts, scoringOpts);
            const decision = engine.decideMatchWinner(teamAResult, teamBResult, match.teamAId, match.teamBId);

            const nowIso = new Date().toISOString();
            const winnerTeamName = decision.winnerTeamId === match.teamAId
                ? match.teamAName
                : decision.winnerTeamId === match.teamBId
                    ? match.teamBName
                    : null;
            const loserTeamName = decision.loserTeamId === match.teamAId
                ? match.teamAName
                : decision.loserTeamId === match.teamBId
                    ? match.teamBName
                    : null;

            const snapshot = {
                id: `${tournamentId}__${matchId}`,
                instituteId: tournament.instituteId,
                tournamentId,
                matchId,
                roundName: match.roundName || "",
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
                verifiedBy: caller.uid,
                finalizedAt: FieldValue.serverTimestamp(),
            };
            tx.set(resRef, snapshot);

            tx.update(mRef, {
                state: engine.MATCH_STATES.COMPLETED,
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

            if (tournament.autoAdvance !== false && decision.winnerTeamId) {
                const allMatchesSnap = await tx.get(
                    db.collection("tournamentMatches").where("tournamentId", "==", tournamentId),
                );
                for (const docSnap of allMatchesSnap.docs) {
                    const fx = docSnap.data();
                    const patch = {};
                    if (fx.sourceMatchAId === matchId) {
                        patch.teamAId = fx.sourceAUsesLoser ? decision.loserTeamId : decision.winnerTeamId;
                        patch.teamAName = fx.sourceAUsesLoser ? loserTeamName : winnerTeamName;
                    }
                    if (fx.sourceMatchBId === matchId) {
                        patch.teamBId = fx.sourceBUsesLoser ? decision.loserTeamId : decision.winnerTeamId;
                        patch.teamBName = fx.sourceBUsesLoser ? loserTeamName : winnerTeamName;
                    }
                    if (Object.keys(patch).length > 0) {
                        patch.updatedAt = nowIso;
                        tx.update(docSnap.ref, patch);
                    }
                }
            }

            tx.set(db.collection("tournamentAuditLogs").doc(), {
                instituteId: tournament.instituteId,
                tournamentId,
                matchId,
                action: "MATCH_FINALIZED",
                winnerTeamId: decision.winnerTeamId,
                decisionReason: decision.decisionReason,
                actorUid: caller.uid,
                timestamp: nowIso,
                createdAt: FieldValue.serverTimestamp(),
            });

            return { alreadyFinalized: false, result: snapshot };
        });

        return { success: true, ...outcome };
    });

    const scheduledTournamentReconciliation = onSchedule({ schedule: "every 5 minutes", region: "asia-south1" }, async () => {
        const engine = await getEngine();
        const liveSnap = await db.collection("tournamentMatches").where("state", "==", "live").get();
        const nowMs = Date.now();
        for (const docSnap of liveSnap.docs) {
            const match = docSnap.data();
            const endMs = match.endsAt ? Date.parse(match.endsAt) : NaN;
            if (Number.isFinite(endMs) && nowMs >= endMs + 15000) {
                await docSnap.ref.update({
                    state: engine.MATCH_STATES.SUBMISSION_CLOSED,
                    closedAt: new Date(nowMs).toISOString(),
                    updatedAt: new Date(nowMs).toISOString(),
                });
            }
        }
    });

    return {
        transitionTournamentMatchState,
        finalizeTournamentMatch,
        scheduledTournamentReconciliation,
    };
}

module.exports = { registerTournamentFunctions };
