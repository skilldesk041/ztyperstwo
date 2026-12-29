import { createContext, useContext } from 'react';
export const StudentAuthContext = createContext(null);

export function useStudentAuth() {
    const ctx = useContext(StudentAuthContext);
    if (!ctx) {
        throw new Error('useStudentAuth must be used within a StudentAuthProvider');
    }
    return ctx;
}
