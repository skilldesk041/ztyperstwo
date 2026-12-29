const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

test("Event finalizer persists verified standings and is safe to rerun", async () => {
    assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
    assert.equal(process.env.GCLOUD_PROJECT, "demo-ztypers");
    const { finalizeExpiredEvents } = require("../index.js");
    const { getFirestore, Timestamp } = require("firebase-admin/firestore");
    const db = getFirestore();
    const id = "test-" + randomUUID();
    const competition = db.collection("competitions").doc(id);
    const event = db.collection("events").doc(id);
    const history = db.collection("competition_history").doc("event_" + id);
    const higher = competition.collection("participants").doc("first");
    const provisional = competition.collection("participants").doc("provisional");
    try {
        await Promise.all([
            event.set({ status: "live", competitionId: id }),
            competition.set({
                status: "active", eventId: id, duration: 60,
                startTime: Timestamp.fromMillis(Date.now() - 90_000), finalizedAt: null,
            }),
            higher.set({
                name: "Verified", serverVerified: true, wpm: 44, accuracy: 98,
                score: 43, totalKeystrokes: 220, mistakes: 1, progress: 100, finishedAt: Timestamp.now(),
            }),
            provisional.set({ name: "Provisional", score: 1000, serverVerified: false }),
        ]);
        await finalizeExpiredEvents.run({});
        const first = (await history.get()).data();
        assert.equal(first.participants.length, 1);
        assert.equal(first.participants[0].rank, 1);
        assert.equal(first.participants[0].totalTyped, 220);
        assert.equal((await event.get()).data().status, "completed");
        assert.equal((await competition.get()).data().status, "completed");
        await finalizeExpiredEvents.run({});
        assert.deepEqual((await history.get()).data(), first);
    } finally {
        await Promise.all([higher, provisional, event, competition, history].map(ref => ref.delete()));
    }
});

test("Scheduled recovery accounts for missing submissions without inventing scores", async () => {
    assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
    assert.equal(process.env.GCLOUD_PROJECT, "demo-ztypers");
    const { recordArenaCheckpoint, finalizeExpiredEvents } = require("../index.js");
    const { getFirestore, Timestamp } = require("firebase-admin/firestore");
    const db = getFirestore();
    const id = "recover-" + randomUUID();
    const event = db.collection("events").doc(id);
    const competition = db.collection("competitions").doc(id);
    const history = db.collection("competition_history").doc("event_" + id);
    const enrollment = uid => db.collection("event_enrollments").doc(id + uid);
    const start = Date.now() - 15000;
    const input = {
        auth: { uid: "writer" },
        data: { competitionId:id, sessionId: randomUUID(), keystrokes:[{ key:"a", timestamp:start+200 }] },
    };
    try {
        await Promise.all([
            event.set({status:"live",competitionId:id}),
            competition.set({eventId:id,status:"active",duration:120,startTime:Timestamp.fromMillis(start),
                paragraph:"abc",finalizedAt:null}),
            ...["writer","absent","idle"].map(uid=>enrollment(uid).set({
                eventId:id,ownerUid:uid,name:uid,status:"confirmed",
            })),
        ]);
        await assert.rejects(recordArenaCheckpoint.run({...input,auth:{uid:"outsider"}}));
        await recordArenaCheckpoint.run(input);
        await assert.rejects(recordArenaCheckpoint.run({...input,data:{...input.data,sessionId:randomUUID()}}));
        await recordArenaCheckpoint.run({auth:{uid:"idle"},data:{...input.data,keystrokes:[]}});
        const point = history.collection("checkpoints").doc("writer");
        await point.update({lastSeen:Date.now()-60000});
        await competition.update({endsAt:Timestamp.fromMillis(Date.now()-16000)});
        await assert.rejects(recordArenaCheckpoint.run(input));
        await Promise.all([finalizeExpiredEvents.run({}), finalizeExpiredEvents.run({})]);
        const rows = (await history.get()).data().participants;
        assert.equal(rows.length,3);
        assert.equal(rows[0].id,"writer");
        assert.equal(rows[0].rank,1);
        assert.equal(rows[0].totalTyped,1);
        assert.equal(rows[0].status,"Disconnected");
        assert.equal(rows.find(p=>p.id==="idle").status,"Time Up");
        assert.equal(rows.find(p=>p.id==="absent").status,"Absent");
        for (const row of rows.slice(1)) {
            assert.equal(row.rank,null);
            assert.equal(row.score,undefined);
        }
    } finally {
        await Promise.all([event,competition,...["writer","absent","idle"].map(enrollment)].map(ref=>ref.delete()));
        await db.recursiveDelete(history);
    }
});
