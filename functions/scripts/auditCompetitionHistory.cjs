// Read-only duplicate review. No data is modified, even with production credentials.
const {initializeApp} = require("firebase-admin/app");
const {getFirestore} = require("firebase-admin/firestore");
const projectId = process.argv[2];
if (!projectId) throw Error("Specify the exact project ID to audit.");
const db = getFirestore(initializeApp({projectId}));
async function audit() {
    const records = new Map();
    const query = db.collection("competition_history").select("competitionId","startedAt","endedAt","source","instituteId","finalizedAt");
    for await (const doc of query.stream()) {
        const row = doc.data();
        const start = row.startedAt?.toMillis?.() ?? Date.parse(row.startedAt);
        const key = row.competitionId ? "event_" + row.competitionId :
            Number.isFinite(start) ? "playground_" + new Date(start).toISOString() : null;
        if (!key) {
            console.log(JSON.stringify({id:doc.id,status:"manual review: missing stable identifier"}));
            continue;
        }
        const group = records.get(key) || [];
        group.push({id:doc.id,finalized:Boolean(row.finalizedAt),instituteId:row.instituteId || null});
        records.set(key,group);
    }
    for(const [key,rows] of records) {
        if(rows.length>1 || rows[0].id!==key) console.log(JSON.stringify({key,rows}));
    }
}
audit().catch(error=>{console.error(error.message);process.exitCode=1});
