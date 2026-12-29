import { after, before, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';

let environment;
before(async () => {
    environment = await initializeTestEnvironment({
        projectId: 'demo-ztypers',
        firestore: { host: '127.0.0.1', port: 8080, rules: await readFile('firestore.rules', 'utf8') },
    });
});
after(async () => environment?.cleanup());

test('Event telemetry accepts an active timestamp and rejects an expired deadline', async () => {
    await environment.withSecurityRulesDisabled(async context => {
        const db = context.firestore();
        const now = Date.now();
        await setDoc(doc(db, 'competitions', 'in-window'), {
            status: 'active', duration: 60, startTime: Timestamp.fromMillis(now - 1000),
        });
        await setDoc(doc(db, 'competitions', 'expired'), {
            status: 'active', duration: 60, startTime: Timestamp.fromMillis(now - 70_000),
        });
    });
    const db = environment.authenticatedContext('participant').firestore();
    const sample = () => ({ lastUpdate: serverTimestamp(), wpm: 10 });
    await assertSucceeds(setDoc(doc(db, 'competitions/in-window/participants/participant'), sample()));
    await assertFails(setDoc(doc(db, 'competitions/expired/participants/participant'), sample()));
});

test('Arena history is immutable and submitted text is restricted to the organizer', async () => {
    const path = 'competition_history/event_arena';
    const review = path + '/review/participant';
    const sample = path + '/performance/participant';
    await environment.withSecurityRulesDisabled(async context => {
        const db = context.firestore();
        await setDoc(doc(db, review), { instituteId: 'organizer', submittedText: 'test' });
        await setDoc(doc(db, sample), { samples: [] });
    });
    const viewer = environment.unauthenticatedContext().firestore();
    const owner = environment.authenticatedContext('organizer', { role: 'admin' }).firestore();
    const outsider = environment.authenticatedContext('other', { role: 'admin' }).firestore();
    await assertFails(getDoc(doc(viewer, review)));
    await assertFails(getDoc(doc(outsider, review)));
    await assertSucceeds(getDoc(doc(owner, review)));
    await assertFails(setDoc(doc(owner, path), { participants: [] }));
    await assertFails(getDoc(doc(viewer, sample)));
    await environment.withSecurityRulesDisabled(context =>
        setDoc(doc(context.firestore(), path), { finalizedAt: serverTimestamp() }));
    await assertSucceeds(getDoc(doc(viewer, sample)));
    await assertFails(setDoc(doc(owner, sample), { samples: [] }));
});
