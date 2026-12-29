import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { collection, query, where, onSnapshot, addDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../lib/firebase';
import { Link, useSearchParams } from 'react-router-dom';
import { useStudentAuth } from '../context/StudentAuthContext';
import usePayment from '../hooks/usePayment';
import { usePWA } from '../hooks/usePWA';
import { EVENT_STATES, validateEnrollmentEligibility } from '../lib/eventLifecycle';
import {
    normalizePhoneDigits,
    isValidMobileNumber,
    normalizeTargetWpm,
    isValidTargetWpm,
    sanitizeStudentId,
} from '../lib/studentId';
import Seo from '../components/Seo';
import {
    FiCalendar, FiClock, FiUsers, FiAward, FiCheckCircle,
    FiSearch, FiCreditCard, FiDownload, FiPlay, FiX,
    FiCopy, FiCheck, FiSmartphone, FiImage, FiUserPlus, FiShield,
    FiInfo, FiShare2, FiGlobe, FiTarget, FiRotateCcw, FiAlertCircle,
    FiMapPin, FiKey, FiLogIn
} from 'react-icons/fi';
import './UpcomingEvents.css';

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

const downloadReceipt = ({
    eventTitle, amount, paymentId, orderId, name, email, phone,
    address, village, district, targetWpm, studentId, isNewStudent, method,
}) => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
        alert('Please allow popups to download the receipt');
        return;
    }
    const date = new Date().toLocaleString('en-IN');
    const isPaid = Number(amount) > 0;
    const safeTitle = escapeHtml(eventTitle);
    const safeName = escapeHtml(name);
    const safePhone = escapeHtml(phone);
    const safeEmail = escapeHtml(email);
    const safeAddress = escapeHtml(address);
    const safeVillage = escapeHtml(village);
    const safeDistrict = escapeHtml(district);
    const safeTargetWpm = escapeHtml(targetWpm);
    const safeStudentId = escapeHtml(studentId);
    const safePaymentId = escapeHtml(paymentId);
    const safeOrderId = escapeHtml(orderId);
    const receiptHtml = `
        <html>
        <head>
            <title>Receipt - ${safeTitle} | Z Typers</title>
            <style>
                body { font-family: Inter, -apple-system, sans-serif; padding: 40px 20px; color: #111827; background: #f9fafb; }
                .box { max-width: 560px; margin: 0 auto; background: #fff; border: 1px solid #e5e7eb; padding: 32px; border-radius: 12px; }
                .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 1px solid #e5e7eb; padding-bottom: 18px; margin-bottom: 22px; }
                .brand { font-size: 20px; font-weight: 800; letter-spacing: -0.02em; }
                .tag { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #059669; background: #ecfdf5; border: 1px solid #a7f3d0; padding: 4px 10px; border-radius: 999px; }
                .row { display: flex; justify-content: space-between; padding: 9px 0; font-size: 14px; border-bottom: 1px solid #f3f4f6; gap: 12px; }
                .label { color: #6b7280; }
                .val { font-weight: 600; color: #111827; text-align: right; word-break: break-word; }
                .mono { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12.5px; }
                .creds { margin: 18px 0 6px; padding: 14px 16px; border-radius: 10px; background: #eff6ff; border: 1px solid #bfdbfe; }
                .creds-title { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #1d4ed8; margin-bottom: 8px; }
                .total { display: flex; justify-content: space-between; padding-top: 16px; margin-top: 12px; font-size: 16px; font-weight: 800; }
                .foot { text-align: center; margin-top: 28px; font-size: 12px; color: #9ca3af; }
            </style>
        </head>
        <body>
            <div class="box">
                <div class="head">
                    <div>
                        <div class="brand">Z Typers</div>
                        <div style="font-size:12px;color:#6b7280;margin-top:3px;">Official Tournament Enrollment Receipt</div>
                    </div>
                    <span class="tag">${isPaid ? (method === 'razorpay' ? 'PAID' : 'SUBMITTED') : 'CONFIRMED'}</span>
                </div>
                <div class="row"><span class="label">Event</span><span class="val">${safeTitle}</span></div>
                <div class="row"><span class="label">Participant</span><span class="val">${safeName}</span></div>
                ${phone ? `<div class="row"><span class="label">Phone</span><span class="val">${safePhone}</span></div>` : ''}
                ${email ? `<div class="row"><span class="label">Email</span><span class="val">${safeEmail}</span></div>` : ''}
                ${address ? `<div class="row"><span class="label">Address</span><span class="val">${safeAddress}</span></div>` : ''}
                ${village ? `<div class="row"><span class="label">Village / Town</span><span class="val">${safeVillage}</span></div>` : ''}
                ${district ? `<div class="row"><span class="label">District</span><span class="val">${safeDistrict}</span></div>` : ''}
                ${targetWpm ? `<div class="row"><span class="label">Target WPM</span><span class="val">${safeTargetWpm} WPM</span></div>` : ''}
                <div class="row"><span class="label">Date</span><span class="val">${escapeHtml(date)}</span></div>
                ${paymentId ? `<div class="row"><span class="label">Payment ID</span><span class="val mono">${safePaymentId}</span></div>` : ''}
                ${orderId ? `<div class="row"><span class="label">Order ID</span><span class="val mono">${safeOrderId}</span></div>` : ''}
                <div class="row"><span class="label">Method</span><span class="val">${method === 'razorpay' ? 'Razorpay Online' : method === 'manual_upi' ? 'Manual UPI' : 'Free Entry'}</span></div>
                ${safeStudentId ? `
                <div class="creds">
                    <div class="creds-title">Z Typers App Login Details</div>
                    <div class="row" style="border-color:#dbeafe;padding:6px 0;"><span class="label">Student ID</span><span class="val mono">${safeStudentId}</span></div>
                    <div class="row" style="border-bottom:none;padding:6px 0;"><span class="label">Password</span><span class="val mono">${isNewStudent && safePhone ? safePhone : 'Your existing password'}</span></div>
                </div>` : ''}
                <div class="total"><span>Total Amount</span><span>${isPaid ? `₹${escapeHtml(amount)}` : 'FREE'}</span></div>
                <div class="foot">Computer-generated receipt • © ${new Date().getFullYear()} Z Typers</div>
            </div>
            <script>window.onload = function() { window.print(); };</script>
        </body>
        </html>
    `;
    printWindow.document.write(receiptHtml);
    printWindow.document.close();
};

function parseEventDateTime(dateStr, timeStr) {
    if (!dateStr) return null;
    const dateMatch = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!dateMatch) {
        const fallback = new Date(`${dateStr} ${timeStr || ''}`.trim());
        return Number.isNaN(fallback.getTime()) ? null : fallback;
    }
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]) - 1;
    const day = Number(dateMatch[3]);
    let hours = 0;
    let minutes = 0;
    if (timeStr) {
        const timeMatch = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
        if (!timeMatch) return null;
        hours = Number(timeMatch[1]);
        minutes = Number(timeMatch[2]);
        if (minutes > 59 || hours > 23) return null;
        if (timeMatch[3]) {
            if (hours < 1 || hours > 12) return null;
            hours = (hours % 12) + (timeMatch[3].toUpperCase() === 'PM' ? 12 : 0);
        }
    }
    const d = new Date(year, month, day, hours, minutes, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
}

function getCountdown(dateStr, timeStr, nowMs = Date.now()) {
    const target = parseEventDateTime(dateStr, timeStr);
    if (!target) return null;
    const diff = target.getTime() - nowMs;
    if (diff <= 0) return { expired: true, days: 0, hours: 0, mins: 0, secs: 0 };
    return {
        expired: false,
        days: Math.floor(diff / 86400000),
        hours: Math.floor((diff % 86400000) / 3600000),
        mins: Math.floor((diff % 3600000) / 60000),
        secs: Math.floor((diff % 60000) / 1000),
    };
}

function formatEventDate(dateStr) {
    if (!dateStr) return 'TBA';
    const d = parseEventDateTime(dateStr);
    if (!d) return dateStr;
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDateTime(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function getRankingLabel(method) {
    if (method === 'wpm_first') return 'Speed First (WPM)';
    if (method === 'accuracy_first') return 'Accuracy First';
    return 'Score (WPM × Accuracy)';
}

function getRegistrationState(ev, nowMs) {
    const status = ev.status || (ev.published ? EVENT_STATES.PUBLISHED : EVENT_STATES.DRAFT);
    if (status === EVENT_STATES.LIVE) return 'live';
    if (status === EVENT_STATES.COMPLETED) return 'completed';
    if (status === EVENT_STATES.REGISTRATION_CLOSED) return 'closed';
    if (status === EVENT_STATES.SCHEDULED) return 'scheduled';

    if (ev.registrationOpenAt) {
        const opensAt = new Date(ev.registrationOpenAt).getTime();
        if (Number.isFinite(opensAt) && nowMs < opensAt) return 'opens_soon';
    }
    if (ev.registrationDeadline) {
        const deadline = new Date(ev.registrationDeadline).getTime();
        if (Number.isFinite(deadline) && nowMs > deadline) return 'deadline_passed';
    }

    const maxP = Number(ev.maxParticipants) || 0;
    const currentP = Number(ev.currentParticipants) || 0;
    if (maxP > 0 && currentP >= maxP) return 'full';
    return 'open';
}

function statusMeta(ev) {
    const status = ev.status || EVENT_STATES.PUBLISHED;
    if (status === EVENT_STATES.LIVE) {
        return { label: 'Live Now', accent: 'is-live', color: '#dc2626', bg: 'rgba(220,38,38,0.1)', border: 'rgba(220,38,38,0.28)' };
    }
    if (status === EVENT_STATES.COMPLETED) {
        return { label: 'Completed', accent: 'is-completed', color: 'var(--text-muted)', bg: 'var(--bg-input)', border: 'var(--bg-glass-border)' };
    }
    if (status === EVENT_STATES.REGISTRATION_CLOSED) {
        return { label: 'Registration Closed', accent: 'is-closed', color: '#b45309', bg: 'rgba(217,119,6,0.1)', border: 'rgba(217,119,6,0.28)' };
    }
    if (status === EVENT_STATES.SCHEDULED) {
        return { label: 'Scheduled', accent: 'is-scheduled', color: '#4f46e5', bg: 'rgba(79,70,229,0.1)', border: 'rgba(79,70,229,0.28)' };
    }
    return { label: 'Open', accent: 'is-open', color: 'var(--accent-success)', bg: 'rgba(5,150,105,0.1)', border: 'rgba(5,150,105,0.28)' };
}

export default function UpcomingEvents() {
    const { student } = useStudentAuth();
    const { canInstallNatively, isInstalled, promptInstall } = usePWA();
    const [searchParams] = useSearchParams();
    const registerParam = searchParams.get('register');
    const eventFilterParam = searchParams.get('event');

    const [events, setEvents] = useState([]);
    const [existingEnrollments, setExistingEnrollments] = useState([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [enrolling, setEnrolling] = useState(false);
    const [enrolledIds, setEnrolledIds] = useState(new Set());

    // Modals
    const [enrollTarget, setEnrollTarget] = useState(null);
    const [detailTarget, setDetailTarget] = useState(null);
    const [enrollForm, setEnrollForm] = useState({
        name: '',
        phone: '',
        email: '',
        address: '',
        village: '',
        district: '',
        targetWpm: '',
        studentId: '',
        utrNumber: '',
        screenshotUrl: '',
    });

    const [copiedUpi, setCopiedUpi] = useState(false);
    const [copiedCred, setCopiedCred] = useState('');
    const [copiedEventId, setCopiedEventId] = useState('');
    const [brokenBanners, setBrokenBanners] = useState({});
    const [enrollError, setEnrollError] = useState('');
    const [unavailableEventMsg, setUnavailableEventMsg] = useState('');
    const [filterDifficulty, setFilterDifficulty] = useState('All');
    const [filterStatus, setFilterStatus] = useState('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [nowMs, setNowMs] = useState(() => Date.now());
    const [registrationDone, setRegistrationDone] = useState(null);

    const { isPaymentConfigured, activeGateway, paymentConfig, startRazorpayPayment, processing } = usePayment(
        enrollTarget?.instituteId || null
    );
    const useRazorpay = Boolean(
        enrollTarget && Number(enrollTarget.entryFee) > 0 && isPaymentConfigured && activeGateway === 'razorpay' && paymentConfig?.keyId
    );

    // 1. Subscribe to published public events
    useEffect(() => {
        const q = query(collection(db, 'events'), where('published', '==', true), where('visibility', '==', 'public'));
        const unsub = onSnapshot(q, (snap) => {
            const evts = snap.docs
                .map(d => ({ id: d.id, ...d.data() }))
                .filter(event => event.visibility !== 'private' && !['draft', 'archived', 'cancelled'].includes(event.status));

            const statusRank = {
                [EVENT_STATES.LIVE]: 0,
                [EVENT_STATES.REGISTRATION_OPEN]: 1,
                [EVENT_STATES.PUBLISHED]: 1,
                [EVENT_STATES.SCHEDULED]: 2,
                [EVENT_STATES.REGISTRATION_CLOSED]: 3,
                [EVENT_STATES.COMPLETED]: 4,
            };
            evts.sort((a, b) => {
                const ra = statusRank[a.status] ?? 2;
                const rb = statusRank[b.status] ?? 2;
                if (ra !== rb) return ra - rb;
                return (a.eventDate || '').localeCompare(b.eventDate || '');
            });
            setEvents(evts);
            setLoadError('');
            setLoading(false);
        }, (err) => {
            console.error('Events load error:', err);
            setLoadError('Unable to load events right now. Please refresh in a moment.');
            setLoading(false);
        });
        return () => unsub();
    }, []);

    const openEnrollModal = useCallback((event) => {
        setDetailTarget(null);
        setEnrollTarget(event);
        setEnrollForm({
            name: student?.name || '',
            phone: student?.phone || '',
            email: student?.email || '',
            address: student?.address || '',
            village: student?.village || '',
            district: student?.district || '',
            targetWpm: student?.targetWpm ? String(student.targetWpm) : '',
            studentId: student?.studentId || student?.id || '',
            utrNumber: '',
            screenshotUrl: '',
        });
        setEnrollError('');
    }, [student]);

    const opened = useRef(null);
    useEffect(() => {
        if (!registerParam) { opened.current = null; return; }
        if (loading || enrollTarget || opened.current === registerParam) return;
        let target = events.find(e => e.id === registerParam);
        if (!target && (registerParam === 'true' || registerParam === 'open')) {
            target = events.find(e => e.status !== EVENT_STATES.COMPLETED && e.status !== EVENT_STATES.CANCELLED) || events[0];
        }
        if (target) {
            opened.current = registerParam;
            const timer = setTimeout(() => {
                setUnavailableEventMsg('');
                openEnrollModal(target);
            }, 0);
            return () => clearTimeout(timer);
        } else if (registerParam !== 'true' && registerParam !== 'open') {
            const timer = setTimeout(() => {
                setUnavailableEventMsg('The event link you opened is no longer available (it may have been deleted, cancelled, or unpublished).');
            }, 0);
            return () => clearTimeout(timer);
        }
        return undefined;
    }, [registerParam, events, loading, enrollTarget, openEnrollModal]);

    // 2. Subscribe to student enrollments
    useEffect(() => {
        const studentId = student?.id || student?.studentId;
        let unsubscribe = null;
        let cancelled = false;
        const resetTimer = setTimeout(() => setExistingEnrollments([]), 0);
        if (!studentId || !auth.currentUser) {
            return () => clearTimeout(resetTimer);
        }
        auth.currentUser.getIdTokenResult().then(token => {
            if (cancelled || token.claims.role !== 'student' || token.claims.studentId !== studentId) return;
            const q = query(collection(db, 'event_enrollments'), where('studentId', '==', studentId));
            unsubscribe = onSnapshot(q, snap => {
                const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                setExistingEnrollments(list);
                setEnrolledIds(new Set(list.map(enrollment => enrollment.eventId)));
            }, () => {});
        }).catch(() => {});
        return () => {
            cancelled = true;
            clearTimeout(resetTimer);
            unsubscribe?.();
        };
    }, [student?.id, student?.studentId]);

    // 3. Live clock ticker for countdowns & registration windows
    useEffect(() => {
        const id = setInterval(() => setNowMs(Date.now()), 1000);
        return () => clearInterval(id);
    }, []);

    // 4. Close modals on Escape key
    useEffect(() => {
        const onKey = (e) => {
            if (e.key !== 'Escape') return;
            if (registrationDone) setRegistrationDone(null);
            else if (detailTarget) setDetailTarget(null);
            else if (enrollTarget && !enrolling && !processing) setEnrollTarget(null);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [detailTarget, enrollTarget, registrationDone, enrolling, processing]);

    const handleScreenshotUpload = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > 400 * 1024) {
            setEnrollError('Payment screenshot must be 400 KB or smaller. You can enter the UTR instead.');
            e.target.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = (evt) => {
            setEnrollForm(prev => ({ ...prev, screenshotUrl: evt.target.result }));
        };
        reader.readAsDataURL(file);
    };

    const handleCopyUpi = (upiId) => {
        if (!upiId) return;
        navigator.clipboard?.writeText(upiId).catch(() => {});
        setCopiedUpi(true);
        setTimeout(() => setCopiedUpi(false), 2000);
    };

    const handleShareEvent = async (ev) => {
        const shareUrl = `${window.location.origin}/events?register=${encodeURIComponent(ev.id)}`;
        try {
            await navigator.clipboard.writeText(shareUrl);
            setCopiedEventId(ev.id);
            setTimeout(() => setCopiedEventId(prev => (prev === ev.id ? '' : prev)), 2200);
        } catch {
            // Fallback silently if clipboard unavailable
        }
    };

    const handleCopyCredential = (label, value) => {
        if (!value) return;
        navigator.clipboard?.writeText(value).catch(() => {});
        setCopiedCred(label);
        setTimeout(() => setCopiedCred(prev => (prev === label ? '' : prev)), 2000);
    };

    const handleSubmitRegistration = async (e) => {
        e.preventDefault();
        if (!enrollTarget) return;

        const name = enrollForm.name.trim();
        const phone = normalizePhoneDigits(enrollForm.phone);
        const email = enrollForm.email.trim();
        const address = enrollForm.address.trim();
        const village = enrollForm.village.trim();
        const district = enrollForm.district.trim();
        const requestedStudentId = sanitizeStudentId(enrollForm.studentId);
        const targetWpm = normalizeTargetWpm(enrollForm.targetWpm);

        if (name.length < 2) {
            setEnrollError('Please enter your full name.');
            return;
        }
        if (!isValidMobileNumber(phone)) {
            setEnrollError('Please enter a valid 10-digit mobile number (this will be your login password).');
            return;
        }
        if (address.length < 3) {
            setEnrollError('Please enter your complete address.');
            return;
        }
        if (village.length < 2) {
            setEnrollError('Please enter your village / town name.');
            return;
        }
        if (district.length < 2) {
            setEnrollError('Please enter your district name.');
            return;
        }
        if (!isValidTargetWpm(enrollForm.targetWpm)) {
            setEnrollError('Target WPM must be between 10 and 250 (or leave blank).');
            return;
        }

        const fee = Number(enrollTarget.entryFee) || 0;
        const isPaid = fee > 0;

        const studentProfile = student || {
            id: requestedStudentId || phone || `GUEST_${Date.now()}`,
            name,
        };

        const eligibility = validateEnrollmentEligibility({
            event: enrollTarget,
            student: studentProfile,
            existingEnrollments,
        });
        if (!eligibility.eligible) {
            setEnrollError(eligibility.reason);
            return;
        }

        if (isPaid && !useRazorpay && !enrollForm.screenshotUrl && !enrollForm.utrNumber.trim()) {
            setEnrollError('Please upload your UPI payment screenshot or enter the UTR number to continue.');
            return;
        }

        setEnrolling(true);
        setEnrollError('');

        let completedPaymentId = null;
        try {
            let paymentId = null;
            let orderId = null;
            let paymentMethod = 'free';
            let paymentStatus = 'paid';
            let status = 'confirmed';

            if (isPaid && useRazorpay) {
                const payRes = await startRazorpayPayment({
                    amount: fee,
                    description: `Entry Fee — ${enrollTarget.title}`,
                    prefillName: name,
                    prefillEmail: email,
                    prefillPhone: phone,
                    metadata: {
                        eventId: enrollTarget.id,
                        eventTitle: enrollTarget.title,
                        studentId: requestedStudentId || phone,
                    },
                    instituteId: enrollTarget.instituteId || null,
                });
                paymentId = payRes.paymentId;
                completedPaymentId = paymentId;
                orderId = payRes.orderId;
                paymentMethod = 'razorpay';
                const useCloudFunctions = import.meta.env.VITE_ENABLE_CLOUD_FUNCTIONS === 'true';
                paymentStatus = useCloudFunctions && orderId ? 'paid' : 'pending_verification';
                status = useCloudFunctions && orderId ? 'confirmed' : 'pending_verification';

                const payRecord = {
                    eventId: enrollTarget.id,
                    eventTitle: enrollTarget.title,
                    studentId: requestedStudentId || null,
                    name,
                    email,
                    phone,
                    address,
                    village,
                    district,
                    targetWpm,
                    amount: fee,
                    currency: 'INR',
                    gateway: 'razorpay',
                    paymentId,
                    orderId,
                    status: useCloudFunctions ? 'paid' : 'pending',
                    createdAt: new Date().toISOString(),
                };
                if (enrollTarget.instituteId) {
                    await addDoc(collection(db, 'institutes', enrollTarget.instituteId, 'payments'), payRecord).catch(() => {});
                } else {
                    await addDoc(collection(db, 'payments'), payRecord).catch(() => {});
                }
            } else if (isPaid) {
                paymentMethod = 'manual_upi';
                paymentStatus = 'pending_verification';
                status = 'pending_verification';
            }

            const requestPayload = {
                eventId: enrollTarget.id,
                studentId: requestedStudentId,
                name,
                phone,
                email,
                address,
                village,
                district,
                targetWpm,
                paymentMethod,
                paymentId,
                orderId,
                utrNumber: enrollForm.utrNumber.trim(),
                screenshotUrl: useRazorpay ? '' : (enrollForm.screenshotUrl || ''),
            };

            let resultData = null;
            if (import.meta.env.VITE_ENABLE_CLOUD_FUNCTIONS === 'true') {
                const registerForEvent = httpsCallable(functions, 'registerForEvent');
                const registration = await registerForEvent(requestPayload);
                resultData = registration.data;
            } else {
                const response = await fetch('/api/event-register', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(requestPayload),
                });
                const json = await response.json().catch(() => null);
                if (!response.ok) {
                    if (response.status === 404) {
                        throw new Error(
                            `Registration API (/api/event-register) is not deployed on Vercel yet. Please deploy the latest code + firestore.spark.rules.${paymentId ? ` Save your Payment ID: ${paymentId}` : ''}`
                        );
                    }
                    throw new Error(json?.error || `Registration failed (HTTP ${response.status}). Please try again.`);
                }
                resultData = json || {};
            }

            const enrollmentData = {
                ...requestPayload,
                id: resultData.registrationId,
                studentId: resultData.studentId || requestedStudentId,
                isNewStudent: resultData.isNewStudent !== false,
                amount: fee,
                entryFee: fee,
                paymentStatus: resultData.paymentStatus || paymentStatus,
                status: resultData.status || status,
                createdAt: new Date().toISOString(),
                enrolledAt: new Date().toISOString(),
            };

            setEnrolledIds(prev => new Set([...prev, enrollTarget.id]));
            setRegistrationDone({ event: enrollTarget, data: enrollmentData });
            setEnrollTarget(null);
        } catch (err) {
            const msg = err.message || 'Could not complete registration. Please try again.';
            setEnrollError(completedPaymentId && !msg.includes(completedPaymentId)
                ? `${msg} (Payment ID: ${completedPaymentId})`
                : msg);
        } finally {
            setEnrolling(false);
        }
    };

    const filteredEvents = useMemo(() => {
        const needle = searchQuery.trim().toLowerCase();
        return events.filter(ev => {
            const evStatus = ev.status || EVENT_STATES.PUBLISHED;
            if (filterDifficulty !== 'All' && (ev.difficulty || 'Medium') !== filterDifficulty) return false;
            if (filterStatus === 'open') {
                if (evStatus !== EVENT_STATES.REGISTRATION_OPEN && evStatus !== EVENT_STATES.PUBLISHED) return false;
            } else if (filterStatus !== 'all' && evStatus !== filterStatus) {
                return false;
            }
            if (eventFilterParam && ev.id !== eventFilterParam) return false;
            if (needle) {
                const haystack = `${ev.title || ''} ${ev.description || ''} ${ev.language || ''} ${ev.difficulty || ''} ${ev.eligibility || ''}`.toLowerCase();
                if (!haystack.includes(needle)) return false;
            }
            return true;
        });
    }, [events, filterDifficulty, filterStatus, searchQuery, eventFilterParam]);

    const liveCount = events.filter(e => e.status === EVENT_STATES.LIVE).length;
    const openCount = events.filter(e => {
        const s = e.status || EVENT_STATES.PUBLISHED;
        return s === EVENT_STATES.REGISTRATION_OPEN || s === EVENT_STATES.PUBLISHED;
    }).length;
    const hasActiveFilters = filterDifficulty !== 'All' || filterStatus !== 'all' || searchQuery.trim() !== '';
    const isFeaturedSingle = filteredEvents.length === 1;

    const resetFilters = () => {
        setFilterDifficulty('All');
        setFilterStatus('all');
        setSearchQuery('');
    };

    const labelStyle = {
        display: 'block',
        fontSize: '12.5px',
        fontWeight: 600,
        color: 'var(--text-secondary)',
        marginBottom: '6px',
    };

    return (
        <div className="page-container fade-in ue-page">
            <Seo
                title="Events & Tournaments | Z Typers"
                description="Register for live typing championships and official academy events."
            />

            {/* Header */}
            <header className="ue-header">
                <div>
                    <div className="ue-eyebrow">
                        <FiAward size={13} /> Competitions & Schedule
                    </div>
                    <h1 className="ue-title">Upcoming Events</h1>
                    <p className="ue-subtitle">
                        Browse active typing contests, register directly, and track standings in real time.
                    </p>
                </div>

                <div className="ue-stats" aria-label="Event summary counts">
                    <div className="ue-stat">
                        <span className={`ue-stat-val ${liveCount > 0 ? 'is-live' : ''}`}>{liveCount}</span>
                        <span className="ue-stat-label">Live</span>
                    </div>
                    <div className="ue-stat">
                        <span className={`ue-stat-val ${openCount > 0 ? 'is-open' : ''}`}>{openCount}</span>
                        <span className="ue-stat-label">Open</span>
                    </div>
                    <div className="ue-stat">
                        <span className="ue-stat-val">{events.length}</span>
                        <span className="ue-stat-label">Total</span>
                    </div>
                </div>
            </header>

            {loadError && (
                <div role="alert" className="ue-notice ue-notice-error">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                        <FiAlertCircle size={16} /> {loadError}
                    </span>
                </div>
            )}

            {unavailableEventMsg && (
                <div role="alert" className="ue-notice ue-notice-error">
                    <span>{unavailableEventMsg}</span>
                    <button type="button" onClick={() => setUnavailableEventMsg('')} className="btn btn-secondary btn-sm">Dismiss</button>
                </div>
            )}

            {eventFilterParam && (
                <div className="ue-notice ue-notice-info">
                    <span>Showing a specific event link.</span>
                    <Link to="/events" className="btn btn-secondary btn-sm">See all events</Link>
                </div>
            )}

            {/* Filter Toolbar */}
            <section className="ue-toolbar" aria-label="Filter events">
                <div className="ue-toolbar-left">
                    <div className="ue-search-wrap">
                        <FiSearch size={15} className="ue-search-icon" />
                        <input
                            type="text"
                            placeholder="Search by title, language, or level..."
                            value={searchQuery}
                            onChange={e => setSearchQuery(e.target.value)}
                            className="ue-input ue-search-input"
                            aria-label="Search events"
                        />
                    </div>
                </div>

                <div className="ue-toolbar-right">
                    <div className="ue-pills" role="tablist" aria-label="Filter by status">
                        {[
                            { key: 'all', label: 'All' },
                            { key: 'open', label: 'Open' },
                            { key: EVENT_STATES.LIVE, label: 'Live' },
                            { key: EVENT_STATES.SCHEDULED, label: 'Scheduled' },
                            { key: EVENT_STATES.COMPLETED, label: 'Completed' },
                        ].map(item => (
                            <button
                                key={item.key}
                                type="button"
                                role="tab"
                                aria-selected={filterStatus === item.key}
                                className={`ue-pill ${filterStatus === item.key ? 'is-active' : ''}`}
                                onClick={() => setFilterStatus(item.key)}
                            >
                                {item.label}
                            </button>
                        ))}
                    </div>

                    <select
                        value={filterDifficulty}
                        onChange={e => setFilterDifficulty(e.target.value)}
                        className="ue-input ue-select"
                        aria-label="Filter by difficulty"
                    >
                        <option value="All">All Levels</option>
                        <option value="Easy">Easy</option>
                        <option value="Medium">Medium</option>
                        <option value="Hard">Hard</option>
                    </select>

                    {hasActiveFilters && (
                        <button type="button" onClick={resetFilters} className="ue-link-btn" title="Reset filters">
                            <FiRotateCcw size={13} /> Reset
                        </button>
                    )}
                </div>
            </section>

            {/* Content */}
            {loading ? (
                <div className="ue-grid" aria-busy="true" aria-label="Loading events">
                    {[0, 1, 2].map(idx => (
                        <div key={idx} className="ue-card" style={{ padding: '22px', gap: '14px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <div className="ue-skeleton" style={{ width: '76px', height: '24px', borderRadius: '999px' }} />
                                <div className="ue-skeleton" style={{ width: '96px', height: '20px' }} />
                            </div>
                            <div className="ue-skeleton" style={{ width: '72%', height: '24px' }} />
                            <div className="ue-skeleton" style={{ width: '100%', height: '16px' }} />
                            <div className="ue-skeleton" style={{ width: '100%', height: '64px', borderRadius: '12px' }} />
                            <div className="ue-skeleton" style={{ width: '100%', height: '42px', borderRadius: '10px' }} />
                        </div>
                    ))}
                </div>
            ) : filteredEvents.length === 0 ? (
                <div className="ue-empty">
                    <div className="ue-empty-icon">
                        <FiCalendar size={24} />
                    </div>
                    <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '21px', color: 'var(--text-primary)', marginBottom: '8px' }}>
                        {hasActiveFilters ? 'No matching events' : 'No upcoming events yet'}
                    </h2>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '14px', maxWidth: '420px', margin: '0 auto 22px', lineHeight: 1.55 }}>
                        {hasActiveFilters
                            ? 'Try clearing your search or switching status filters to view all published contests.'
                            : 'Check back soon for new competitions. Meanwhile, sharpen your speed in Practice or watch the Live Arena.'}
                    </p>
                    <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
                        {hasActiveFilters && (
                            <button type="button" onClick={resetFilters} className="btn btn-secondary">
                                <FiRotateCcw size={14} /> Clear Filters
                            </button>
                        )}
                        <Link to="/practice" className="btn btn-primary"><FiPlay size={14} /> Practice</Link>
                        <Link to="/live" className="btn btn-secondary">Live Arena</Link>
                    </div>
                </div>
            ) : (
                <div className={isFeaturedSingle ? 'ue-featured-wrap' : 'ue-grid'}>
                    {filteredEvents.map(ev => {
                        const isEnrolled = enrolledIds.has(ev.id);
                        const regState = getRegistrationState(ev, nowMs);
                        const isLive = ev.status === EVENT_STATES.LIVE;
                        const isCompleted = ev.status === EVENT_STATES.COMPLETED;
                        const cd = getCountdown(ev.eventDate, ev.eventTime, nowMs);
                        const fee = Number(ev.entryFee) || 0;
                        const meta = statusMeta(ev);
                        const participants = Number(ev.currentParticipants) || 0;
                        const maxP = Number(ev.maxParticipants) || 0;
                        const seatsLeft = maxP > 0 ? Math.max(0, maxP - participants) : null;
                        const fillPct = maxP > 0 ? Math.min(100, Math.round((participants / maxP) * 100)) : 0;
                        const showBanner = Boolean(ev.bannerUrl && !brokenBanners[ev.id]);
                        const durationMins = Math.round((Number(ev.duration) || 600) / 60);

                        const timingBanner = (() => {
                            if (isCompleted) return null;
                            if (isLive) {
                                return { tone: 'is-amber', label: 'Status', value: 'Live competition in progress' };
                            }
                            if (regState === 'opens_soon' && ev.registrationOpenAt) {
                                return { tone: '', label: 'Registration opens', value: formatDateTime(ev.registrationOpenAt) };
                            }
                            if (regState === 'deadline_passed' && ev.registrationDeadline) {
                                return { tone: 'is-amber', label: 'Registration', value: `Closed ${formatDateTime(ev.registrationDeadline)}` };
                            }
                            if (cd && !cd.expired) {
                                return {
                                    tone: '',
                                    label: 'Starts in',
                                    value: `${cd.days}d : ${String(cd.hours).padStart(2, '0')}h : ${String(cd.mins).padStart(2, '0')}m : ${String(cd.secs).padStart(2, '0')}s`,
                                };
                            }
                            if (cd?.expired) {
                                return { tone: 'is-amber', label: 'Schedule', value: 'Event date passed · awaiting start' };
                            }
                            return null;
                        })();

                        return (
                            <article
                                key={ev.id}
                                className={`ue-card ${isLive ? 'is-live' : ''} ${isFeaturedSingle ? 'is-featured' : ''}`}
                            >
                                {showBanner ? (
                                    <div className="ue-card-banner">
                                        <img
                                            src={ev.bannerUrl}
                                            alt={ev.title}
                                            onError={() => setBrokenBanners(prev => ({ ...prev, [ev.id]: true }))}
                                        />
                                    </div>
                                ) : (
                                    <div className={`ue-card-accent ${meta.accent}`} />
                                )}

                                <div className="ue-card-inner">
                                    {/* Left / Main Body */}
                                    <div className="ue-card-body">
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                            <div className="ue-card-top">
                                                <span
                                                    className="ue-status-badge"
                                                    style={{ color: meta.color, background: meta.bg, borderColor: meta.border }}
                                                >
                                                    {isLive && <span className="ue-live-dot" />}
                                                    {meta.label}
                                                </span>
                                                <div className="ue-meta-chips">
                                                    <span className="ue-chip">{ev.difficulty || 'Medium'}</span>
                                                    <span className="ue-chip">{durationMins} min</span>
                                                    {ev.language && (
                                                        <span className="ue-chip"><FiGlobe size={11} /> {ev.language}</span>
                                                    )}
                                                </div>
                                            </div>

                                            <h2 className="ue-card-title">{ev.title}</h2>

                                            {ev.description && (
                                                <p className="ue-card-desc">{ev.description}</p>
                                            )}
                                        </div>

                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                            <div className="ue-schedule-row">
                                                <span className="ue-schedule-item">
                                                    <FiCalendar size={14} /> {formatEventDate(ev.eventDate)}
                                                </span>
                                                {ev.eventTime && (
                                                    <span className="ue-schedule-item">
                                                        <FiClock size={14} /> {ev.eventTime}{ev.timezone === 'UTC' ? ' UTC' : ' IST'}
                                                    </span>
                                                )}
                                                {Number(ev.minAccuracy) > 0 && (
                                                    <span className="ue-schedule-item">
                                                        <FiTarget size={14} /> Min {ev.minAccuracy}% acc
                                                    </span>
                                                )}
                                            </div>

                                            {ev.eligibility && (
                                                <div className="ue-eligibility">
                                                    <FiShield size={13} style={{ flexShrink: 0 }} />
                                                    <span>{ev.eligibility}</span>
                                                </div>
                                            )}

                                            {ev.registrationDeadline && regState === 'open' && (
                                                <div className="ue-eligibility">
                                                    <FiClock size={13} style={{ flexShrink: 0, color: 'var(--accent-warning)' }} />
                                                    <span>Register before {formatDateTime(ev.registrationDeadline)}</span>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Right / Metrics & Actions */}
                                    <div className="ue-card-side">
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                            <div className="ue-finance-strip">
                                                <div className="ue-finance-box">
                                                    <span className="ue-finance-label"><FiAward size={12} /> Prize Pool</span>
                                                    <span className="ue-finance-value">
                                                        {Number(ev.prize) > 0 ? `₹${Number(ev.prize).toLocaleString('en-IN')}` : 'Certificate'}
                                                    </span>
                                                </div>
                                                <div className="ue-finance-box">
                                                    <span className="ue-finance-label"><FiCreditCard size={12} /> Entry Fee</span>
                                                    <span className={`ue-finance-value ${fee > 0 ? 'is-fee' : 'is-free'}`}>
                                                        {fee > 0 ? `₹${fee.toLocaleString('en-IN')}` : 'Free'}
                                                    </span>
                                                </div>
                                            </div>

                                            <div className="ue-capacity">
                                                <div className="ue-capacity-head">
                                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                                        <FiUsers size={13} style={{ color: 'var(--text-muted)' }} />
                                                        {participants}{maxP > 0 ? ` / ${maxP}` : ''} joined
                                                    </span>
                                                    {seatsLeft !== null && (
                                                        <span className={`ue-capacity-left ${seatsLeft === 0 ? 'is-full' : seatsLeft <= 5 || fillPct >= 80 ? 'is-warn' : ''}`}>
                                                            {seatsLeft === 0 ? 'Full' : `${seatsLeft} seat${seatsLeft === 1 ? '' : 's'} left`}
                                                        </span>
                                                    )}
                                                </div>
                                                {maxP > 0 && (
                                                    <div className="ue-progress-track">
                                                        <div
                                                            className={`ue-progress-fill ${seatsLeft === 0 ? 'is-full' : fillPct >= 80 ? 'is-warn' : ''}`}
                                                            style={{ width: `${Math.max(participants > 0 ? 4 : 0, fillPct)}%` }}
                                                        />
                                                    </div>
                                                )}
                                            </div>

                                            {timingBanner && (
                                                <div className={`ue-timing-bar ${timingBanner.tone}`}>
                                                    <span>{timingBanner.label}</span>
                                                    <strong>{timingBanner.value}</strong>
                                                </div>
                                            )}
                                        </div>

                                        <div className="ue-card-footer">
                                            <div className="ue-primary-row">
                                                {isEnrolled ? (
                                                    <>
                                                        <div className="ue-status-strip is-enrolled">
                                                            <FiCheckCircle size={15} /> Enrolled
                                                        </div>
                                                        {isLive && ev.competitionId && (
                                                            <Link to={`/compete/${ev.competitionId}`} className="btn btn-primary" style={{ height: '42px', padding: '0 18px', fontWeight: 700 }}>
                                                                <FiPlay size={14} /> Join
                                                            </Link>
                                                        )}
                                                    </>
                                                ) : isLive ? (
                                                    ev.competitionId ? (
                                                        <Link to={`/leaderboard/${ev.competitionId}`} className="btn btn-primary ue-primary-btn">
                                                            <FiAward size={15} /> View Live Standings
                                                        </Link>
                                                    ) : (
                                                        <div className="ue-status-strip is-live">
                                                            <span className="ue-live-dot" /> Competition in progress
                                                        </div>
                                                    )
                                                ) : isCompleted ? (
                                                    ev.competitionId ? (
                                                        <Link to={`/leaderboard/${ev.competitionId}`} className="btn btn-secondary ue-primary-btn">
                                                            <FiAward size={15} /> Final Standings
                                                        </Link>
                                                    ) : (
                                                        <div className="ue-status-strip">Event Completed</div>
                                                    )
                                                ) : regState === 'full' ? (
                                                    <button type="button" disabled className="btn btn-secondary ue-primary-btn" style={{ opacity: 0.65, cursor: 'not-allowed' }}>
                                                        Seats Full
                                                    </button>
                                                ) : regState === 'closed' || regState === 'deadline_passed' ? (
                                                    <button type="button" disabled className="btn btn-secondary ue-primary-btn" style={{ opacity: 0.65, cursor: 'not-allowed' }}>
                                                        Registration Closed
                                                    </button>
                                                ) : regState === 'scheduled' ? (
                                                    <button type="button" disabled className="btn btn-secondary ue-primary-btn" style={{ opacity: 0.72, cursor: 'not-allowed' }}>
                                                        Scheduled · Opening Soon
                                                    </button>
                                                ) : regState === 'opens_soon' ? (
                                                    <button type="button" disabled className="btn btn-secondary ue-primary-btn" style={{ opacity: 0.72, cursor: 'not-allowed' }}>
                                                        Registration Opens Soon
                                                    </button>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => openEnrollModal(ev)}
                                                        className="btn btn-primary ue-primary-btn"
                                                    >
                                                        <FiUserPlus size={15} /> Enroll Now{fee > 0 ? ` • ₹${fee.toLocaleString('en-IN')}` : ' • Free'}
                                                    </button>
                                                )}
                                            </div>

                                            <div className="ue-secondary-row">
                                                <button type="button" onClick={() => setDetailTarget(ev)} className="ue-link-btn">
                                                    <FiInfo size={13} /> Event Details
                                                </button>
                                                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                                                    {isEnrolled && (isLive || isCompleted) && ev.competitionId && (
                                                        <Link to={`/leaderboard/${ev.competitionId}`} className="ue-link-btn" style={{ textDecoration: 'none' }}>
                                                            <FiAward size={13} /> Standings
                                                        </Link>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => handleShareEvent(ev)}
                                                        className={`ue-link-btn ${copiedEventId === ev.id ? 'is-copied' : ''}`}
                                                        aria-label={`Copy share link for ${ev.title}`}
                                                    >
                                                        {copiedEventId === ev.id ? <><FiCheck size={13} /> Copied</> : <><FiShare2 size={13} /> Share</>}
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}

            {/* ════════════════════ EVENT DETAILS MODAL ════════════════════ */}
            {detailTarget && (() => {
                const ev = detailTarget;
                const meta = statusMeta(ev);
                const fee = Number(ev.entryFee) || 0;
                const regState = getRegistrationState(ev, nowMs);
                const canEnroll = !enrolledIds.has(ev.id) && regState === 'open';
                return (
                    <div className="ue-modal-backdrop" onClick={() => setDetailTarget(null)}>
                        <div className="ue-modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={ev.title}>
                            <div className="ue-modal-header">
                                <div>
                                    <span
                                        className="ue-status-badge"
                                        style={{ color: meta.color, background: meta.bg, borderColor: meta.border, marginBottom: '8px' }}
                                    >
                                        {meta.label}
                                    </span>
                                    <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '21px', color: 'var(--text-primary)', margin: 0 }}>
                                        {ev.title}
                                    </h2>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setDetailTarget(null)}
                                    aria-label="Close details"
                                    className="ue-link-btn"
                                    style={{ width: '32px', padding: 0, justifyContent: 'center' }}
                                >
                                    <FiX size={16} />
                                </button>
                            </div>

                            <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                                {ev.description && (
                                    <p style={{ fontSize: '14px', color: 'var(--text-secondary)', lineHeight: 1.6, margin: 0 }}>
                                        {ev.description}
                                    </p>
                                )}

                                <div className="ue-detail-grid">
                                    <div className="ue-detail-item">
                                        <div className="ue-detail-label">Date</div>
                                        <div className="ue-detail-value">{formatEventDate(ev.eventDate)}</div>
                                    </div>
                                    <div className="ue-detail-item">
                                        <div className="ue-detail-label">Start Time</div>
                                        <div className="ue-detail-value">{ev.eventTime || 'TBA'}{ev.timezone === 'UTC' ? ' UTC' : ' IST'}</div>
                                    </div>
                                    <div className="ue-detail-item">
                                        <div className="ue-detail-label">Duration</div>
                                        <div className="ue-detail-value">{Math.round((Number(ev.duration) || 600) / 60)} minutes</div>
                                    </div>
                                    <div className="ue-detail-item">
                                        <div className="ue-detail-label">Difficulty & Lang</div>
                                        <div className="ue-detail-value">{ev.difficulty || 'Medium'} • {ev.language || 'English'}</div>
                                    </div>
                                    <div className="ue-detail-item">
                                        <div className="ue-detail-label">Prize Pool</div>
                                        <div className="ue-detail-value">{Number(ev.prize) > 0 ? `₹${Number(ev.prize).toLocaleString('en-IN')}` : 'Certificate'}</div>
                                    </div>
                                    <div className="ue-detail-item">
                                        <div className="ue-detail-label">Entry Fee</div>
                                        <div className="ue-detail-value">{fee > 0 ? `₹${fee.toLocaleString('en-IN')}` : 'Free'}</div>
                                    </div>
                                    <div className="ue-detail-item">
                                        <div className="ue-detail-label">Ranking</div>
                                        <div className="ue-detail-value">{getRankingLabel(ev.rankingMethod)}</div>
                                    </div>
                                    <div className="ue-detail-item">
                                        <div className="ue-detail-label">Min Accuracy</div>
                                        <div className="ue-detail-value">{Number(ev.minAccuracy) > 0 ? `${ev.minAccuracy}%` : 'No minimum'}</div>
                                    </div>
                                </div>

                                {(ev.registrationOpenAt || ev.registrationDeadline) && (
                                    <div className="ue-detail-item">
                                        <div className="ue-detail-label">Registration Window</div>
                                        <div className="ue-detail-value" style={{ fontSize: '13px', fontWeight: 500 }}>
                                            {ev.registrationOpenAt ? `Opens ${formatDateTime(ev.registrationOpenAt)}` : 'Open now'}
                                            {ev.registrationDeadline ? ` · Closes ${formatDateTime(ev.registrationDeadline)}` : ''}
                                        </div>
                                    </div>
                                )}

                                {ev.eligibility && (
                                    <div className="ue-detail-item">
                                        <div className="ue-detail-label">Eligibility</div>
                                        <div className="ue-detail-value" style={{ fontSize: '13px', fontWeight: 500 }}>{ev.eligibility}</div>
                                    </div>
                                )}

                                {ev.rules && (
                                    <div className="ue-detail-item">
                                        <div className="ue-detail-label">Rules & Guidelines</div>
                                        <div className="ue-detail-value" style={{ fontSize: '13px', fontWeight: 500, whiteSpace: 'pre-line', lineHeight: 1.55 }}>
                                            {ev.rules}
                                        </div>
                                    </div>
                                )}

                                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap', paddingTop: '8px', borderTop: '1px solid var(--bg-glass-border)' }}>
                                    <button type="button" onClick={() => handleShareEvent(ev)} className="btn btn-secondary">
                                        {copiedEventId === ev.id ? <><FiCheck size={14} /> Link Copied</> : <><FiShare2 size={14} /> Copy Link</>}
                                    </button>
                                    {canEnroll ? (
                                        <button type="button" onClick={() => openEnrollModal(ev)} className="btn btn-primary">
                                            <FiUserPlus size={14} /> Enroll Now{fee > 0 ? ` • ₹${fee.toLocaleString('en-IN')}` : ' • Free'}
                                        </button>
                                    ) : (
                                        <button type="button" onClick={() => setDetailTarget(null)} className="btn btn-primary">Close</button>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* ════════════════════ ENROLLMENT & CHECKOUT MODAL ════════════════════ */}
            {enrollTarget && (
                <div
                    className="ue-modal-backdrop"
                    onClick={() => !enrolling && !processing && setEnrollTarget(null)}
                >
                    <div
                        className="ue-modal"
                        style={{ maxWidth: '540px' }}
                        onClick={e => e.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                        aria-label={`Enroll in ${enrollTarget.title}`}
                    >
                        <div className="ue-modal-header">
                            <div>
                                <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '19px', color: 'var(--text-primary)', margin: 0 }}>
                                    Event Enrollment
                                </h2>
                                <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '4px 0 0' }}>
                                    {enrollTarget.title}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setEnrollTarget(null)}
                                aria-label="Close enrollment modal"
                                className="ue-link-btn"
                                style={{ width: '32px', padding: 0, justifyContent: 'center' }}
                            >
                                <FiX size={16} />
                            </button>
                        </div>

                        <form onSubmit={handleSubmitRegistration} style={{ padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                            {enrollError && (
                                <div style={{
                                    padding: '10px 14px', borderRadius: '10px',
                                    background: 'rgba(220,38,38,0.1)', border: '1px solid rgba(220,38,38,0.28)',
                                    color: 'var(--accent-danger)', fontSize: '13px', fontWeight: 600,
                                }}>
                                    {enrollError}
                                </div>
                            )}

                            <div>
                                <label style={labelStyle}>Full Name *</label>
                                <input
                                    type="text"
                                    placeholder="Enter participant name"
                                    value={enrollForm.name}
                                    onChange={e => setEnrollForm(prev => ({ ...prev, name: e.target.value }))}
                                    required
                                    className="ue-input"
                                />
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
                                <div>
                                    <label style={labelStyle}>Mobile / WhatsApp Number *</label>
                                    <input
                                        type="tel"
                                        inputMode="numeric"
                                        placeholder="10-digit mobile number"
                                        value={enrollForm.phone}
                                        onChange={e => setEnrollForm(prev => ({ ...prev, phone: e.target.value }))}
                                        required
                                        className="ue-input"
                                    />
                                    <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '4px' }}>
                                        Used as your login password after enrollment.
                                    </div>
                                </div>
                                <div>
                                    <label style={labelStyle}>Email ID (optional)</label>
                                    <input
                                        type="email"
                                        placeholder="name@example.com"
                                        value={enrollForm.email}
                                        onChange={e => setEnrollForm(prev => ({ ...prev, email: e.target.value }))}
                                        className="ue-input"
                                    />
                                </div>
                            </div>

                            <div>
                                <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: '5px' }}>
                                    <FiMapPin size={13} /> Address *
                                </label>
                                <input
                                    type="text"
                                    placeholder="House no., street, landmark / locality"
                                    value={enrollForm.address}
                                    onChange={e => setEnrollForm(prev => ({ ...prev, address: e.target.value }))}
                                    required
                                    className="ue-input"
                                />
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
                                <div>
                                    <label style={labelStyle}>Village / Town Name *</label>
                                    <input
                                        type="text"
                                        placeholder="Enter village or town"
                                        value={enrollForm.village}
                                        onChange={e => setEnrollForm(prev => ({ ...prev, village: e.target.value }))}
                                        required
                                        className="ue-input"
                                    />
                                </div>
                                <div>
                                    <label style={labelStyle}>District *</label>
                                    <input
                                        type="text"
                                        placeholder="Enter district"
                                        value={enrollForm.district}
                                        onChange={e => setEnrollForm(prev => ({ ...prev, district: e.target.value }))}
                                        required
                                        className="ue-input"
                                    />
                                </div>
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
                                <div>
                                    <label style={labelStyle}>Target WPM (optional)</label>
                                    <input
                                        type="number"
                                        min={10}
                                        max={250}
                                        placeholder="e.g. 40"
                                        value={enrollForm.targetWpm}
                                        onChange={e => setEnrollForm(prev => ({ ...prev, targetWpm: e.target.value }))}
                                        className="ue-input"
                                    />
                                </div>
                                <div>
                                    <label style={labelStyle}>Existing Student ID (optional)</label>
                                    <input
                                        type="text"
                                        placeholder="Leave blank for new auto ID"
                                        value={enrollForm.studentId}
                                        onChange={e => setEnrollForm(prev => ({ ...prev, studentId: e.target.value }))}
                                        className="ue-input"
                                        style={{ fontFamily: 'var(--font-mono)' }}
                                    />
                                </div>
                            </div>

                            <div style={{
                                padding: '10px 12px', borderRadius: '10px',
                                background: 'var(--accent-gradient-light)',
                                border: '1px solid rgba(37,99,235,0.2)',
                                fontSize: '12px', color: 'var(--text-secondary)',
                                display: 'flex', alignItems: 'center', gap: '8px', lineHeight: 1.45,
                            }}>
                                <FiKey size={14} style={{ color: 'var(--accent-primary)', flexShrink: 0 }} />
                                <span>
                                    A unique <strong style={{ color: 'var(--text-primary)' }}>Student ID</strong> will be auto-generated after enrollment. Your <strong style={{ color: 'var(--text-primary)' }}>10-digit mobile number</strong> will be your password.
                                </span>
                            </div>

                            {/* Payment Section */}
                            {Number(enrollTarget.entryFee) > 0 ? (
                                useRazorpay ? (
                                    <div style={{
                                        padding: '16px', borderRadius: '12px',
                                        background: 'var(--bg-input)', border: '1px solid var(--bg-glass-border)',
                                    }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontWeight: 600, fontSize: '13.5px', color: 'var(--text-primary)' }}>
                                                <FiCreditCard size={15} style={{ color: 'var(--accent-primary)' }} /> Razorpay Checkout
                                            </span>
                                            <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '16px', color: 'var(--text-primary)' }}>
                                                ₹{enrollTarget.entryFee}
                                            </span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                                            <FiShield size={13} style={{ color: 'var(--accent-success)', flexShrink: 0 }} />
                                            Checkout uses the admin&apos;s connected Razorpay account ({paymentConfig?.paymentMode === 'live' ? 'Live' : 'Test'} mode). Supports UPI, Cards & NetBanking.
                                        </div>
                                    </div>
                                ) : (
                                    <div style={{
                                        padding: '16px', borderRadius: '12px',
                                        background: 'var(--bg-input)', border: '1px solid var(--bg-glass-border)',
                                        display: 'flex', flexDirection: 'column', gap: '12px',
                                    }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <span style={{ fontWeight: 600, fontSize: '13.5px', color: 'var(--text-primary)' }}>Manual UPI Payment</span>
                                            <span style={{ fontWeight: 700, fontSize: '15px', color: 'var(--accent-success)' }}>₹{enrollTarget.entryFee}</span>
                                        </div>

                                        <div style={{
                                            display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px',
                                            padding: '10px 12px', borderRadius: '8px',
                                            background: 'var(--bg-secondary)', border: '1px solid var(--bg-glass-border)',
                                        }}>
                                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)' }}>
                                                {enrollTarget.upiId || 'Not configured'}
                                            </span>
                                            {enrollTarget.upiId && (
                                                <button type="button" onClick={() => handleCopyUpi(enrollTarget.upiId)} className="btn btn-secondary btn-sm">
                                                    {copiedUpi ? <><FiCheck size={12} /> Copied</> : <><FiCopy size={12} /> Copy</>}
                                                </button>
                                            )}
                                        </div>

                                        {enrollTarget.qrCodeUrl && (
                                            <div style={{ textAlign: 'center' }}>
                                                <img
                                                    src={enrollTarget.qrCodeUrl}
                                                    alt="UPI QR Code"
                                                    style={{ maxWidth: '150px', borderRadius: '10px', border: '1px solid var(--bg-glass-border)', background: '#fff', padding: '6px' }}
                                                />
                                            </div>
                                        )}

                                        <div>
                                            <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <FiImage size={13} /> Payment Screenshot (or enter UTR below)
                                            </label>
                                            <input type="file" accept="image/*" onChange={handleScreenshotUpload} style={{ fontSize: '13px', color: 'var(--text-secondary)' }} />
                                            {enrollForm.screenshotUrl && (
                                                <div style={{ marginTop: '6px', fontSize: '12px', color: 'var(--accent-success)', fontWeight: 600 }}>
                                                    Screenshot attached
                                                </div>
                                            )}
                                        </div>

                                        <div>
                                            <label style={labelStyle}>UTR / Reference Number (optional)</label>
                                            <input
                                                type="text"
                                                placeholder="12-digit UTR number"
                                                value={enrollForm.utrNumber}
                                                onChange={e => setEnrollForm(prev => ({ ...prev, utrNumber: e.target.value }))}
                                                className="ue-input"
                                                style={{ fontFamily: 'var(--font-mono)', background: 'var(--bg-secondary)' }}
                                            />
                                        </div>
                                    </div>
                                )
                            ) : (
                                <div style={{
                                    padding: '12px 14px', borderRadius: '10px',
                                    background: 'rgba(5,150,105,0.08)', border: '1px solid rgba(5,150,105,0.25)',
                                    color: 'var(--accent-success)', fontSize: '13px', fontWeight: 600,
                                    display: 'flex', alignItems: 'center', gap: '8px',
                                }}>
                                    <FiCheckCircle size={15} /> Free event — instant confirmation on submit.
                                </div>
                            )}

                            <div style={{
                                display: 'flex', justifyContent: 'flex-end', gap: '10px',
                                paddingTop: '14px', borderTop: '1px solid var(--bg-glass-border)',
                            }}>
                                <button type="button" onClick={() => setEnrollTarget(null)} className="btn btn-secondary" disabled={enrolling || processing}>
                                    Cancel
                                </button>
                                <button type="submit" className="btn btn-primary" disabled={enrolling || processing}>
                                    {enrolling || processing
                                        ? 'Processing...'
                                        : Number(enrollTarget.entryFee) > 0 && useRazorpay
                                            ? <><FiCreditCard size={15} /> Pay ₹{enrollTarget.entryFee} with Razorpay</>
                                            : <><FiCheck size={15} /> Submit Enrollment</>}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ════════════════════ SUCCESS MODAL ════════════════════ */}
            {registrationDone && (
                <div className="ue-modal-backdrop" onClick={() => setRegistrationDone(null)}>
                    <div
                        className="ue-modal"
                        style={{ maxWidth: '460px', textAlign: 'center', padding: '32px 26px' }}
                        onClick={e => e.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                    >
                        <div style={{
                            width: '52px', height: '52px', borderRadius: '50%', margin: '0 auto 14px',
                            background: 'rgba(5,150,105,0.12)', color: 'var(--accent-success)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}>
                            <FiCheckCircle size={26} />
                        </div>
                        <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '21px', color: 'var(--text-primary)', margin: '0 0 8px' }}>
                            {registrationDone.data.paymentStatus === 'paid' ? 'Enrollment Confirmed' : 'Enrollment Submitted'}
                        </h2>
                        <p style={{ fontSize: '13.5px', color: 'var(--text-secondary)', margin: '0 0 16px', lineHeight: 1.55 }}>
                            Registered for <strong style={{ color: 'var(--text-primary)' }}>{registrationDone.event.title}</strong>.
                            {registrationDone.data.paymentId && (
                                <span style={{ display: 'block', marginTop: '6px', fontFamily: 'var(--font-mono)', fontSize: '12px', color: 'var(--text-muted)' }}>
                                    Payment ID: {registrationDone.data.paymentId}
                                </span>
                            )}
                            {registrationDone.data.paymentStatus === 'pending_verification' && (
                                <span style={{ display: 'block', marginTop: '6px' }}>
                                    Admin will verify your payment proof. Save your login credentials below!
                                </span>
                            )}
                        </p>

                        {registrationDone.data.studentId && (
                            <div style={{
                                textAlign: 'left',
                                padding: '14px 16px',
                                borderRadius: '14px',
                                background: 'var(--accent-gradient-light)',
                                border: '1px solid rgba(37, 99, 235, 0.28)',
                                marginBottom: '18px',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '10px',
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--accent-primary)' }}>
                                    <FiKey size={13} /> Your Unique Login Credentials
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', background: 'var(--bg-secondary)', padding: '9px 12px', borderRadius: '10px', border: '1px solid var(--bg-glass-border)' }}>
                                    <div>
                                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>Student ID</div>
                                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)' }}>
                                            {registrationDone.data.studentId}
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        className="btn btn-secondary btn-sm"
                                        onClick={() => handleCopyCredential('id', registrationDone.data.studentId)}
                                    >
                                        {copiedCred === 'id' ? <><FiCheck size={12} /> Copied</> : <><FiCopy size={12} /> Copy</>}
                                    </button>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', background: 'var(--bg-secondary)', padding: '9px 12px', borderRadius: '10px', border: '1px solid var(--bg-glass-border)' }}>
                                    <div>
                                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>Password</div>
                                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: '14px', fontWeight: 700, color: 'var(--text-primary)' }}>
                                            {registrationDone.data.isNewStudent ? registrationDone.data.phone : 'Use your existing password'}
                                        </div>
                                    </div>
                                    {registrationDone.data.isNewStudent && (
                                        <button
                                            type="button"
                                            className="btn btn-secondary btn-sm"
                                            onClick={() => handleCopyCredential('pwd', registrationDone.data.phone)}
                                        >
                                            {copiedCred === 'pwd' ? <><FiCheck size={12} /> Copied</> : <><FiCopy size={12} /> Copy</>}
                                        </button>
                                    )}
                                </div>
                                <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                                    Please take a screenshot or download the receipt. Log in with this ID &amp; password in the Z Typers App or Playground.
                                </div>
                            </div>
                        )}

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <Link
                                to="/playground"
                                className="btn btn-primary"
                                style={{ width: '100%', justifyContent: 'center' }}
                                onClick={() => setRegistrationDone(null)}
                            >
                                <FiLogIn size={14} /> Login to Playground
                            </Link>

                            {canInstallNatively && !isInstalled && (
                                <button
                                    type="button"
                                    className="btn btn-secondary"
                                    style={{ width: '100%', justifyContent: 'center' }}
                                    onClick={promptInstall}
                                >
                                    <FiDownload size={14} /> Install Z Typers App
                                </button>
                            )}

                            <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ width: '100%', justifyContent: 'center' }}
                                onClick={() => downloadReceipt({
                                    eventTitle: registrationDone.event.title,
                                    amount: registrationDone.data.amount,
                                    paymentId: registrationDone.data.paymentId || registrationDone.data.utrNumber,
                                    orderId: registrationDone.data.orderId,
                                    name: registrationDone.data.name,
                                    email: registrationDone.data.email,
                                    phone: registrationDone.data.phone,
                                    address: registrationDone.data.address,
                                    village: registrationDone.data.village,
                                    district: registrationDone.data.district,
                                    targetWpm: registrationDone.data.targetWpm,
                                    studentId: registrationDone.data.studentId,
                                    isNewStudent: registrationDone.data.isNewStudent,
                                    method: registrationDone.data.paymentMethod,
                                })}
                            >
                                <FiDownload size={14} /> Download Receipt
                            </button>

                            {registrationDone.event.whatsappPhone && (
                                <a
                                    href={`https://wa.me/${registrationDone.event.whatsappPhone.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(`Hello, I enrolled for ${registrationDone.event.title}. Name: ${registrationDone.data.name}${registrationDone.data.studentId ? `, Student ID: ${registrationDone.data.studentId}` : ''}`)}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="btn btn-secondary"
                                    style={{ width: '100%', justifyContent: 'center' }}
                                >
                                    <FiSmartphone size={14} /> Contact Admin on WhatsApp
                                </a>
                            )}

                            <button type="button" onClick={() => setRegistrationDone(null)} className="btn btn-secondary" style={{ width: '100%', justifyContent: 'center' }}>
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
