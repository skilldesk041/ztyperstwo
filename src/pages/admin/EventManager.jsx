import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  collection, query, where, onSnapshot, doc, setDoc, addDoc, runTransaction, serverTimestamp, getDocs, getDoc, deleteDoc, writeBatch
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { EVENT_STATES, canTransitionEvent } from '../../lib/eventLifecycle';
import { confirmDialog } from '../../components/ConfirmDialog';
import { getParagraphForDuration } from '../../constants/theme';
import {
  FiPlus, FiEdit2, FiTrash2, FiCalendar, FiUsers, FiClock,
  FiX, FiBarChart2, FiPlay, FiCheckCircle, FiCopy, FiAlertTriangle,
  FiCheck, FiSearch, FiFilter, FiAward, FiInfo, FiRadio,
  FiFileText, FiDownload, FiSettings, FiEye, FiArchive, FiExternalLink,
  FiMoreVertical, FiChevronLeft, FiChevronRight, FiSlash
} from 'react-icons/fi';
import { Chart as ChartJS, ArcElement, Tooltip as ChartTooltip, Legend as ChartLegend } from 'chart.js';
import { Doughnut } from 'react-chartjs-2';
import Seo from '../../components/Seo';
import EventDataMaintenance from './EventDataMaintenance';

ChartJS.register(ArcElement, ChartTooltip, ChartLegend);

const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const LANGUAGES = ['English', 'Hindi', 'Bilingual'];
const PAGE_SIZE = 10;

const deleteEventCallable = httpsCallable(functions, 'deleteEvent');

const toLocalDateTimeInput = value => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

function getStatusMeta(status) {
  switch (status) {
    case EVENT_STATES.LIVE:
      return { label: 'Live', color: '#059669', bg: '#ecfdf5', border: 'rgba(16, 185, 129, 0.35)', dot: '#059669' };
    case EVENT_STATES.REGISTRATION_OPEN:
      return { label: 'Registration Open', color: '#059669', bg: '#ecfdf5', border: 'rgba(16, 185, 129, 0.35)', dot: '#059669' };
    case EVENT_STATES.REGISTRATION_CLOSED:
      return { label: 'Registration Closed', color: '#f59e0b', bg: '#fffbeb', border: 'rgba(245, 158, 11, 0.38)', dot: '#d97706' };
    case EVENT_STATES.SCHEDULED:
      return { label: 'Scheduled', color: '#4f46e5', bg: '#eef2ff', border: 'rgba(99, 102, 241, 0.35)', dot: '#4f46e5' };
    case EVENT_STATES.PUBLISHED:
      return { label: 'Published', color: '#d97706', bg: '#fffbeb', border: 'rgba(245, 158, 11, 0.38)', dot: '#d97706' };
    case EVENT_STATES.COMPLETED:
      return { label: 'Completed', color: '#2563eb', bg: '#eff6ff', border: 'rgba(59, 130, 246, 0.35)', dot: '#2563eb' };
    case EVENT_STATES.ARCHIVED:
      return { label: 'Archived', color: 'var(--text-secondary)', bg: '#f1f5f9', border: 'var(--bg-glass-border)', dot: '#64748b' };
    case EVENT_STATES.CANCELLED:
      return { label: 'Cancelled', color: '#dc2626', bg: '#fef2f2', border: 'rgba(239, 68, 68, 0.35)', dot: '#dc2626' };
    case EVENT_STATES.DRAFT:
    default:
      return { label: 'Draft', color: 'var(--text-muted)', bg: '#f8fafc', border: 'var(--bg-glass-border)', dot: '#94a3b8' };
  }
}

function EventModal({ event, onSave, onClose, saving }) {
  const isLocked = event && [EVENT_STATES.LIVE, EVENT_STATES.COMPLETED, EVENT_STATES.ARCHIVED].includes(event.status);

  const [title, setTitle] = useState(event?.title || '');
  const [description, setDescription] = useState(event?.description || '');
  const [bannerUrl, setBannerUrl] = useState(event?.bannerUrl || '');
  const [language, setLanguage] = useState(event?.language || 'English');
  const [difficulty, setDifficulty] = useState(event?.difficulty || 'Medium');
  const [rules, setRules] = useState(event?.rules || '');
  const [visibility, setVisibility] = useState(event?.visibility || 'public');

  const [eventDate, setEventDate] = useState(event?.eventDate || '');
  const [eventTime, setEventTime] = useState(event?.eventTime || '10:00 AM');
  const [timezone, setTimezone] = useState(event?.timezone || 'Asia/Kolkata');
  const [registrationOpenAt, setRegistrationOpenAt] = useState(toLocalDateTimeInput(event?.registrationOpenAt));
  const [registrationDeadline, setRegistrationDeadline] = useState(toLocalDateTimeInput(event?.registrationDeadline));
  const [duration, setDuration] = useState(event ? (event.duration ? Math.round(event.duration / 60) : 10) : 10);
  const [resultPublication, setResultPublication] = useState(event?.resultPublication || 'immediate');

  const [maxParticipants, setMaxParticipants] = useState(event?.maxParticipants ?? 100);
  const [paragraph, setParagraph] = useState(event?.paragraph || '');
  const [minAccuracy, setMinAccuracy] = useState(event?.minAccuracy ?? 0);
  const [rankingMethod, setRankingMethod] = useState(event?.rankingMethod || 'net_wpm_accuracy');
  const [attemptLimit, setAttemptLimit] = useState(event?.attemptLimit ?? 1);
  const [prize, setPrize] = useState(event?.prize !== undefined ? event.prize : '');
  const [entryFee, setEntryFee] = useState(event?.entryFee !== undefined ? event.entryFee : '');
  const [eligibility, setEligibility] = useState(event?.eligibility || '');

  // Manual UPI details
  const [upiId, setUpiId] = useState(event?.upiId || '');
  const [qrCodeUrl, setQrCodeUrl] = useState(event?.qrCodeUrl || '');
  const [payeeName, setPayeeName] = useState(event?.payeeName || 'Z Typers Academy');
  const [whatsappPhone, setWhatsappPhone] = useState(event?.whatsappPhone || '');
  const [paymentNotes, setPaymentNotes] = useState(event?.paymentNotes || '');

  const [errors, setErrors] = useState({});

  const validate = () => {
    const errs = {};
    if (!title.trim()) errs.title = 'Event title is required.';
    if (!eventDate) errs.eventDate = 'Event date is required.';
    if (!Number.isFinite(Number(duration)) || Number(duration) <= 0 || Number(duration) > 120) {
      errs.duration = 'Duration must be between 1 and 120 minutes.';
    }
    if (!Number.isFinite(Number(maxParticipants)) || Number(maxParticipants) < 1) {
      errs.maxParticipants = 'Max participants must be at least 1.';
    }
    if (Number(minAccuracy) < 0 || Number(minAccuracy) > 100) {
      errs.minAccuracy = 'Minimum accuracy must be between 0 and 100.';
    }
    if (Number(attemptLimit) < 1) {
      errs.attemptLimit = 'Attempt limit must be at least 1.';
    }
    if (prize !== '' && Number(prize) < 0) errs.prize = 'Prize pool cannot be negative.';
    if (entryFee !== '' && Number(entryFee) < 0) errs.entryFee = 'Entry fee cannot be negative.';
    const opensAt = registrationOpenAt ? new Date(registrationOpenAt).getTime() : null;
    const closesAt = registrationDeadline ? new Date(registrationDeadline).getTime() : null;
    if (opensAt !== null && !Number.isFinite(opensAt)) errs.registrationOpenAt = 'Invalid opening date/time.';
    if (closesAt !== null && !Number.isFinite(closesAt)) errs.registrationDeadline = 'Invalid closing date/time.';
    if (opensAt !== null && closesAt !== null && opensAt >= closesAt) {
      errs.registrationDeadline = 'Registration must close after it opens.';
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = (e) => {
    if (e) e.preventDefault();
    if (saving || !validate()) return;
    const action = e?.nativeEvent?.submitter?.value || 'draft';

    const statusPayload = event
      ? {}
      : action === 'publish'
        ? { published: true, status: EVENT_STATES.PUBLISHED }
        : action === 'schedule'
          ? { published: true, status: EVENT_STATES.SCHEDULED }
          : { published: false, status: EVENT_STATES.DRAFT };

    onSave({
      title: title.trim(),
      description: description.trim(),
      bannerUrl: bannerUrl.trim(),
      language,
      difficulty,
      rules: rules.trim(),
      visibility,
      eventDate,
      eventTime: eventTime.trim(),
      timezone,
      registrationOpenAt: registrationOpenAt ? new Date(registrationOpenAt).toISOString() : '',
      registrationDeadline: registrationDeadline ? new Date(registrationDeadline).toISOString() : '',
      resultPublication,
      minAccuracy: Math.max(0, Math.min(100, Number(minAccuracy) || 0)),
      rankingMethod,
      attemptLimit: Math.max(1, Number(attemptLimit) || 1),
      eligibility: eligibility.trim(),
      prize: prize !== '' ? Number(prize) : 0,
      entryFee: entryFee !== '' ? Number(entryFee) : 0,
      maxParticipants: Math.max(1, Number(maxParticipants) || 100),
      ...(!isLocked && {
        duration: (Number(duration) || 10) * 60,
        paragraph: paragraph.trim(),
      }),
      ...statusPayload,
      upiId: upiId.trim(),
      qrCodeUrl: qrCodeUrl.trim(),
      payeeName: payeeName.trim(),
      whatsappPhone: whatsappPhone.trim(),
      paymentNotes: paymentNotes.trim(),
    }, event?.id);
  };

  const shuffleParagraph = () => {
    if (isLocked) return;
    setParagraph(getParagraphForDuration({
      durationSeconds: Number(duration) * 60,
      difficulty: difficulty.toLowerCase(),
    }));
  };

  const fieldStyle = (hasErr) => ({
    width: '100%', height: '40px', padding: '0 12px', borderRadius: '10px',
    border: `1.5px solid ${hasErr ? '#ef4444' : '#cbd5e1'}`, fontSize: '13.5px',
    outline: 'none', background: 'var(--bg-card)', boxSizing: 'border-box',
  });
  const labelStyle = { fontSize: '12.5px', fontWeight: 600, color: 'var(--text-primary)', display: 'block', marginBottom: '5px' };
  const errStyle = { fontSize: '11.5px', color: '#dc2626', marginTop: '4px' };

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9999,
      background: 'rgba(15, 23, 42, 0.72)', backdropFilter: 'blur(6px)',
      display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '20px 16px',
    }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{
        width: '100%', maxWidth: '940px', maxHeight: '90vh',
        background: 'var(--bg-card)', border: '1px solid var(--bg-glass-border)', borderRadius: '20px',
        boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.25)',
        display: 'flex', flexDirection: 'column', overflow: 'hidden',
      }}>
        {/* Header */}
        <div style={{
          padding: '18px 26px', borderBottom: '1px solid var(--bg-glass-border)',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{
              width: '40px', height: '40px', borderRadius: '12px',
              background: 'rgba(79, 70, 229, 0.12)', color: '#4f46e5',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <FiAward size={20} />
            </div>
            <div>
              <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>
                {event ? 'Edit Event' : 'Create New Event'}
              </h2>
              <p style={{ fontSize: '12.5px', color: 'var(--text-muted)', margin: '2px 0 0' }}>
                {isLocked
                  ? 'Competition settings are locked because this event has already started or ended.'
                  : 'Configure schedule, competition rules, passage, capacity, and publishing state.'}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close modal" style={{ background: 'var(--bg-glass)', border: '1px solid var(--bg-glass-border)', borderRadius: '50%', width: '32px', height: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <FiX size={16} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} style={{ padding: '22px 26px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '18px' }}>
          {/* Basic Info */}
          <div style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', borderBottom: '1px solid var(--bg-glass-border)', paddingBottom: '6px' }}>
            Basic Information
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
            <div style={{ gridColumn: 'span 2' }}>
              <label style={labelStyle}>Event Title *</label>
              <input type="text" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Inter-College Typing Cup 2026" style={fieldStyle(errors.title)} required />
              {errors.title && <div style={errStyle}>{errors.title}</div>}
            </div>
            <div>
              <label style={labelStyle}>Language</label>
              <select value={language} onChange={e => setLanguage(e.target.value)} style={fieldStyle(false)}>
                {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Difficulty</label>
              <select value={difficulty} onChange={e => setDifficulty(e.target.value)} disabled={isLocked} style={fieldStyle(false)}>
                {DIFFICULTIES.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Visibility</label>
              <select value={visibility} onChange={e => setVisibility(e.target.value)} style={fieldStyle(false)}>
                <option value="public">Public</option>
                <option value="private">Private</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Banner Image URL (optional)</label>
              <input type="url" value={bannerUrl} onChange={e => setBannerUrl(e.target.value)} placeholder="https://..." style={fieldStyle(false)} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '14px' }}>
            <div>
              <label style={labelStyle}>Description</label>
              <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} placeholder="Brief overview of this typing competition..." style={{ ...fieldStyle(false), height: 'auto', padding: '10px 12px', resize: 'vertical' }} />
            </div>
            <div>
              <label style={labelStyle}>Event Rules (optional)</label>
              <textarea value={rules} onChange={e => setRules(e.target.value)} rows={2} placeholder="No copy-paste, tab-switch limits, tie-break rules..." style={{ ...fieldStyle(false), height: 'auto', padding: '10px 12px', resize: 'vertical' }} />
            </div>
          </div>

          {/* Schedule */}
          <div style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', borderBottom: '1px solid var(--bg-glass-border)', paddingBottom: '6px' }}>
            Schedule & Timing
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '14px' }}>
            <div>
              <label style={labelStyle}>Competition Date *</label>
              <input type="date" value={eventDate} onChange={e => setEventDate(e.target.value)} style={fieldStyle(errors.eventDate)} required />
              {errors.eventDate && <div style={errStyle}>{errors.eventDate}</div>}
            </div>
            <div>
              <label style={labelStyle}>Start Time</label>
              <input type="text" value={eventTime} onChange={e => setEventTime(e.target.value)} placeholder="10:00 AM" style={fieldStyle(false)} />
            </div>
            <div>
              <label style={labelStyle}>Duration (Min) *</label>
              <input type="number" min={1} max={120} value={duration} disabled={isLocked} onChange={e => setDuration(e.target.value)} style={fieldStyle(errors.duration)} required />
              {errors.duration && <div style={errStyle}>{errors.duration}</div>}
            </div>
            <div>
              <label style={labelStyle}>Time Zone</label>
              <select value={timezone} onChange={e => setTimezone(e.target.value)} style={fieldStyle(false)}>
                <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                <option value="UTC">UTC</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Registration Opens</label>
              <input type="datetime-local" value={registrationOpenAt} onChange={e => setRegistrationOpenAt(e.target.value)} style={fieldStyle(errors.registrationOpenAt)} />
              {errors.registrationOpenAt && <div style={errStyle}>{errors.registrationOpenAt}</div>}
            </div>
            <div>
              <label style={labelStyle}>Registration Closes</label>
              <input type="datetime-local" value={registrationDeadline} onChange={e => setRegistrationDeadline(e.target.value)} style={fieldStyle(errors.registrationDeadline)} />
              {errors.registrationDeadline && <div style={errStyle}>{errors.registrationDeadline}</div>}
            </div>
            <div>
              <label style={labelStyle}>Result Publication</label>
              <select value={resultPublication} onChange={e => setResultPublication(e.target.value)} style={fieldStyle(false)}>
                <option value="immediate">Immediate after completion</option>
                <option value="manual">Manual admin approval</option>
              </select>
            </div>
          </div>

          {/* Competition Configuration */}
          <div style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', borderBottom: '1px solid var(--bg-glass-border)', paddingBottom: '6px' }}>
            Competition Configuration
          </div>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <label style={{ ...labelStyle, marginBottom: 0 }}>Typing Passage</label>
              {!isLocked && (
                <button type="button" onClick={shuffleParagraph} className="btn btn-secondary btn-sm">
                  Shuffle {difficulty} Passage
                </button>
              )}
            </div>
            <textarea
              value={paragraph}
              onChange={e => setParagraph(e.target.value)}
              disabled={isLocked}
              rows={3}
              maxLength={20000}
              placeholder="Write a custom passage or shuffle one for the selected difficulty."
              style={{ ...fieldStyle(false), height: 'auto', padding: '10px 12px', resize: 'vertical' }}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '14px' }}>
            <div>
              <label style={labelStyle}>Max Participants *</label>
              <input type="number" min={1} value={maxParticipants} onChange={e => setMaxParticipants(e.target.value)} style={fieldStyle(errors.maxParticipants)} />
              {errors.maxParticipants && <div style={errStyle}>{errors.maxParticipants}</div>}
            </div>
            <div>
              <label style={labelStyle}>Min Accuracy (%)</label>
              <input type="number" min={0} max={100} value={minAccuracy} onChange={e => setMinAccuracy(e.target.value)} style={fieldStyle(errors.minAccuracy)} />
              {errors.minAccuracy && <div style={errStyle}>{errors.minAccuracy}</div>}
            </div>
            <div>
              <label style={labelStyle}>Ranking Method</label>
              <select value={rankingMethod} onChange={e => setRankingMethod(e.target.value)} style={fieldStyle(false)}>
                <option value="net_wpm_accuracy">Score (WPM × Accuracy)</option>
                <option value="wpm_first">Speed First (WPM)</option>
                <option value="accuracy_first">Accuracy First</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Attempt Limit</label>
              <input type="number" min={1} value={attemptLimit} onChange={e => setAttemptLimit(e.target.value)} style={fieldStyle(errors.attemptLimit)} />
              {errors.attemptLimit && <div style={errStyle}>{errors.attemptLimit}</div>}
            </div>
            <div>
              <label style={labelStyle}>Prize Pool (₹)</label>
              <input type="number" min={0} value={prize} onChange={e => setPrize(e.target.value)} placeholder="0" style={fieldStyle(errors.prize)} />
              {errors.prize && <div style={errStyle}>{errors.prize}</div>}
            </div>
            <div>
              <label style={labelStyle}>Entry Fee (₹)</label>
              <input type="number" min={0} value={entryFee} onChange={e => setEntryFee(e.target.value)} placeholder="0" style={fieldStyle(errors.entryFee)} />
              {errors.entryFee && <div style={errStyle}>{errors.entryFee}</div>}
            </div>
          </div>
          <div>
            <label style={labelStyle}>Eligibility Requirements (optional)</label>
            <input type="text" value={eligibility} onChange={e => setEligibility(e.target.value)} placeholder="e.g. Open to all enrolled students" style={fieldStyle(false)} />
          </div>

          {/* Payment Details (only shown when entry fee > 0) */}
          {Number(entryFee) > 0 && (
            <>
              <div style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', borderBottom: '1px solid var(--bg-glass-border)', paddingBottom: '6px' }}>
                Manual UPI Fallback Details
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={labelStyle}>UPI ID</label>
                  <input value={upiId} onChange={e => setUpiId(e.target.value)} style={fieldStyle(false)} />
                </div>
                <div>
                  <label style={labelStyle}>UPI QR Image URL</label>
                  <input type="url" value={qrCodeUrl} onChange={e => setQrCodeUrl(e.target.value)} style={fieldStyle(false)} />
                </div>
                <div>
                  <label style={labelStyle}>Payee Name</label>
                  <input value={payeeName} onChange={e => setPayeeName(e.target.value)} style={fieldStyle(false)} />
                </div>
                <div>
                  <label style={labelStyle}>WhatsApp Contact</label>
                  <input type="tel" value={whatsappPhone} onChange={e => setWhatsappPhone(e.target.value)} style={fieldStyle(false)} />
                </div>
                <div>
                  <label style={labelStyle}>Payment Notes</label>
                  <input value={paymentNotes} onChange={e => setPaymentNotes(e.target.value)} style={fieldStyle(false)} />
                </div>
              </div>
            </>
          )}

          {/* Footer Buttons */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '10px', borderTop: '1px solid var(--bg-glass-border)', paddingTop: '16px' }}>
            <button type="button" onClick={onClose} disabled={saving} className="btn btn-secondary">
              Cancel
            </button>
            <button type="submit" value="draft" disabled={saving} className="btn btn-secondary">
              {saving ? 'Saving...' : event ? 'Update Event' : 'Save as Draft'}
            </button>
            {!event && (
              <>
                <button type="submit" value="schedule" disabled={saving} className="btn btn-secondary">
                  Schedule Event
                </button>
                <button type="submit" value="publish" disabled={saving} className="btn btn-primary">
                  Publish Event
                </button>
              </>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}

export default function EventManager() {
  const { userData } = useAuth();
  const navigate = useNavigate();

  const [events, setEvents] = useState([]);
  const [enrollments, setEnrollments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState(null);
  const [detailsEvent, setDetailsEvent] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [notice, setNotice] = useState(null); // { type: 'success' | 'error', text: string }
  const [openMenuId, setOpenMenuId] = useState(null);

  // Tabs, Search, Filters, Sorting, Pagination
  const [activeTab, setActiveTab] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState('newest');
  const [showFilters, setShowFilters] = useState(false);
  const [filterDifficulty, setFilterDifficulty] = useState('All');
  const [filterLanguage, setFilterLanguage] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [analyticsTimeframe, setAnalyticsTimeframe] = useState('All Time');

  const noticeTimerRef = useRef(null);
  const showNotice = (type, text) => {
    setNotice({ type, text });
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(null), 5000);
  };

  useEffect(() => () => { if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current); }, []);

  const instituteId = userData?.instituteId || userData?.uid || 'default';
  const actorUid = userData?.uid || userData?.id || null;

  const logAdminAction = async (action, details) => {
    try {
      await addDoc(collection(db, 'adminLogs'), {
        action,
        actorUid,
        ...details,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      console.warn('Audit log write skipped:', err.message);
    }
  };

  // Real-time Firestore listeners (single subscription per collection)
  useEffect(() => {
    const unsubEvents = onSnapshot(collection(db, 'events'), (snap) => {
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      docs.sort((a, b) => (b.createdAt || b.eventDate || '').localeCompare(a.createdAt || a.eventDate || ''));
      setEvents(docs);
      setLoading(false);
    }, (err) => {
      console.error('Events listener error:', err);
      showNotice('error', 'Failed to load events: ' + (err.message || 'Permission denied'));
      setLoading(false);
    });

    const unsubEnrollments = onSnapshot(collection(db, 'event_enrollments'), (snap) => {
      setEnrollments(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, (err) => {
      console.warn('Enrollments listener error:', err.message);
    });

    return () => {
      unsubEvents();
      unsubEnrollments();
    };
  }, []);

  // Reset pagination when filters change
  useEffect(() => {
    setPage(1);
  }, [activeTab, searchQuery, sortOrder, filterDifficulty, filterLanguage, dateFrom, dateTo]);

  // Real enrollment counts per event derived directly from event_enrollments
  const enrollmentStats = useMemo(() => {
    const countByEvent = {};
    const uniqueKeys = new Set();
    for (const e of enrollments) {
      if (e.eventId) {
        countByEvent[e.eventId] = (countByEvent[e.eventId] || 0) + 1;
      }
      const key = e.studentId || e.email?.toLowerCase() || e.phone || e.id;
      if (key) uniqueKeys.add(key);
    }
    return {
      countByEvent,
      totalRegistrations: enrollments.length,
      uniqueParticipants: uniqueKeys.size,
    };
  }, [enrollments]);

  // Save / Update Event
  const handleSave = async (data, editId) => {
    if (saving) return;
    setSaving(true);
    const payload = {
      ...data,
      instituteId,
      updatedAt: new Date().toISOString(),
    };
    try {
      if (editId) {
        await setDoc(doc(db, 'events', editId), payload, { merge: true });
        await logAdminAction('UPDATE_EVENT', { eventId: editId, eventTitle: payload.title });
        showNotice('success', `Event "${payload.title}" updated successfully.`);
      } else {
        payload.createdAt = new Date().toISOString();
        payload.currentParticipants = 0;
        const created = await addDoc(collection(db, 'events'), payload);
        await logAdminAction(
          payload.published ? 'PUBLISH_EVENT' : 'CREATE_EVENT',
          { eventId: created.id, eventTitle: payload.title, status: payload.status }
        );
        showNotice('success', `Event "${payload.title}" created as ${payload.status}.`);
      }
      setShowModal(false);
      setEditingEvent(null);
    } catch (err) {
      showNotice('error', 'Failed to save event: ' + (err.message || 'Unknown error'));
    } finally {
      setSaving(false);
    }
  };

  // Duplicate Event as Draft
  const handleDuplicate = async (ev) => {
    try {
      const { id, competitionId: _competitionId, endedAt: _endedAt, finalizedAt: _finalizedAt, createdAt: _createdAt, updatedAt: _updatedAt, currentParticipants: _currentParticipants, ...rest } = ev;
      const copyPayload = {
        ...rest,
        title: `${ev.title} (Copy)`,
        status: EVENT_STATES.DRAFT,
        published: false,
        currentParticipants: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const created = await addDoc(collection(db, 'events'), copyPayload);
      await logAdminAction('DUPLICATE_EVENT', { eventId: created.id, sourceEventId: id, eventTitle: copyPayload.title });
      showNotice('success', `Duplicated "${ev.title}" as a draft.`);
    } catch (err) {
      showNotice('error', 'Failed to duplicate event: ' + (err.message || 'Unknown error'));
    }
  };

  // Copy Public Event Link
  const handleCopyEventLink = async (ev) => {
    const url = `${window.location.origin}/events?register=${encodeURIComponent(ev.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      showNotice('success', `Public link copied for "${ev.title}".`);
    } catch {
      showNotice('error', 'Could not copy link to clipboard.');
    }
  };

  // Secure Backend Event Deletion (fixes client-side transaction.get(query) bug)
  const handleDelete = async (id) => {
    if (deletingId) return;
    const event = events.find(item => item.id === id);
    if (!event) return;

    if (event.status === EVENT_STATES.LIVE) {
      showNotice('error', 'Live events cannot be permanently deleted. Cancel the event first.');
      return;
    }

    const regCount = enrollmentStats.countByEvent[id] || 0;
    const confirmText = regCount > 0
      ? `Permanently delete "${event.title}" and ALL ${regCount} dependent registration record(s)? This cannot be undone. Consider Archiving instead if you want to keep history.`
      : `Permanently delete "${event.title}"? This action cannot be undone.`;

    const ok = await confirmDialog(confirmText, {
      title: regCount > 0 ? 'Permanent Delete (with cleanup)' : 'Delete Event',
      confirmText: regCount > 0 ? 'Delete All & Cleanup' : 'Delete Permanently',
      danger: true,
    });
    if (!ok) return;

    setDeletingId(id);
    try {
      const useCloudFunctions = import.meta.env.VITE_ENABLE_CLOUD_FUNCTIONS === 'true';
      let result = null;

      if (useCloudFunctions) {
        const response = await deleteEventCallable({
          eventId: id,
          forceDelete: regCount > 0,
          reason: 'Admin permanent deletion from Event Manager',
        });
        result = response?.data || {};
      } else {
        // Direct Firestore cleanup (Firebase Spark free plan — uses getDocs + writeBatch, never transaction.get(query))
        const eventRef = doc(db, 'events', id);
        const eventSnap = await getDoc(eventRef);
        if (!eventSnap.exists()) {
          result = { deleted: false, alreadyDeleted: true };
        } else {
          const eventData = eventSnap.data() || {};
          if (eventData.status === EVENT_STATES.LIVE) {
            throw new Error('Live events cannot be permanently deleted. Cancel the event first.');
          }

          const regSnap = await getDocs(query(collection(db, 'event_enrollments'), where('eventId', '==', id)));
          const deleteRefsInBatches = async (refs) => {
            let count = 0;
            for (let i = 0; i < refs.length; i += 400) {
              const batch = writeBatch(db);
              const chunk = refs.slice(i, i + 400);
              chunk.forEach(ref => batch.delete(ref));
              await batch.commit();
              count += chunk.length;
            }
            return count;
          };

          const deletedRegistrations = await deleteRefsInBatches(regSnap.docs.map(d => d.ref));
          let deletedParticipants = 0;
          if (eventData.competitionId && typeof eventData.competitionId === 'string' && !eventData.competitionId.includes('/')) {
            const compRef = doc(db, 'competitions', eventData.competitionId);
            const compSnap = await getDoc(compRef);
            if (compSnap.exists() && compSnap.data()?.eventId === id) {
              const partSnap = await getDocs(collection(db, 'competitions', eventData.competitionId, 'participants'));
              deletedParticipants = await deleteRefsInBatches(partSnap.docs.map(d => d.ref));
              await deleteDoc(compRef);
            }
            await deleteDoc(doc(db, 'competition_history', `event_${eventData.competitionId}`)).catch(() => {});
          }

          await deleteDoc(eventRef);
          await logAdminAction('DELETE_EVENT', {
            eventId: id,
            eventTitle: eventData.title || '',
            deletedRegistrations,
            deletedParticipants,
            deletedCount: 1 + deletedRegistrations + deletedParticipants,
          });
          result = { deleted: true, deletedRegistrations, deletedParticipants };
        }
      }

      if (result.alreadyDeleted) {
        showNotice('success', `"${event.title}" was already deleted.`);
      } else if (result.deleted) {
        const extra = result.deletedRegistrations
          ? ` (cleaned ${result.deletedRegistrations} registration(s), ${result.deletedParticipants || 0} participant record(s))`
          : '';
        showNotice('success', `Deleted "${event.title}" permanently${extra}.`);
      } else {
        showNotice('error', 'Deletion was not confirmed. Please refresh and try again.');
      }
      if (detailsEvent?.id === id) setDetailsEvent(null);
    } catch (err) {
      showNotice('error', err.message || 'Delete failed. The event was NOT removed.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleRegistrationStatus = async (event, targetStatus) => {
    try {
      const eventRef = doc(db, 'events', event.id);
      await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(eventRef);
        if (!snapshot.exists() || snapshot.data().status !== event.status) {
          throw new Error('The event status changed. Refresh and try again.');
        }
        const current = snapshot.data();
        const unpublishing = targetStatus === EVENT_STATES.DRAFT;
        const editablePublication = [
          EVENT_STATES.PUBLISHED, EVENT_STATES.REGISTRATION_OPEN,
          EVENT_STATES.REGISTRATION_CLOSED, EVENT_STATES.SCHEDULED
        ].includes(current.status);
        if (!(unpublishing && editablePublication) && !canTransitionEvent(current.status, targetStatus)) {
          throw new Error(`Invalid transition from ${current.status} to ${targetStatus}.`);
        }
        transaction.update(eventRef, {
          status: targetStatus,
          published: ![EVENT_STATES.DRAFT, EVENT_STATES.CANCELLED, EVENT_STATES.ARCHIVED].includes(targetStatus),
          updatedAt: new Date().toISOString(),
        });
      });
      await logAdminAction('EVENT_STATUS_CHANGED', { eventId: event.id, eventTitle: event.title, from: event.status, to: targetStatus });
      showNotice('success', `"${event.title}" status changed to ${getStatusMeta(targetStatus).label}.`);
    } catch (error) {
      showNotice('error', error.message || 'Could not update event status.');
    }
  };

  const handleCompetitionStatus = async (event, targetStatus) => {
    const starting = targetStatus === EVENT_STATES.LIVE;
    const action = starting ? 'Start competition' : 'End competition';
    if (!await confirmDialog(`${action} for "${event.title}"?`, {
      title: action,
      confirmText: starting ? 'Start' : 'End',
    })) return;

    try {
      const eventRef = doc(db, 'events', event.id);
      const competitionId = await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(eventRef);
        if (!snapshot.exists()) throw new Error('This event no longer exists.');
        const current = snapshot.data();
        if (current.status === targetStatus || !canTransitionEvent(current.status, targetStatus)) {
          throw new Error('The event status changed. Refresh and try again.');
        }

        if (starting) {
          if (current.competitionId) throw new Error('This event already has a competition.');
          const competitionRef = doc(collection(db, 'competitions'));
          const durSec = Number(current.duration) || 600;
          const nowMs = Date.now();
          transaction.set(competitionRef, {
            title: current.title,
            eventId: event.id,
            instituteId: current.instituteId || instituteId,
            duration: durSec,
            difficulty: current.difficulty || 'Medium',
            paragraph: current.paragraph || getParagraphForDuration({
              durationSeconds: durSec,
              difficulty: String(current.difficulty || 'easy').toLowerCase(),
            }),
            status: 'active',
            startTime: serverTimestamp(),
            endsAt: new Date(nowMs + durSec * 1000).toISOString(),
            finalizedAt: null,
          });
          transaction.update(eventRef, {
            status: targetStatus,
            competitionId: competitionRef.id,
            updatedAt: new Date().toISOString(),
          });
          return competitionRef.id;
        }

        if (!current.competitionId) throw new Error('This event has no linked competition.');
        const competitionRef = doc(db, 'competitions', current.competitionId);
        const competition = await transaction.get(competitionRef);
        if (competition.data()?.eventId !== event.id) {
          throw new Error('The competition does not belong to this event.');
        }
        transaction.update(competitionRef, { status: 'ended', endedAt: new Date().toISOString() });
        transaction.update(eventRef, { status: targetStatus, updatedAt: new Date().toISOString() });
        return competitionRef.id;
      });
      await logAdminAction(starting ? 'START_COMPETITION' : 'END_COMPETITION', { eventId: event.id, eventTitle: event.title, competitionId });
      navigate(`/leaderboard/${competitionId}`);
    } catch (error) {
      showNotice('error', error.message || 'Could not update competition status.');
    }
  };

  // Export real CSV
  const handleExportReports = () => {
    const csvRows = [
      ['Title', 'Date', 'Time', 'Language', 'Difficulty', 'Status', 'Registrations', 'Max', 'Prize', 'Entry Fee'].join(','),
      ...filteredEvents.map(e => [
        `"${String(e.title || '').replace(/"/g, '""')}"`,
        `"${e.eventDate || ''}"`,
        `"${e.eventTime || ''}"`,
        `"${e.language || 'English'}"`,
        `"${e.difficulty || 'Medium'}"`,
        `"${e.status || ''}"`,
        enrollmentStats.countByEvent[e.id] ?? (Number(e.currentParticipants) || 0),
        e.maxParticipants || '',
        e.prize || 0,
        e.entryFee || 0,
      ].join(',')),
    ];
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ZTypers_Events_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Filtered & Sorted Events
  const filteredEvents = useMemo(() => {
    return events.filter(e => {
      if (activeTab === 'Live' && e.status !== EVENT_STATES.LIVE) return false;
      if (activeTab === 'Upcoming' && ![EVENT_STATES.PUBLISHED, EVENT_STATES.REGISTRATION_OPEN, EVENT_STATES.REGISTRATION_CLOSED, EVENT_STATES.SCHEDULED].includes(e.status)) return false;
      if (activeTab === 'Completed' && e.status !== EVENT_STATES.COMPLETED) return false;
      if (activeTab === 'Cancelled' && e.status !== EVENT_STATES.CANCELLED) return false;
      if (activeTab === 'Draft' && e.status !== EVENT_STATES.DRAFT) return false;
      if (activeTab === 'Archived' && e.status !== EVENT_STATES.ARCHIVED) return false;

      if (filterDifficulty !== 'All' && (e.difficulty || 'Medium') !== filterDifficulty) return false;
      if (filterLanguage !== 'All' && (e.language || 'English') !== filterLanguage) return false;
      if (dateFrom && (e.eventDate || '') < dateFrom) return false;
      if (dateTo && (e.eventDate || '') > dateTo) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!(e.title || '').toLowerCase().includes(q) && !(e.description || '').toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    }).sort((a, b) => {
      if (sortOrder === 'newest') return (b.eventDate || '').localeCompare(a.eventDate || '');
      if (sortOrder === 'oldest') return (a.eventDate || '').localeCompare(b.eventDate || '');
      if (sortOrder === 'prize') return (Number(b.prize) || 0) - (Number(a.prize) || 0);
      if (sortOrder === 'participants') {
        const ca = enrollmentStats.countByEvent[a.id] ?? (Number(a.currentParticipants) || 0);
        const cb = enrollmentStats.countByEvent[b.id] ?? (Number(b.currentParticipants) || 0);
        return cb - ca;
      }
      return 0;
    });
  }, [events, activeTab, searchQuery, sortOrder, filterDifficulty, filterLanguage, dateFrom, dateTo, enrollmentStats]);

  const totalPages = Math.max(1, Math.ceil(filteredEvents.length / PAGE_SIZE));
  const paginatedEvents = filteredEvents.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // Real KPI stats from actual Firestore data
  const kpiStats = useMemo(() => {
    const totalEvents = events.length;
    const liveCount = events.filter(e => e.status === EVENT_STATES.LIVE).length;
    const upcomingCount = events.filter(e => [EVENT_STATES.PUBLISHED, EVENT_STATES.REGISTRATION_OPEN, EVENT_STATES.REGISTRATION_CLOSED, EVENT_STATES.SCHEDULED].includes(e.status)).length;
    const completedCount = events.filter(e => e.status === EVENT_STATES.COMPLETED).length;
    const cancelledCount = events.filter(e => e.status === EVENT_STATES.CANCELLED).length;
    const draftCount = events.filter(e => e.status === EVENT_STATES.DRAFT).length;
    return {
      totalEvents,
      liveCount,
      upcomingCount,
      completedCount,
      cancelledCount,
      draftCount,
      totalRegistrations: enrollmentStats.totalRegistrations,
      uniqueParticipants: enrollmentStats.uniqueParticipants,
    };
  }, [events, enrollmentStats]);

  // Analytics Donut Chart filtered by actual timeframe
  const analyticsEvents = useMemo(() => {
    if (analyticsTimeframe === 'All Time') return events;
    const now = new Date();
    return events.filter(e => {
      const refDate = new Date(e.eventDate || e.createdAt || '');
      if (!Number.isFinite(refDate.getTime())) return false;
      if (analyticsTimeframe === 'This Year') return refDate.getFullYear() === now.getFullYear();
      if (analyticsTimeframe === 'This Month') {
        return refDate.getFullYear() === now.getFullYear() && refDate.getMonth() === now.getMonth();
      }
      return true;
    });
  }, [events, analyticsTimeframe]);

  const donutData = useMemo(() => {
    const live = analyticsEvents.filter(e => e.status === EVENT_STATES.LIVE).length;
    const upcoming = analyticsEvents.filter(e => [EVENT_STATES.PUBLISHED, EVENT_STATES.REGISTRATION_OPEN, EVENT_STATES.REGISTRATION_CLOSED, EVENT_STATES.SCHEDULED].includes(e.status)).length;
    const completed = analyticsEvents.filter(e => e.status === EVENT_STATES.COMPLETED).length;
    const cancelled = analyticsEvents.filter(e => e.status === EVENT_STATES.CANCELLED).length;
    const draft = analyticsEvents.filter(e => e.status === EVENT_STATES.DRAFT).length;
    const total = analyticsEvents.length;
    const pct = (n) => total ? ((n / total) * 100).toFixed(1) : '0.0';
    return {
      total,
      counts: { live, upcoming, completed, cancelled, draft },
      percents: { live: pct(live), upcoming: pct(upcoming), completed: pct(completed), cancelled: pct(cancelled), draft: pct(draft) },
      datasets: [{
        data: total ? [live, upcoming, completed, cancelled, draft] : [1],
        backgroundColor: total ? ['#10b981', '#f59e0b', '#3b82f6', '#ef4444', '#94a3b8'] : ['#e2e8f0'],
        borderWidth: 0,
        cutout: '72%',
      }],
    };
  }, [analyticsEvents]);

  return (
    <div style={{
      minHeight: '100vh', backgroundColor: 'var(--bg-glass)', color: 'var(--text-primary)',
      fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
      padding: '24px 32px 60px', width: '100%', boxSizing: 'border-box',
    }}>
      <Seo
        title="Event Management | Z Typers Admin"
        description="Create, manage, monitor, and delete typing tournament events using real Firestore data."
      />

      {/* 1. HEADER */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '22px', flexWrap: 'wrap', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{
            width: '46px', height: '46px', borderRadius: '14px',
            background: 'rgba(79, 70, 229, 0.12)', border: '1px solid rgba(99, 102, 241, 0.35)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#4f46e5',
          }}>
            <FiCalendar size={22} />
          </div>
          <div>
            <h1 style={{ fontSize: '23px', fontWeight: 600, color: 'var(--text-primary)', margin: 0, letterSpacing: '-0.02em' }}>
              Event Management
            </h1>
            <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '2px 0 0' }}>
              Real-time Firestore event lifecycle, registrations, analytics & safe cleanup
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {userData?.role === 'superadmin' && (
            <button type="button" className="btn btn-secondary" aria-expanded={maintenanceOpen} onClick={() => setMaintenanceOpen(o => !o)}>
              Data Maintenance
            </button>
          )}
          <button
            type="button"
            onClick={() => { setEditingEvent(null); setShowModal(true); }}
            className="btn btn-primary"
            style={{ height: '40px', padding: '0 18px', borderRadius: '12px', display: 'inline-flex', alignItems: 'center', gap: '7px' }}
          >
            <FiPlus size={17} /> Create New Event
          </button>
        </div>
      </div>

      {/* Genuine Status / Error Banner */}
      {notice && (
        <div role={notice.type === 'error' ? 'alert' : 'status'} style={{
          padding: '12px 16px', borderRadius: '12px', marginBottom: '18px',
          background: notice.type === 'error' ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.14)',
          border: `1px solid ${notice.type === 'error' ? '#fecaca' : '#a7f3d0'}`,
          color: notice.type === 'error' ? '#ef4444' : '#10b981',
          fontSize: '13px', fontWeight: 500,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px',
        }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            {notice.type === 'error' ? <FiAlertTriangle size={15} /> : <FiCheck size={15} />}
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', display: 'flex' }}>
            <FiX size={15} />
          </button>
        </div>
      )}

      {/* 2. REAL KPI STATS (8 real metrics from Firestore) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '12px', marginBottom: '22px' }}>
        {[
          { label: 'Total Events', value: kpiStats.totalEvents, color: '#4f46e5', bg: '#eef2ff', icon: <FiRadio size={18} /> },
          { label: 'Live Events', value: kpiStats.liveCount, color: '#059669', bg: '#ecfdf5', icon: <FiCheckCircle size={18} /> },
          { label: 'Upcoming', value: kpiStats.upcomingCount, color: '#d97706', bg: '#fffbeb', icon: <FiCalendar size={18} /> },
          { label: 'Completed', value: kpiStats.completedCount, color: '#2563eb', bg: '#eff6ff', icon: <FiAward size={18} /> },
          { label: 'Draft Events', value: kpiStats.draftCount, color: 'var(--text-muted)', bg: '#f1f5f9', icon: <FiFileText size={18} /> },
          { label: 'Cancelled', value: kpiStats.cancelledCount, color: '#dc2626', bg: '#fef2f2', icon: <FiSlash size={18} /> },
          { label: 'Total Registrations', value: kpiStats.totalRegistrations, color: '#7c3aed', bg: '#f5f3ff', icon: <FiUsers size={18} /> },
          { label: 'Unique Participants', value: kpiStats.uniqueParticipants, color: '#db2777', bg: '#fdf2f8', icon: <FiUsers size={18} /> },
        ].map((card, i) => (
          <div key={i} style={{ background: 'var(--bg-card)', borderRadius: '14px', padding: '14px 16px', border: '1px solid var(--bg-glass-border)', display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '40px', height: '40px', borderRadius: '11px', background: card.bg, color: card.color, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              {card.icon}
            </div>
            <div>
              <div style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-muted)' }}>{card.label}</div>
              <div style={{ fontSize: '20px', fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1.2 }}>{card.value.toLocaleString()}</div>
            </div>
          </div>
        ))}
      </div>

      {/* 3. MAIN GRID */}
      <div className="event-mgr-grid" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px', gap: '20px', alignItems: 'start' }}>
        <style>{`@media (max-width: 1024px) { .event-mgr-grid { grid-template-columns: 1fr !important; } }`}</style>

        {/* LEFT: Events Table */}
        <div style={{ background: 'var(--bg-card)', borderRadius: '18px', border: '1px solid var(--bg-glass-border)', padding: '20px' }}>
          {/* Tabs + Search + Filter + Sort */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', borderBottom: '1px solid var(--bg-glass-border)', paddingBottom: '14px', marginBottom: '14px' }}>
            <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
              {['All', 'Live', 'Upcoming', 'Completed', 'Draft', 'Cancelled', 'Archived'].map(tab => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  style={{
                    background: 'none', border: 'none', padding: '4px 0', fontSize: '13px',
                    fontWeight: activeTab === tab ? 700 : 500,
                    color: activeTab === tab ? '#2563eb' : 'var(--text-muted)',
                    borderBottom: activeTab === tab ? '2px solid #2563eb' : '2px solid transparent',
                    cursor: 'pointer',
                  }}
                >
                  {tab}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ position: 'relative' }}>
                <FiSearch style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} size={13} />
                <input
                  type="text"
                  placeholder="Search events..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  style={{ height: '34px', width: '170px', padding: '0 10px 0 30px', borderRadius: '9px', border: '1px solid var(--bg-glass-border)', fontSize: '12.5px', outline: 'none' }}
                />
              </div>
              <button
                type="button"
                onClick={() => setShowFilters(f => !f)}
                style={{
                  height: '34px', padding: '0 11px', borderRadius: '9px',
                  border: `1px solid ${showFilters ? '#2563eb' : '#cbd5e1'}`,
                  background: showFilters ? 'rgba(37, 99, 235, 0.12)' : 'var(--bg-card)',
                  color: showFilters ? '#2563eb' : 'var(--text-primary)',
                  fontSize: '12.5px', fontWeight: 500, cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: '5px',
                }}
              >
                <FiFilter size={13} /> Filter
              </button>
              <select
                value={sortOrder}
                onChange={e => setSortOrder(e.target.value)}
                style={{ height: '34px', padding: '0 10px', borderRadius: '9px', border: '1px solid var(--bg-glass-border)', background: 'var(--bg-card)', fontSize: '12.5px', cursor: 'pointer' }}
              >
                <option value="newest">Newest First</option>
                <option value="oldest">Oldest First</option>
                <option value="participants">Most Participants</option>
                <option value="prize">Highest Prize</option>
              </select>
            </div>
          </div>

          {/* Expandable Real Filter Bar */}
          {showFilters && (
            <div style={{
              display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'end',
              padding: '12px 14px', borderRadius: '12px', background: 'var(--bg-glass)',
              border: '1px solid var(--bg-glass-border)', marginBottom: '14px', fontSize: '12px',
            }}>
              <div>
                <label style={{ display: 'block', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600 }}>Difficulty</label>
                <select value={filterDifficulty} onChange={e => setFilterDifficulty(e.target.value)} style={{ height: '32px', padding: '0 8px', borderRadius: '8px', border: '1px solid var(--bg-glass-border)' }}>
                  <option value="All">All</option>
                  {DIFFICULTIES.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600 }}>Language</label>
                <select value={filterLanguage} onChange={e => setFilterLanguage(e.target.value)} style={{ height: '32px', padding: '0 8px', borderRadius: '8px', border: '1px solid var(--bg-glass-border)' }}>
                  <option value="All">All</option>
                  {LANGUAGES.map(l => <option key={l} value={l}>{l}</option>)}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600 }}>From Date</label>
                <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} style={{ height: '32px', padding: '0 8px', borderRadius: '8px', border: '1px solid var(--bg-glass-border)' }} />
              </div>
              <div>
                <label style={{ display: 'block', color: 'var(--text-muted)', marginBottom: '4px', fontWeight: 600 }}>To Date</label>
                <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} style={{ height: '32px', padding: '0 8px', borderRadius: '8px', border: '1px solid var(--bg-glass-border)' }} />
              </div>
              <button
                type="button"
                onClick={() => { setFilterDifficulty('All'); setFilterLanguage('All'); setDateFrom(''); setDateTo(''); setSearchQuery(''); }}
                className="btn btn-secondary btn-sm"
              >
                Clear Filters
              </button>
            </div>
          )}

          {/* Table */}
          {loading ? (
            <div style={{ padding: '48px 20px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading events from Firestore...</div>
          ) : paginatedEvents.length === 0 ? (
            <div style={{ padding: '52px 20px', textAlign: 'center' }}>
              <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '6px' }}>
                {events.length === 0 ? 'No events created yet' : 'No events match your filters'}
              </div>
              <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '16px' }}>
                {events.length === 0 ? 'Click "Create New Event" to publish your first real tournament.' : 'Try adjusting your search or filter criteria.'}
              </p>
              {events.length === 0 && (
                <button type="button" onClick={() => { setEditingEvent(null); setShowModal(true); }} className="btn btn-primary btn-sm">
                  <FiPlus size={14} /> Create New Event
                </button>
              )}
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', textAlign: 'left' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--bg-glass-border)', color: 'var(--text-muted)' }}>
                    <th style={{ padding: '11px 12px', fontWeight: 600 }}>Event</th>
                    <th style={{ padding: '11px 12px', fontWeight: 600 }}>Status</th>
                    <th style={{ padding: '11px 12px', fontWeight: 600 }}>Registrations</th>
                    <th style={{ padding: '11px 12px', fontWeight: 600 }}>Date & Time</th>
                    <th style={{ padding: '11px 12px', fontWeight: 600 }}>Duration</th>
                    <th style={{ padding: '11px 12px', fontWeight: 600 }}>Prize</th>
                    <th style={{ padding: '11px 12px', fontWeight: 600, textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedEvents.map(ev => {
                    const meta = getStatusMeta(ev.status);
                    const isLive = ev.status === EVENT_STATES.LIVE;
                    const isUpcoming = [EVENT_STATES.PUBLISHED, EVENT_STATES.REGISTRATION_OPEN, EVENT_STATES.REGISTRATION_CLOSED, EVENT_STATES.SCHEDULED].includes(ev.status);
                    const regCount = enrollmentStats.countByEvent[ev.id] ?? (Number(ev.currentParticipants) || 0);
                    return (
                      <tr key={ev.id} style={{ borderBottom: '1px solid var(--bg-glass-border)' }}>
                        <td style={{ padding: '12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div style={{
                              width: '36px', height: '36px', borderRadius: '10px', flexShrink: 0,
                              background: meta.bg, color: meta.color,
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                            }}>
                              {isLive ? <FiRadio size={16} /> : <FiAward size={16} />}
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '13.5px' }}>{ev.title}</div>
                              <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                                {ev.language || 'English'} · {ev.difficulty || 'Medium'} · {ev.visibility === 'private' ? 'Private' : 'Public'}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: '12px' }}>
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', gap: '5px',
                            padding: '3px 9px', borderRadius: '999px', fontSize: '11.5px', fontWeight: 600,
                            color: meta.color, background: meta.bg, border: `1px solid ${meta.border}`,
                            whiteSpace: 'nowrap',
                          }}>
                            <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: meta.dot }} />
                            {meta.label}
                          </span>
                        </td>
                        <td style={{ padding: '12px', fontWeight: 500 }}>
                          {regCount} / {ev.maxParticipants || '—'}
                        </td>
                        <td style={{ padding: '12px' }}>
                          <div style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{ev.eventDate || '—'}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{ev.eventTime || '—'}</div>
                        </td>
                        <td style={{ padding: '12px', color: 'var(--text-secondary)' }}>
                          {Number(ev.duration) > 0 ? `${Math.round(Number(ev.duration) / 60)} min` : '—'}
                        </td>
                        <td style={{ padding: '12px', fontWeight: 600 }}>
                          {Number(ev.prize) > 0 ? `₹${Number(ev.prize).toLocaleString('en-IN')}` : '—'}
                        </td>
                        <td style={{ padding: '12px', textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', position: 'relative' }}>
                            <button type="button" onClick={() => setDetailsEvent(ev)} title="View Event Details"
                              style={{ width: '30px', height: '30px', borderRadius: '8px', background: 'var(--bg-glass)', border: '1px solid var(--bg-glass-border)', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                              <FiEye size={13} />
                            </button>
                            <button type="button" onClick={() => { setEditingEvent(ev); setShowModal(true); }} title="Edit Event"
                              style={{ width: '30px', height: '30px', borderRadius: '8px', background: 'rgba(37, 99, 235, 0.12)', border: '1px solid rgba(59, 130, 246, 0.35)', color: '#2563eb', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                              <FiEdit2 size={13} />
                            </button>
                            <button type="button" onClick={() => handleDelete(ev.id)} disabled={deletingId === ev.id || isLive} title={isLive ? 'Cancel live event before deleting' : 'Delete Event'}
                              style={{ width: '30px', height: '30px', borderRadius: '8px', background: 'rgba(239, 68, 68, 0.14)', border: '1px solid rgba(239, 68, 68, 0.35)', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: (deletingId === ev.id || isLive) ? 'not-allowed' : 'pointer', opacity: (deletingId === ev.id || isLive) ? 0.45 : 1 }}>
                              <FiTrash2 size={13} />
                            </button>
                            <button type="button" onClick={() => setOpenMenuId(openMenuId === ev.id ? null : ev.id)} title="More Actions"
                              style={{ width: '30px', height: '30px', borderRadius: '8px', background: 'var(--bg-card)', border: '1px solid var(--bg-glass-border)', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                              <FiMoreVertical size={13} />
                            </button>

                            {openMenuId === ev.id && (
                              <div style={{
                                position: 'absolute', right: 0, top: '36px', zIndex: 60, width: '200px',
                                background: 'var(--bg-card)', borderRadius: '12px', border: '1px solid var(--bg-glass-border)',
                                boxShadow: '0 10px 25px rgba(0,0,0,0.12)', padding: '6px',
                                display: 'flex', flexDirection: 'column', gap: '3px', textAlign: 'left',
                              }}>
                                <button type="button" className="btn btn-secondary btn-sm" style={{ justifyContent: 'flex-start' }}
                                  onClick={() => { setOpenMenuId(null); navigate(`/admin/event-analytics/${ev.id}`); }}>
                                  <FiBarChart2 size={13} /> Analytics & Participants
                                </button>
                                <button type="button" className="btn btn-secondary btn-sm" style={{ justifyContent: 'flex-start' }}
                                  onClick={() => { setOpenMenuId(null); handleCopyEventLink(ev); }}>
                                  <FiCopy size={13} /> Copy Event Link
                                </button>
                                {ev.published && ev.visibility !== 'private' && (
                                  <button type="button" className="btn btn-secondary btn-sm" style={{ justifyContent: 'flex-start' }}
                                    onClick={() => { setOpenMenuId(null); window.open(`/events?register=${encodeURIComponent(ev.id)}`, '_blank'); }}>
                                    <FiExternalLink size={13} /> Preview Public Event
                                  </button>
                                )}
                                <button type="button" className="btn btn-secondary btn-sm" style={{ justifyContent: 'flex-start' }}
                                  onClick={() => { setOpenMenuId(null); handleDuplicate(ev); }}>
                                  <FiCopy size={13} /> Duplicate as Draft
                                </button>
                                {ev.status === EVENT_STATES.DRAFT && (
                                  <button type="button" className="btn btn-primary btn-sm" style={{ justifyContent: 'flex-start' }}
                                    onClick={() => { setOpenMenuId(null); handleRegistrationStatus(ev, EVENT_STATES.PUBLISHED); }}>
                                    Publish Event
                                  </button>
                                )}
                                {ev.status === EVENT_STATES.PUBLISHED && (
                                  <button type="button" className="btn btn-secondary btn-sm" style={{ justifyContent: 'flex-start' }}
                                    onClick={() => { setOpenMenuId(null); handleRegistrationStatus(ev, EVENT_STATES.REGISTRATION_OPEN); }}>
                                    Open Registration
                                  </button>
                                )}
                                {ev.status === EVENT_STATES.REGISTRATION_OPEN && (
                                  <button type="button" className="btn btn-secondary btn-sm" style={{ justifyContent: 'flex-start' }}
                                    onClick={() => { setOpenMenuId(null); handleRegistrationStatus(ev, EVENT_STATES.REGISTRATION_CLOSED); }}>
                                    Close Registration
                                  </button>
                                )}
                                {ev.published && isUpcoming && (
                                  <button type="button" className="btn btn-secondary btn-sm" style={{ justifyContent: 'flex-start' }}
                                    onClick={() => { setOpenMenuId(null); handleRegistrationStatus(ev, EVENT_STATES.DRAFT); }}>
                                    Unpublish (Draft)
                                  </button>
                                )}
                                {((!ev.competitionId && canTransitionEvent(ev.status, EVENT_STATES.LIVE) && !isLive) || (isLive && ev.competitionId)) && (
                                  <button type="button" className="btn btn-secondary btn-sm" style={{ justifyContent: 'flex-start', color: '#059669' }}
                                    onClick={() => { setOpenMenuId(null); handleCompetitionStatus(ev, isLive ? EVENT_STATES.COMPLETED : EVENT_STATES.LIVE); }}>
                                    <FiPlay size={13} /> {isLive ? 'End Competition' : 'Start Competition'}
                                  </button>
                                )}
                                {[EVENT_STATES.COMPLETED, EVENT_STATES.CANCELLED].includes(ev.status) && (
                                  <button type="button" className="btn btn-secondary btn-sm" style={{ justifyContent: 'flex-start' }}
                                    onClick={() => { setOpenMenuId(null); handleRegistrationStatus(ev, EVENT_STATES.ARCHIVED); }}>
                                    <FiArchive size={13} /> Archive Event
                                  </button>
                                )}
                                {(isUpcoming || ev.status === EVENT_STATES.DRAFT || isLive) && (
                                  <button type="button" className="btn btn-secondary btn-sm" style={{ justifyContent: 'flex-start', color: '#dc2626' }}
                                    onClick={async () => {
                                      setOpenMenuId(null);
                                      if (await confirmDialog(`Cancel "${ev.title}"?`, { title: 'Cancel Event', confirmText: 'Cancel Event', danger: true })) {
                                        handleRegistrationStatus(ev, EVENT_STATES.CANCELLED);
                                      }
                                    }}>
                                    <FiSlash size={13} /> Cancel Event
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination Footer */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '16px', paddingTop: '14px', borderTop: '1px solid var(--bg-glass-border)', fontSize: '12.5px', color: 'var(--text-muted)', flexWrap: 'wrap', gap: '10px' }}>
            <div>Showing {paginatedEvents.length} of {filteredEvents.length} filtered event(s) ({events.length} total in DB)</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button type="button" className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>
                <FiChevronLeft size={14} /> Prev
              </button>
              <span style={{ padding: '0 6px', fontWeight: 500 }}>Page {page} / {totalPages}</span>
              <button type="button" className="btn btn-secondary btn-sm" disabled={page >= totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}>
                Next <FiChevronRight size={14} />
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT: Analytics & Quick Actions */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div style={{ background: 'var(--bg-card)', borderRadius: '18px', border: '1px solid var(--bg-glass-border)', padding: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 600, margin: 0, color: 'var(--text-primary)' }}>Status Distribution</h3>
              <select
                value={analyticsTimeframe}
                onChange={e => setAnalyticsTimeframe(e.target.value)}
                style={{ fontSize: '11.5px', fontWeight: 500, border: '1px solid var(--bg-glass-border)', borderRadius: '8px', padding: '3px 8px', outline: 'none' }}
              >
                <option value="All Time">All Time</option>
                <option value="This Year">This Year</option>
                <option value="This Month">This Month</option>
              </select>
            </div>

            <div style={{ position: 'relative', width: '156px', height: '156px', margin: '0 auto 14px' }}>
              <Doughnut data={donutData} options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }} />
              <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                <span style={{ fontSize: '22px', fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1 }}>{donutData.total}</span>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, marginTop: '2px' }}>Events</span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', fontSize: '12px' }}>
              {[
                { label: 'Live', color: '#10b981', count: donutData.counts.live, pct: donutData.percents.live },
                { label: 'Upcoming', color: '#f59e0b', count: donutData.counts.upcoming, pct: donutData.percents.upcoming },
                { label: 'Completed', color: '#3b82f6', count: donutData.counts.completed, pct: donutData.percents.completed },
                { label: 'Cancelled', color: '#ef4444', count: donutData.counts.cancelled, pct: donutData.percents.cancelled },
                { label: 'Draft', color: 'var(--text-muted)', count: donutData.counts.draft, pct: donutData.percents.draft },
              ].map((row, idx) => (
                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-secondary)' }}>
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: row.color }} /> {row.label}
                  </span>
                  <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{row.count} ({row.pct}%)</span>
                </div>
              ))}
            </div>
          </div>

          <div style={{ background: 'var(--bg-card)', borderRadius: '18px', border: '1px solid var(--bg-glass-border)', padding: '20px' }}>
            <h3 style={{ fontSize: '15px', fontWeight: 600, margin: '0 0 12px', color: 'var(--text-primary)' }}>Quick Actions</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
              <button type="button" onClick={() => { setEditingEvent(null); setShowModal(true); }} className="btn btn-secondary btn-sm" style={{ flexDirection: 'column', height: '62px', gap: '5px' }}>
                <FiCalendar size={15} style={{ color: '#2563eb' }} /> Create Event
              </button>
              <button type="button" onClick={() => navigate('/admin/enrollments')} className="btn btn-secondary btn-sm" style={{ flexDirection: 'column', height: '62px', gap: '5px' }}>
                <FiUsers size={15} style={{ color: '#059669' }} /> Registrations
              </button>
              <button type="button" onClick={() => navigate('/admin/winners')} className="btn btn-secondary btn-sm" style={{ flexDirection: 'column', height: '62px', gap: '5px' }}>
                <FiAward size={15} style={{ color: '#d97706' }} /> Winners
              </button>
              <button type="button" onClick={handleExportReports} className="btn btn-secondary btn-sm" style={{ flexDirection: 'column', height: '62px', gap: '5px' }} disabled={filteredEvents.length === 0}>
                <FiDownload size={15} style={{ color: '#7c3aed' }} /> Export CSV
              </button>
            </div>
          </div>
        </div>
      </div>

      {maintenanceOpen && userData?.role === 'superadmin' && <EventDataMaintenance />}

      {/* Event Details Drawer */}
      {detailsEvent && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9998, background: 'rgba(15,23,42,0.55)', backdropFilter: 'blur(4px)', display: 'flex', justifyContent: 'flex-end' }} onClick={() => setDetailsEvent(null)}>
          <div onClick={e => e.stopPropagation()} style={{ maxWidth: '460px', width: '100%', height: '100%', overflowY: 'auto', background: 'var(--bg-card)', padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', boxShadow: '-12px 0 32px rgba(15,23,42,0.18)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
              <div>
                <h2 style={{ fontSize: '19px', fontWeight: 600, margin: 0, color: 'var(--text-primary)' }}>{detailsEvent.title}</h2>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>ID: {detailsEvent.id}</div>
              </div>
              <button type="button" onClick={() => setDetailsEvent(null)} className="btn btn-secondary btn-sm" style={{ padding: '6px' }}>
                <FiX size={16} />
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '12.5px' }}>
              <div style={{ padding: '12px', background: 'var(--bg-glass)', borderRadius: '10px', border: '1px solid var(--bg-glass-border)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>Status</div>
                <div style={{ fontWeight: 600, marginTop: '2px' }}>{getStatusMeta(detailsEvent.status).label}</div>
              </div>
              <div style={{ padding: '12px', background: 'var(--bg-glass)', borderRadius: '10px', border: '1px solid var(--bg-glass-border)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>Registrations</div>
                <div style={{ fontWeight: 600, marginTop: '2px' }}>{enrollmentStats.countByEvent[detailsEvent.id] ?? 0} / {detailsEvent.maxParticipants || '—'}</div>
              </div>
              <div style={{ padding: '12px', background: 'var(--bg-glass)', borderRadius: '10px', border: '1px solid var(--bg-glass-border)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>Schedule</div>
                <div style={{ fontWeight: 600, marginTop: '2px' }}>{detailsEvent.eventDate || '—'} {detailsEvent.eventTime || ''}</div>
              </div>
              <div style={{ padding: '12px', background: 'var(--bg-glass)', borderRadius: '10px', border: '1px solid var(--bg-glass-border)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>Duration</div>
                <div style={{ fontWeight: 600, marginTop: '2px' }}>{detailsEvent.duration ? `${Math.round(detailsEvent.duration / 60)} min` : '—'}</div>
              </div>
              <div style={{ padding: '12px', background: 'var(--bg-glass)', borderRadius: '10px', border: '1px solid var(--bg-glass-border)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>Language / Level</div>
                <div style={{ fontWeight: 600, marginTop: '2px' }}>{detailsEvent.language || 'English'} · {detailsEvent.difficulty || 'Medium'}</div>
              </div>
              <div style={{ padding: '12px', background: 'var(--bg-glass)', borderRadius: '10px', border: '1px solid var(--bg-glass-border)' }}>
                <div style={{ color: 'var(--text-muted)', fontSize: '11px' }}>Prize / Fee</div>
                <div style={{ fontWeight: 600, marginTop: '2px' }}>₹{detailsEvent.prize || 0} / ₹{detailsEvent.entryFee || 0}</div>
              </div>
            </div>
            {detailsEvent.description && (
              <div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>Description</div>
                <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.55 }}>{detailsEvent.description}</p>
              </div>
            )}
            {detailsEvent.rules && (
              <div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>Rules</div>
                <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.55 }}>{detailsEvent.rules}</p>
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: 'auto' }}>
              <button type="button" className="btn btn-primary" style={{ justifyContent: 'center' }} onClick={() => navigate(`/admin/event-analytics/${detailsEvent.id}`)}>
                <FiBarChart2 size={14} /> Open Analytics & Participants
              </button>
              <button type="button" className="btn btn-secondary" style={{ justifyContent: 'center' }} onClick={() => { setEditingEvent(detailsEvent); setDetailsEvent(null); setShowModal(true); }}>
                <FiEdit2 size={14} /> Edit Event
              </button>
              {detailsEvent.competitionId && (
                <button type="button" className="btn btn-secondary" style={{ justifyContent: 'center' }} onClick={() => navigate(`/leaderboard/${detailsEvent.competitionId}`)}>
                  <FiAward size={14} /> View Leaderboard
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showModal && (
        <EventModal
          event={editingEvent}
          onSave={handleSave}
          onClose={() => { setShowModal(false); setEditingEvent(null); }}
          saving={saving}
        />
      )}
    </div>
  );
}
