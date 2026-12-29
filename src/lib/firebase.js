import { initializeApp } from 'firebase/app';
import { initializeFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { getAnalytics, isSupported } from 'firebase/analytics';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';

const firebaseConfig = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyC5WVfLTx8LgF0HS2bTjqN85XREVMstNjU",
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "ztypers-testing.firebaseapp.com",
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "ztypers-testing",
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "ztypers-testing.firebasestorage.app",
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "756104828958",
    appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:756104828958:web:4601fd8a7b5ff645dd760f",
    measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || "G-GFJHYNDJHG",
};

const emulatorMode = import.meta.env.MODE === "emulator" ||
    (import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATOR === "true");
const app = initializeApp(emulatorMode ? { projectId: "demo-ztypers", apiKey: "demo-key" } : firebaseConfig);
const customDbId = emulatorMode ? undefined : import.meta.env.VITE_FIREBASE_DATABASE_ID;
// Named app keeps student tokens and Firestore connections independent of admin sign-in.
const studentApp = initializeApp(app.options, 'playground-student');
export const studentAuth = getAuth(studentApp);
export const studentFunctions = getFunctions(studentApp, 'asia-south1');
export const studentDb = initializeFirestore(studentApp, {
    experimentalAutoDetectLongPolling: true,
    ignoreUndefinedProperties: true,
}, customDbId || '(default)');

export const db = customDbId
    ? initializeFirestore(app, { experimentalAutoDetectLongPolling: true, ignoreUndefinedProperties: true }, customDbId)
    : initializeFirestore(app, { experimentalAutoDetectLongPolling: true, ignoreUndefinedProperties: true });
export const auth = getAuth(app);
export const functions = getFunctions(app, 'asia-south1');

if (emulatorMode) {
    connectFirestoreEmulator(studentDb, '127.0.0.1', 8080);
    connectAuthEmulator(studentAuth, 'http://127.0.0.1:9099');
    connectFunctionsEmulator(studentFunctions, '127.0.0.1', 5001);
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    connectAuthEmulator(auth, 'http://127.0.0.1:9099');
    connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

// Initialize Analytics only in browser (not SSR)
/** @type {import('firebase/analytics').Analytics | null} */
export let analytics = null;
if (!emulatorMode) isSupported().then(supported => {
    if (supported) analytics = getAnalytics(app);
});

export default app;
