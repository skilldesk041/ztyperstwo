import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, updatePassword, EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { doc, setDoc, getDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';

const ownerUid = 'lWhmwF0P0HclfXlUxRpVTLHsyM32';
import { AuthContext } from './AuthContextStore';

export function AuthProvider({ children }) {
    const [user, setUser] = useState(null);
    const [userData, setUserData] = useState(null);
    const [institute, setInstitute] = useState(null);
    const [loading, setLoading] = useState(true);

    // Fetch or create institute for admin
    const fetchInstitute = async (instituteId) => {
        if (!instituteId) return null;
        try {
            const instDoc = await getDoc(doc(db, 'institutes', instituteId));
            if (instDoc.exists()) {
                const data = { id: instDoc.id, ...instDoc.data() };
                setInstitute(data);
                // Apply branding CSS variables
                if (data.accentColor) {
                    document.documentElement.style.setProperty('--accent-brand', data.accentColor);
                }
                return data;
            }
        } catch (err) {
            console.error('Error fetching institute:', err);
        }
        return null;
    };

    useEffect(() => {
        const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
            if (firebaseUser && !firebaseUser.isAnonymous && firebaseUser.uid !== ownerUid) {
                await signOut(auth);
                return;
            }
            if (firebaseUser?.uid === ownerUid) {
                setUser(firebaseUser);
                try {
                    const userDoc = await getDoc(doc(db, 'users', firebaseUser.uid));
                    if (userDoc.exists()) {
                        const data = userDoc.data();
                        // If old admin account has no instituteId, auto-create one
                        if (!data.instituteId) {
                            const instituteId = firebaseUser.uid;
                            const instData = {
                                name: data.instituteName || 'My Institute',
                                ownerUid: firebaseUser.uid,
                                ownerEmail: firebaseUser.email,
                                accentColor: '',
                                logoUrl: '',
                                createdAt: new Date().toISOString(),
                            };
                            await setDoc(doc(db, 'institutes', instituteId), instData, { merge: true });
                            setInstitute({ id: instituteId, ...instData });
                            // Update user doc with new instituteId
                            const updatedData = { ...data, instituteId };
                            await setDoc(doc(db, 'users', firebaseUser.uid), updatedData, { merge: true });
                            setUserData(updatedData);
                        } else {
                            setUserData(data);
                            await fetchInstitute(data.instituteId);
                        }
                    } else {
                        // Auto-create user doc + institute if missing (first admin)
                        const instituteId = firebaseUser.uid; // use uid as default instituteId
                        const instData = {
                            name: 'My Institute',
                            ownerUid: firebaseUser.uid,
                            ownerEmail: firebaseUser.email,
                            accentColor: '',
                            logoUrl: '',
                            createdAt: new Date().toISOString(),
                        };
                        await setDoc(doc(db, 'institutes', instituteId), instData);
                        setInstitute({ id: instituteId, ...instData });

                        const newData = {
                            name: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Admin',
                            email: firebaseUser.email,
                            role: 'admin',
                            instituteId,
                            bestWPM: 0,
                            totalCompetitions: 0,
                            createdAt: new Date().toISOString(),
                        };
                        await setDoc(doc(db, 'users', firebaseUser.uid), newData);
                        setUserData(newData);
                    }
                } catch (err) {
                    if (auth.currentUser?.uid !== firebaseUser.uid) return;
                    setUser(null);
                    setUserData(null);
                    setInstitute(null);
                    if (err.code !== 'permission-denied') console.error('Admin profile unavailable:', err.code);
                }
            } else {
                setUser(null);
                setUserData(null);
                setInstitute(null);
            }
            setLoading(false);
        });
        return () => unsubscribe();
    }, []);

    const login = async (email, password) => {
        const { user: account } = await signInWithEmailAndPassword(auth, email, password);
        if (account.uid !== ownerUid) {
            await signOut(auth);
            throw new Error('Only the site administrator can sign in here.');
        }
        return account;
    };

    const logout = async () => {
        await signOut(auth);
        setUser(null);
        setUserData(null);
        setInstitute(null);
        document.documentElement.style.removeProperty('--accent-brand');
    };

    const changePassword = async (currentPw, newPw) => {
        if (!user) throw new Error('Not logged in');
        const credential = EmailAuthProvider.credential(user.email, currentPw);
        await reauthenticateWithCredential(user, credential);
        await updatePassword(user, newPw);
    };

    const updateInstitute = async (updates) => {
        if (!userData?.instituteId) return;
        await setDoc(doc(db, 'institutes', userData.instituteId), updates, { merge: true });
        setInstitute(prev => ({ ...prev, ...updates }));
        if (updates.accentColor) {
            document.documentElement.style.setProperty('--accent-brand', updates.accentColor);
        }
    };

    const isAdmin = () => user?.uid === ownerUid && ['admin', 'superadmin'].includes(userData?.role);

    const isSuperAdmin = async () => {
        if (!user) return false;
        try {
            const token = await user.getIdTokenResult();
            return token.claims.role === 'superadmin';
        } catch { return false; }
    };

    const value = {
        user,
        userData,
        institute,
        loading,
        login,

        logout,
        isAdmin,
        isSuperAdmin,
        changePassword,
        updateInstitute,
        fetchInstitute,
    };

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}


