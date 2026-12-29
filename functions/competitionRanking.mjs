/** @typedef {{score?:number,accuracy?:number,mistakes?:number,wpm?:number,id?:string,studentId?:string}} Competitor */
/** @param {Competitor} a @param {Competitor} b */
export function compareParticipantsOverall(a, b) {
    const scoreDiff = (Number(b?.score) || 0) - (Number(a?.score) || 0);
    if (scoreDiff !== 0) return scoreDiff;
    const accDiff = (Number(b?.accuracy) || 0) - (Number(a?.accuracy) || 0);
    if (accDiff !== 0) return accDiff;
    const mistakeDiff = (Number(a?.mistakes) || 0) - (Number(b?.mistakes) || 0);
    if (mistakeDiff !== 0) return mistakeDiff;
    const wpmDiff = (Number(b?.wpm) || 0) - (Number(a?.wpm) || 0);
    if (wpmDiff !== 0) return wpmDiff;
    const left = String(a?.id || a?.studentId || "");
    const right = String(b?.id || b?.studentId || "");
    return left < right ? -1 : left > right ? 1 : 0;
}
