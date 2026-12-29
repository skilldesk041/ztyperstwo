import { useMemo, useState } from 'react';
import { FiAlertTriangle, FiArrowLeft, FiArrowRight, FiCheck, FiPlus, FiTrash2, FiUsers } from 'react-icons/fi';
import {
  DEFAULT_TOURNAMENT_SETTINGS,
  SCORING_METHODS,
  TOURNAMENT_FORMATS,
  buildBalancedTeams,
  detectDuplicateTeamStudents,
  detectScheduleConflicts,
  generateTournamentFixtures,
} from '../../lib/tournamentEngine';
import { saveTournament } from '../../lib/tournamentService';

const STEPS = [
  '1. Info',
  '2. Format',
  '3. Teams',
  '4. Match Rules',
  '5. Schedule & Preview',
  '6. Review & Publish',
];

const TEAM_COLORS = ['#2563eb', '#dc2626', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777', '#4f46e5'];

export default function TournamentWizard({
  instituteId,
  actorUid,
  students = [],
  batches = [],
  smartGroups = [],
  memberships = [],
  onSaved,
}) {
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [teams, setTeams] = useState([]);
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamStudents, setNewTeamStudents] = useState([]);
  const [autoTeamCount, setAutoTeamCount] = useState(4);

  const [draft, setDraft] = useState({
    name: '',
    description: '',
    bannerUrl: '',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
    registrationDeadline: '',
    rules: 'Standard fair-play typing rules apply. All assigned paragraphs are server-locked.',
    organizer: 'Z Typers Institute',
    visibility: 'public',
    language: 'english',
    keyboardLayout: 'qwerty',
    difficulty: 'medium',
    eligibility: 'all',
    format: 'single_elimination',
    includeThirdPlace: true,
    seriesLength: 3,
    playingSquadSize: 5,
    substituteLimit: 2,
    duration: 300,
    warmUpDuration: 30,
    readyCheckDuration: 60,
    minAccuracy: 70,
    scoringMethod: 'combined_net_wpm',
    normalizeUnequalSquads: false,
    allowSubstitutionsBetweenRounds: true,
    autoAdvance: true,
    manualResultApproval: false,
    matchIntervalMinutes: 30,
    matchesPerDay: 4,
    venue: 'Main Computer Lab',
    ...DEFAULT_TOURNAMENT_SETTINGS,
  });

  const update = (key, value) => setDraft((prev) => ({ ...prev, [key]: value }));

  const preview = useMemo(() => generateTournamentFixtures(teams, draft), [teams, draft]);
  const conflicts = useMemo(() => detectScheduleConflicts(preview.fixtures, draft), [preview.fixtures, draft]);
  const duplicates = useMemo(() => detectDuplicateTeamStudents(teams), [teams]);

  const addTeamsFromBatches = () => {
    const added = batches.map((b, idx) => {
      const members = students.filter((s) => s.batch === b.name || s.batch === b.id).map((s) => s.id);
      return {
        id: `batch_${b.id}`,
        name: b.name || b.id,
        color: TEAM_COLORS[idx % TEAM_COLORS.length],
        originalBatchRef: b.id,
        captainId: members[0] || '',
        memberIds: members,
        playingSquad: members.slice(0, draft.playingSquadSize),
        substitutes: members.slice(draft.playingSquadSize, draft.playingSquadSize + draft.substituteLimit),
      };
    });
    setTeams(added);
  };

  const addTeamsFromSmartGroups = () => {
    const active = smartGroups.filter((g) => !g.archived && !g.isProvisional);
    const added = active.map((g, idx) => {
      const members = memberships.filter((m) => m.groupId === g.id).map((m) => m.studentId);
      return {
        id: `sg_${g.id}`,
        name: g.name,
        color: g.color || TEAM_COLORS[idx % TEAM_COLORS.length],
        smartGroupRef: g.id,
        captainId: members[0] || '',
        memberIds: members,
        playingSquad: members.slice(0, draft.playingSquadSize),
        substitutes: members.slice(draft.playingSquadSize, draft.playingSquadSize + draft.substituteLimit),
      };
    });
    setTeams(added);
  };

  const handleAutoBalance = () => {
    if (students.length < 2) {
      setError('Add students in Student Manager before generating balanced teams.');
      return;
    }
    setError('');
    setTeams(buildBalancedTeams(students, autoTeamCount, 'Squad'));
  };

  const handleAddCustomTeam = () => {
    const name = newTeamName.trim();
    if (!name) return;
    setTeams((prev) => [
      ...prev,
      {
        id: `custom_${Date.now().toString(36)}`,
        name,
        color: TEAM_COLORS[prev.length % TEAM_COLORS.length],
        captainId: newTeamStudents[0] || '',
        memberIds: [...newTeamStudents],
        playingSquad: newTeamStudents.slice(0, draft.playingSquadSize),
        substitutes: newTeamStudents.slice(draft.playingSquadSize, draft.playingSquadSize + draft.substituteLimit),
      },
    ]);
    setNewTeamName('');
    setNewTeamStudents([]);
  };

  const handleSave = async (publish) => {
    setError('');
    if (!draft.name.trim()) {
      setError('Tournament name is required.');
      setStep(0);
      return;
    }
    if (publish && teams.length < 2) {
      setError('Add at least 2 teams before publishing the tournament.');
      setStep(2);
      return;
    }
    if (duplicates.length > 0) {
      setError(`Duplicate student found across teams (${duplicates[0].studentId}). Resolve before saving.`);
      setStep(2);
      return;
    }

    setSaving(true);
    try {
      const saved = await saveTournament({ instituteId, draft, teams, actorUid, publish });
      onSaved?.(saved);
    } catch (err) {
      setError(err?.message || 'Unable to save tournament.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="tr-card">
      <div className="tr-stepper">
        {STEPS.map((label, i) => (
          <button
            key={label}
            type="button"
            className={`tr-step ${step === i ? 'active' : i < step ? 'done' : ''}`}
            onClick={() => setStep(i)}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <div className="tr-notice error" style={{ marginBottom: 12 }}>{error}</div>}

      {/* Step 1 */}
      {step === 0 && (
        <div className="tr-form-grid">
          <div className="tr-field" style={{ gridColumn: '1 / -1' }}>
            <label>Tournament Name *</label>
            <input className="tr-input" value={draft.name} onChange={(e) => update('name', e.target.value)} placeholder="e.g. Winter Championship Cup 2026" />
          </div>
          <div className="tr-field" style={{ gridColumn: '1 / -1' }}>
            <label>Description</label>
            <textarea className="tr-textarea" rows={2} value={draft.description} onChange={(e) => update('description', e.target.value)} />
          </div>
          <div className="tr-field"><label>Start Date</label><input className="tr-input" type="date" value={draft.startDate} onChange={(e) => update('startDate', e.target.value)} /></div>
          <div className="tr-field"><label>End Date</label><input className="tr-input" type="date" value={draft.endDate} onChange={(e) => update('endDate', e.target.value)} /></div>
          <div className="tr-field"><label>Registration Deadline</label><input className="tr-input" type="date" value={draft.registrationDeadline} onChange={(e) => update('registrationDeadline', e.target.value)} /></div>
          <div className="tr-field"><label>Visibility</label>
            <select className="tr-select" value={draft.visibility} onChange={(e) => update('visibility', e.target.value)}>
              <option value="public">Public</option>
              <option value="private">Private</option>
            </select>
          </div>
          <div className="tr-field"><label>Typing Language</label>
            <select className="tr-select" value={draft.language} onChange={(e) => update('language', e.target.value)}>
              <option value="english">English</option>
              <option value="hindi">Hindi</option>
            </select>
          </div>
          <div className="tr-field"><label>Keyboard Layout</label>
            <select className="tr-select" value={draft.keyboardLayout} onChange={(e) => update('keyboardLayout', e.target.value)}>
              <option value="qwerty">QWERTY</option>
              <option value="inscript">Inscript</option>
              <option value="remington">Remington / Gail</option>
              <option value="krutidev">Kruti Dev</option>
              <option value="mangal">Mangal</option>
            </select>
          </div>
          <div className="tr-field"><label>Difficulty</label>
            <select className="tr-select" value={draft.difficulty} onChange={(e) => update('difficulty', e.target.value)}>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
          </div>
          <div className="tr-field"><label>Organizer</label><input className="tr-input" value={draft.organizer} onChange={(e) => update('organizer', e.target.value)} /></div>
        </div>
      )}

      {/* Step 2 */}
      {step === 1 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="tr-grid-3">
            {TOURNAMENT_FORMATS.map((fmt) => (
              <button
                key={fmt.id}
                type="button"
                className="tr-card"
                onClick={() => update('format', fmt.id)}
                style={{
                  textAlign: 'left',
                  cursor: 'pointer',
                  borderColor: draft.format === fmt.id ? 'var(--adm-primary)' : 'var(--adm-border)',
                  background: draft.format === fmt.id ? 'rgba(37,99,235,0.08)' : 'var(--adm-surface)',
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>{fmt.label}</div>
                <div style={{ fontSize: 11.5, color: 'var(--adm-text-secondary)', marginTop: 4 }}>
                  Supports 2, 4, 6 (with byes), 8, 16, 32 teams
                </div>
              </button>
            ))}
          </div>
          <div className="tr-form-grid">
            {draft.format === 'custom_series' && (
              <div className="tr-field">
                <label>Series Games</label>
                <input className="tr-input" type="number" min="1" max="9" value={draft.seriesLength} onChange={(e) => update('seriesLength', Number(e.target.value))} />
              </div>
            )}
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
              <input type="checkbox" checked={draft.includeThirdPlace} onChange={(e) => update('includeThirdPlace', e.target.checked)} />
              Include Third-Place Match (Knockout)
            </label>
          </div>
        </div>
      )}

      {/* Step 3 */}
      {step === 2 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="btn btn-sm btn-secondary" onClick={addTeamsFromBatches} disabled={batches.length === 0}>
              <FiUsers /> Import Institute Batches ({batches.length})
            </button>
            <button type="button" className="btn btn-sm btn-secondary" onClick={addTeamsFromSmartGroups} disabled={smartGroups.length === 0}>
              Import Smart Groups ({smartGroups.filter((g) => !g.archived && !g.isProvisional).length})
            </button>
            <input className="tr-input" type="number" min="2" max="16" style={{ width: 70 }} value={autoTeamCount} onChange={(e) => setAutoTeamCount(Number(e.target.value))} />
            <button type="button" className="btn btn-sm btn-primary" onClick={handleAutoBalance}>Auto-Balance Teams</button>
          </div>

          {duplicates.length > 0 && (
            <div className="tr-notice warn">
              <span><FiAlertTriangle /> {duplicates.length} duplicate student assignment(s) across teams — remove conflicts before publishing.</span>
            </div>
          )}

          <div className="tr-card" style={{ background: 'var(--adm-surface-alt)', padding: 12 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <input className="tr-input" style={{ flex: 1, minWidth: 160 }} placeholder="Custom Team Name" value={newTeamName} onChange={(e) => setNewTeamName(e.target.value)} />
              <button type="button" className="btn btn-sm btn-primary" onClick={handleAddCustomTeam}><FiPlus /> Add Team</button>
            </div>
            <div style={{ maxHeight: 120, overflowY: 'auto', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {students.map((s) => (
                <label key={s.id} className="tr-pill muted" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={newTeamStudents.includes(s.id)}
                    onChange={() => setNewTeamStudents((prev) => prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id])}
                  />
                  {s.name || s.studentId}
                </label>
              ))}
            </div>
          </div>

          <div className="tr-grid-3">
            {teams.map((t) => (
              <div key={t.id} className="tr-card" style={{ padding: 12, borderLeft: `4px solid ${t.color}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>{t.name}</strong>
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => setTeams((prev) => prev.filter((x) => x.id !== t.id))}><FiTrash2 size={12} /></button>
                </div>
                <div style={{ fontSize: 12, color: 'var(--adm-text-secondary)', marginTop: 4 }}>
                  Squad: {t.playingSquad?.length || 0} · Subs: {t.substitutes?.length || 0}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 4 */}
      {step === 3 && (
        <div className="tr-form-grid">
          <div className="tr-field"><label>Playing Squad Size</label><input className="tr-input" type="number" min="1" max="20" value={draft.playingSquadSize} onChange={(e) => update('playingSquadSize', Number(e.target.value))} /></div>
          <div className="tr-field"><label>Substitute Limit</label><input className="tr-input" type="number" min="0" max="10" value={draft.substituteLimit} onChange={(e) => update('substituteLimit', Number(e.target.value))} /></div>
          <div className="tr-field"><label>Match Duration (seconds)</label><input className="tr-input" type="number" min="30" max="1800" value={draft.duration} onChange={(e) => update('duration', Number(e.target.value))} /></div>
          <div className="tr-field"><label>Warm-Up (seconds)</label><input className="tr-input" type="number" min="0" max="300" value={draft.warmUpDuration} onChange={(e) => update('warmUpDuration', Number(e.target.value))} /></div>
          <div className="tr-field"><label>Ready Check (seconds)</label><input className="tr-input" type="number" min="10" max="300" value={draft.readyCheckDuration} onChange={(e) => update('readyCheckDuration', Number(e.target.value))} /></div>
          <div className="tr-field"><label>Min Accuracy (%)</label><input className="tr-input" type="number" min="0" max="100" value={draft.minAccuracy} onChange={(e) => update('minAccuracy', Number(e.target.value))} /></div>
          <div className="tr-field"><label>Scoring Method (Frozen on publish)</label>
            <select className="tr-select" value={draft.scoringMethod} onChange={(e) => update('scoringMethod', e.target.value)}>
              {SCORING_METHODS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
          <div className="tr-field" style={{ justifyContent: 'center', gap: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: 'var(--adm-text)' }}>
              <input type="checkbox" checked={draft.autoAdvance} onChange={(e) => update('autoAdvance', e.target.checked)} /> Auto-advance winners
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: 'var(--adm-text)' }}>
              <input type="checkbox" checked={draft.allowSubstitutionsBetweenRounds} onChange={(e) => update('allowSubstitutionsBetweenRounds', e.target.checked)} /> Allow subs between rounds
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: 'var(--adm-text)' }}>
              <input type="checkbox" checked={draft.normalizeUnequalSquads} onChange={(e) => update('normalizeUnequalSquads', e.target.checked)} /> Normalize unequal squads
            </label>
          </div>
        </div>
      )}

      {/* Step 5 */}
      {step === 4 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="tr-form-grid">
            <div className="tr-field"><label>Venue / Computer Lab</label><input className="tr-input" value={draft.venue} onChange={(e) => update('venue', e.target.value)} /></div>
            <div className="tr-field"><label>Interval Between Matches (min)</label><input className="tr-input" type="number" min="5" max="240" value={draft.matchIntervalMinutes} onChange={(e) => update('matchIntervalMinutes', Number(e.target.value))} /></div>
            <div className="tr-field"><label>Matches Per Day</label><input className="tr-input" type="number" min="1" max="20" value={draft.matchesPerDay} onChange={(e) => update('matchesPerDay', Number(e.target.value))} /></div>
            <div className="tr-field"><label>Rest Period (min)</label><input className="tr-input" type="number" min="0" max="180" value={draft.restPeriodMinutes} onChange={(e) => update('restPeriodMinutes', Number(e.target.value))} /></div>
          </div>

          {conflicts.length > 0 && (
            <div className="tr-notice warn">
              <span><FiAlertTriangle /> {conflicts.length} scheduling conflict(s) detected. Increase interval or matches per day.</span>
            </div>
          )}

          <div className="tr-card" style={{ background: 'var(--adm-surface-alt)', padding: 12 }}>
            <strong style={{ fontSize: 13 }}>Bracket & Fixture Preview ({preview.fixtures.length} matches, {preview.byeCount} bye(s))</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
              {preview.fixtures.slice(0, 12).map((fx) => (
                <div key={fx.id} className="tr-pill info">
                  {fx.id}: {fx.teamAName} vs {fx.teamBName}
                </div>
              ))}
              {preview.fixtures.length > 12 && <span className="tr-pill muted">+{preview.fixtures.length - 12} more</span>}
            </div>
          </div>
        </div>
      )}

      {/* Step 6 */}
      {step === 5 && (
        <div className="tr-card" style={{ background: 'var(--adm-surface-alt)' }}>
          <h4 style={{ margin: '0 0 10px' }}>Tournament Summary</h4>
          <div className="tr-form-grid" style={{ fontSize: 13 }}>
            <div><strong>Name:</strong> {draft.name || '—'}</div>
            <div><strong>Format:</strong> {draft.format.replaceAll('_', ' ')}</div>
            <div><strong>Teams:</strong> {teams.length} ({preview.byeCount} bye(s))</div>
            <div><strong>Fixtures:</strong> {preview.fixtures.length}</div>
            <div><strong>Squad Size:</strong> {draft.playingSquadSize} (+{draft.substituteLimit} subs)</div>
            <div><strong>Scoring:</strong> {draft.scoringMethod.replaceAll('_', ' ')}</div>
            <div><strong>Language:</strong> {draft.language} ({draft.keyboardLayout})</div>
            <div><strong>Conflicts:</strong> {conflicts.length}</div>
          </div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => handleSave(false)}>Save Draft</button>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={() => handleSave(true)}>
              <FiCheck /> {saving ? 'Publishing...' : 'Publish Tournament'}
            </button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 16 }}>
        <button type="button" className="btn btn-sm btn-secondary" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
          <FiArrowLeft /> Previous
        </button>
        {step < STEPS.length - 1 && (
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setStep((s) => s + 1)}>
            Next <FiArrowRight />
          </button>
        )}
      </div>
    </div>
  );
}
