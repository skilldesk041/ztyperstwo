import { useMemo, useState } from 'react';
import { FiX, FiPlay, FiAward } from 'react-icons/fi';
import { LANGUAGE_TRACKS, getTrackMeta } from '../../lib/smartGroupsEngine';
import { createGroupCompetition } from '../../lib/smartGroupsService';

const COMPETITION_TYPES = [
  { id: '1v1', label: '1 vs 1 Duel' },
  { id: '2v2', label: '2 vs 2 Team' },
  { id: 'small_group', label: 'Small Group (3–8)' },
  { id: 'full_group', label: 'Entire Performance Group' },
  { id: 'group_vs_group', label: 'Group vs Group' },
  { id: 'custom', label: 'Custom Selected Competitors' },
];

export default function SmartGroupsCompetitionModal({
  open,
  onClose,
  instituteId,
  actorUid,
  groups = [],
  batches = [],
  profiles = [],
  memberships = [],
  initialGroup = null,
  initialParticipantIds = [],
  initialMode = 'full_group',
  initialTrackKey = 'english',
  onCreated,
}) {
  const [title, setTitle] = useState(() => initialGroup ? `${initialGroup.name} Championship` : 'Smart Group Match');
  const [competitionType, setCompetitionType] = useState(initialMode);
  const [trackKey, setTrackKey] = useState(initialGroup?.trackKey || initialTrackKey);
  const [groupId, setGroupId] = useState(initialGroup?.id || '');
  const [secondaryGroupId, setSecondaryGroupId] = useState('');
  const [originalBatch, setOriginalBatch] = useState('');
  const [selectionMode, setSelectionMode] = useState(initialParticipantIds.length ? 'manual' : 'auto');
  const [selectedIds, setSelectedIds] = useState(initialParticipantIds);
  const [duration, setDuration] = useState(300);
  const [difficulty, setDifficulty] = useState('medium');
  const [backspaceEnabled, setBackspaceEnabled] = useState(true);
  const [scheduledAt, setScheduledAt] = useState('');
  const [startNow, setStartNow] = useState(false);
  const [prize, setPrize] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const trackGroups = useMemo(
    () => groups.filter((g) => !g.archived && g.trackKey === trackKey),
    [groups, trackKey],
  );

  const selectedGroup = trackGroups.find((g) => g.id === groupId) || null;
  const secondaryGroup = trackGroups.find((g) => g.id === secondaryGroupId) || null;

  const candidateProfiles = useMemo(() => {
    const memberSet = new Set();
    if (groupId) {
      memberships.filter((m) => m.groupId === groupId).forEach((m) => memberSet.add(m.studentId));
    }
    if (competitionType === 'group_vs_group' && secondaryGroupId) {
      memberships.filter((m) => m.groupId === secondaryGroupId).forEach((m) => memberSet.add(m.studentId));
    }
    return profiles.filter((p) => {
      if (p.trackKey !== trackKey) return false;
      if (memberSet.size > 0 && !memberSet.has(p.studentId)) return false;
      if (originalBatch && p.originalBatch !== originalBatch) return false;
      return true;
    }).sort((a, b) => (b.skillScore || 0) - (a.skillScore || 0));
  }, [profiles, memberships, groupId, secondaryGroupId, competitionType, trackKey, originalBatch]);

  const effectiveParticipants = useMemo(() => {
    if (selectionMode === 'manual') {
      const set = new Set(selectedIds);
      return profiles.filter((p) => p.trackKey === trackKey && set.has(p.studentId));
    }
    if (competitionType === '1v1') return candidateProfiles.slice(0, 2);
    if (competitionType === '2v2') return candidateProfiles.slice(0, 4);
    if (competitionType === 'small_group') return candidateProfiles.slice(0, 6);
    return candidateProfiles;
  }, [selectionMode, selectedIds, profiles, trackKey, competitionType, candidateProfiles]);

  if (!open) return null;

  const toggleStudent = (sid) => {
    setSelectedIds((prev) => (prev.includes(sid) ? prev.filter((id) => id !== sid) : [...prev, sid]));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (effectiveParticipants.length < 2) {
      setError('At least 2 eligible competitors are required to create a competition.');
      return;
    }
    setSaving(true);
    try {
      const meta = getTrackMeta(trackKey);
      const created = await createGroupCompetition({
        instituteId,
        title,
        competitionType,
        group: selectedGroup,
        secondaryGroup: competitionType === 'group_vs_group' ? secondaryGroup : null,
        originalBatch,
        participantProfiles: effectiveParticipants,
        duration,
        difficulty,
        language: meta.language,
        keyboardLayout: meta.layout,
        backspaceEnabled,
        scheduledAt: startNow ? null : (scheduledAt || null),
        startNow,
        prize,
        actorUid,
      });
      onCreated?.(created);
      onClose?.();
    } catch (err) {
      setError(err?.message || 'Failed to create group competition.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="sg-modal-backdrop" onClick={onClose}>
      <div className="sg-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Create Smart Group Competition">
        <div className="sg-card-head">
          <h3 className="sg-card-title"><FiAward /> Create Smart Group Competition</h3>
          <button type="button" className="btn btn-sm btn-secondary" onClick={onClose} aria-label="Close"><FiX /></button>
        </div>

        {error && <div className="sg-notice error" style={{ marginBottom: 12 }}>{error}</div>}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="sg-field">
            <label>Competition Title *</label>
            <input className="sg-input" value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="e.g. Intermediate Speed Showdown" />
          </div>

          <div className="sg-form-grid">
            <div className="sg-field">
              <label>Competition Type</label>
              <select className="sg-select" value={competitionType} onChange={(e) => setCompetitionType(e.target.value)}>
                {COMPETITION_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </div>
            <div className="sg-field">
              <label>Language / Layout Track</label>
              <select className="sg-select" value={trackKey} onChange={(e) => { setTrackKey(e.target.value); setGroupId(''); setSecondaryGroupId(''); }}>
                {LANGUAGE_TRACKS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </div>
          </div>

          <div className="sg-form-grid">
            <div className="sg-field">
              <label>Performance Group</label>
              <select className="sg-select" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                <option value="">All Track Groups</option>
                {trackGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
            {competitionType === 'group_vs_group' && (
              <div className="sg-field">
                <label>Opponent Group</label>
                <select className="sg-select" value={secondaryGroupId} onChange={(e) => setSecondaryGroupId(e.target.value)}>
                  <option value="">Select Opponent Group</option>
                  {trackGroups.filter((g) => g.id !== groupId).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
              </div>
            )}
            <div className="sg-field">
              <label>Original Batch Filter (Optional)</label>
              <select className="sg-select" value={originalBatch} onChange={(e) => setOriginalBatch(e.target.value)}>
                <option value="">All Original Batches</option>
                {batches.map((b) => <option key={b.id} value={b.name || b.id}>{b.name || b.id}</option>)}
              </select>
            </div>
          </div>

          <div className="sg-form-grid">
            <div className="sg-field">
              <label>Duration</label>
              <select className="sg-select" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                <option value={60}>1 Minute</option>
                <option value={180}>3 Minutes</option>
                <option value={300}>5 Minutes</option>
                <option value={600}>10 Minutes</option>
                <option value={900}>15 Minutes</option>
              </select>
            </div>
            <div className="sg-field">
              <label>Difficulty</label>
              <select className="sg-select" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </div>
            <div className="sg-field">
              <label>Prize Pool (₹)</label>
              <input className="sg-input" type="number" min="0" value={prize} onChange={(e) => setPrize(e.target.value)} />
            </div>
          </div>

          <div className="sg-form-grid">
            <div className="sg-field">
              <label>Schedule (Optional)</label>
              <input className="sg-input" type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} disabled={startNow} />
            </div>
            <div className="sg-field" style={{ justifyContent: 'flex-end' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: 'var(--adm-text)' }}>
                <input type="checkbox" checked={startNow} onChange={(e) => setStartNow(e.target.checked)} /> Start immediately (freeze skill snapshots)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: 'var(--adm-text)' }}>
                <input type="checkbox" checked={backspaceEnabled} onChange={(e) => setBackspaceEnabled(e.target.checked)} /> Allow Backspace
              </label>
            </div>
          </div>

          <div className="sg-card" style={{ padding: 12, background: 'var(--adm-surface-alt)' }}>
            <div className="sg-card-head" style={{ marginBottom: 8 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                Participants ({effectiveParticipants.length} selected — frozen snapshot on start)
              </span>
              <div className="sg-toolbar">
                <button type="button" className={`btn btn-sm ${selectionMode === 'auto' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setSelectionMode('auto')}>
                  Auto-Select
                </button>
                <button type="button" className={`btn btn-sm ${selectionMode === 'manual' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => {
                  setSelectionMode('manual');
                  if (selectedIds.length === 0) setSelectedIds(effectiveParticipants.map((p) => p.studentId));
                }}>
                  Manual Select
                </button>
              </div>
            </div>

            {selectionMode === 'manual' ? (
              <div style={{ maxHeight: 160, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {candidateProfiles.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--adm-text-secondary)' }}>No eligible students found for this filter.</div>
                ) : candidateProfiles.map((p) => (
                  <label key={p.studentId} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5, cursor: 'pointer', padding: '4px 6px', borderRadius: 6, background: selectedIds.includes(p.studentId) ? 'rgba(37,99,235,0.08)' : 'transparent' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <input type="checkbox" checked={selectedIds.includes(p.studentId)} onChange={() => toggleStudent(p.studentId)} />
                      <strong>{p.studentName}</strong>
                      <span style={{ color: 'var(--adm-text-secondary)' }}>{p.originalBatch || 'No batch'}</span>
                    </span>
                    <span className="sg-pill info">{p.avgNetWpm} WPM · {p.avgAccuracy}%</span>
                  </label>
                ))}
              </div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {effectiveParticipants.length === 0 ? (
                  <span style={{ fontSize: 12, color: 'var(--adm-text-secondary)' }}>No eligible competitors match this group yet.</span>
                ) : effectiveParticipants.slice(0, 12).map((p) => (
                  <span key={p.studentId} className="sg-pill muted">{p.studentName} ({p.avgNetWpm} WPM)</span>
                ))}
                {effectiveParticipants.length > 12 && (
                  <span className="sg-pill info">+{effectiveParticipants.length - 12} more</span>
                )}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving || effectiveParticipants.length < 2}>
              <FiPlay /> {saving ? 'Creating...' : startNow ? 'Launch Competition' : 'Schedule Competition'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
