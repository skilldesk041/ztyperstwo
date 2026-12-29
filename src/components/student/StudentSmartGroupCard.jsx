import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { FiAward, FiCalendar, FiLayers, FiTrendingUp, FiUsers } from 'react-icons/fi';
import { studentDb as db } from '../../lib/firebase';
import { buildEncouragingStudentSummary, normalizeSettings } from '../../lib/smartGroupsEngine';

export default function StudentSmartGroupCard({ student }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!student?.id) return;
    let active = true;
    const load = async () => {
      try {
        const instId = student.instituteId || '';
        const profileRef = doc(db, 'performanceProfiles', `${student.id}__english`);
        const memberRef = doc(db, 'groupMemberships', `${student.id}__english`);
        const [pSnap, mSnap, sSnap] = await Promise.all([
          getDoc(profileRef).catch(() => null),
          getDoc(memberRef).catch(() => null),
          instId ? getDoc(doc(db, 'matchmakingSettings', instId)).catch(() => null) : Promise.resolve(null),
        ]);

        const profile = pSnap?.exists() ? pSnap.data() : null;
        const membership = mSnap?.exists() ? mSnap.data() : null;
        const resolvedInst = membership?.instituteId || profile?.instituteId || instId;
        const settings = normalizeSettings(sSnap?.exists() ? sSnap.data() : {});

        let groups = [];
        let matches = [];
        let groupComps = [];

        if (resolvedInst) {
          const [gSnap, cSnap] = await Promise.all([
            getDocs(query(collection(db, 'smartGroups'), where('instituteId', '==', resolvedInst))).catch(() => null),
            getDocs(query(collection(db, 'competitions'), where('instituteId', '==', resolvedInst), limit(25))).catch(() => null),
          ]);
          if (gSnap) groups = gSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          if (cSnap && membership?.groupId) {
            groupComps = cSnap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .filter((c) => c.groupId === membership.groupId && ['upcoming', 'active'].includes(c.status))
              .slice(0, 3);
          }
          if (settings.allowStudentCompetitorSuggestions) {
            const matchSnap = await getDocs(
              query(collection(db, 'competitorMatches'), where('instituteId', '==', resolvedInst), limit(40)),
            ).catch(() => null);
            if (matchSnap) {
              matches = matchSnap.docs
                .map((d) => ({ id: d.id, ...d.data() }))
                .filter((m) => Array.isArray(m.participantIds) && m.participantIds.includes(student.id))
                .slice(0, 3);
            }
          }
        }

        const summary = buildEncouragingStudentSummary(profile, membership, groups, settings);
        if (active) setData({ profile, membership, summary, matches, groupComps });
      } catch {
        // Gracefully keep card hidden if Smart Groups isn't configured yet.
      }
    };
    void load();
    return () => { active = false; };
  }, [student?.id, student?.instituteId]);

  if (!data) return null;

  const { profile, summary, matches, groupComps } = data;

  return (
    <div className="glass-card" style={{ padding: '20px', marginBottom: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{
            width: '38px', height: '38px', borderRadius: '10px',
            background: `${summary.groupColor}1f`, color: summary.groupColor,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <FiLayers size={18} />
          </div>
          <div>
            <div style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              Your Skill Group
            </div>
            <div style={{ fontSize: '17px', fontWeight: 700, color: 'var(--text-primary)' }}>
              {summary.groupName}
            </div>
          </div>
        </div>

        <span style={{
          padding: '4px 10px', borderRadius: '999px', fontSize: '11.5px', fontWeight: 600,
          background: `${summary.groupColor}1a`, color: summary.groupColor,
        }}>
          {summary.nextMilestone}
        </span>
      </div>

      <p style={{ margin: '0 0 12px', fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
        {summary.message}
      </p>

      {/* Progress to Next Level */}
      <div style={{ marginBottom: '14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '5px' }}>
          <span>{summary.nextGroupName ? `Progress to ${summary.nextGroupName}` : 'Tier Mastery'}</span>
          <span>{summary.progressPercent}%</span>
        </div>
        <div style={{ height: '8px', borderRadius: '999px', background: 'var(--bg-input)', overflow: 'hidden' }}>
          <div style={{
            width: `${summary.progressPercent}%`, height: '100%',
            background: summary.groupColor, borderRadius: '999px', transition: 'width 0.35s ease',
          }} />
        </div>
      </div>

      {/* Personal Skill Snapshot */}
      {profile && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '8px', marginBottom: '14px' }}>
          <div style={{ padding: '8px 10px', borderRadius: '10px', background: 'var(--bg-input)' }}>
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 600 }}>Avg Speed</div>
            <div style={{ fontSize: '16px', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{profile.avgNetWpm || 0} WPM</div>
          </div>
          <div style={{ padding: '8px 10px', borderRadius: '10px', background: 'var(--bg-input)' }}>
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 600 }}>Accuracy</div>
            <div style={{ fontSize: '16px', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{profile.avgAccuracy || 0}%</div>
          </div>
          <div style={{ padding: '8px 10px', borderRadius: '10px', background: 'var(--bg-input)' }}>
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 600 }}>Consistency</div>
            <div style={{ fontSize: '16px', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{profile.consistency || 0}%</div>
          </div>
          <div style={{ padding: '8px 10px', borderRadius: '10px', background: 'var(--bg-input)' }}>
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', fontWeight: 600 }}>Skill Score</div>
            <div style={{ fontSize: '16px', fontWeight: 700, fontFamily: 'var(--font-mono)', color: summary.groupColor }}>{profile.skillScore || 0}</div>
          </div>
        </div>
      )}

      {/* Privacy-safe matched competitors & upcoming group competitions */}
      {(matches.length > 0 || groupComps.length > 0) && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
          {matches.length > 0 && (
            <div style={{ padding: '10px 12px', borderRadius: '10px', background: 'var(--bg-input)' }}>
              <div style={{ fontSize: '11.5px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '5px', marginBottom: '6px' }}>
                <FiUsers size={12} /> Equal-Skill Opponents
              </div>
              {matches.map((m) => {
                const opponent = (m.participants || []).find((p) => p.studentId !== student.id);
                return (
                  <div key={m.id} style={{ fontSize: '12px', color: 'var(--text-secondary)', display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                    <span>{opponent?.studentName || 'Matched Peer'}</span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>{m.compatibilityScore}%</span>
                  </div>
                );
              })}
            </div>
          )}

          {groupComps.length > 0 && (
            <div style={{ padding: '10px 12px', borderRadius: '10px', background: 'var(--bg-input)' }}>
              <div style={{ fontSize: '11.5px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '5px', marginBottom: '6px' }}>
                <FiCalendar size={12} /> Group Competitions
              </div>
              {groupComps.map((c) => (
                <div key={c.id} style={{ fontSize: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '2px 0' }}>
                  <span>{c.title}</span>
                  <Link to={`/compete/${c.id}`} style={{ fontWeight: 600, color: 'var(--accent-primary)', fontSize: '11.5px' }}>
                    {c.status === 'active' ? 'Join' : 'View'}
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div style={{ marginTop: '10px', fontSize: '11.5px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><FiTrendingUp size={12} /> Practice consistently to level up</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><FiAward size={12} /> Fair matches based on verified results</span>
      </div>
    </div>
  );
}
