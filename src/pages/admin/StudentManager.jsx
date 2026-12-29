import React, { useState, useEffect, useMemo, useRef } from 'react';
import { confirmDialog } from '../../components/ConfirmDialog';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { collection, doc, onSnapshot, updateDoc, addDoc, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { hashPasswordWeb } from '../../lib/crypto';
import {
  FiUsers, FiUserPlus, FiUpload, FiDownload,
  FiSearch, FiFilter, FiPlus, FiEye, FiEdit2, FiTrash2, FiMoreVertical,
  FiX, FiCheck, FiBarChart2, FiAward, FiPackage,
  FiChevronLeft, FiChevronRight, FiClock
} from 'react-icons/fi';
import { Chart as ChartJS, ArcElement, Tooltip as ChartTooltip, Legend as ChartLegend } from 'chart.js';
import { Doughnut } from 'react-chartjs-2';
import Seo from '../../components/Seo';
import Avatar from '../../components/Avatar';

ChartJS.register(ArcElement, ChartTooltip, ChartLegend);

const PAGE_SIZE = 8;

function parseCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

// Never publish account credentials or contact fields in the public rankings.
function saveStudent(ref, data, editing = false) {
  const batch = writeBatch(db);
  batch.set(ref, data, { merge: editing });
  const profile = { name: data.name, studentId: data.studentId };
  if (!editing) Object.assign(profile, { wpm: 0, accuracy: 0 });
  batch.set(doc(db, 'public_students', ref.id), profile, { merge: true });
  return batch.commit();
}

export default function StudentManager() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { userData } = useAuth();
  const csvInputRef = useRef(null);

  const [students, setStudents] = useState([]);
  const [batches, setBatches] = useState([]);
  const [events, setEvents] = useState([]);
  const [enrollments, setEnrollments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [openMenuId, setOpenMenuId] = useState(null);

  // Filters, Tabs & Pagination
  const [activeTab, setActiveTab] = useState('All Students');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState('newest');
  const [showFilterPopover, setShowFilterPopover] = useState(false);
  const [filterBatch, setFilterBatch] = useState('All');
  const [filterCompetition, setFilterCompetition] = useState('All');
  const [filterStatus, setFilterStatus] = useState('All');
  const [currentPage, setCurrentPage] = useState(1);

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingStudent, setEditingStudent] = useState(null);
  const [viewingStudent, setViewingStudent] = useState(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [saving, setSaving] = useState(false);

  // Derive modal open state directly from URL ?action=add|import so clicking sidebar works even when already on /admin/students
  const urlAction = searchParams.get('action');
  const isAddModalOpen = showAddModal || urlAction === 'add';
  const isImportModalOpen = showImportModal || urlAction === 'import';

  const clearActionParam = () => {
    if (searchParams.has('action')) {
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
  };

  const closeAddModal = () => {
    setShowAddModal(false);
    setEditingStudent(null);
    clearActionParam();
  };

  const closeImportModal = () => {
    setShowImportModal(false);
    clearActionParam();
  };

  // Support deep link ?view=<studentDocId> from Topbar Quick View "Show More" button
  useEffect(() => {
    const viewId = searchParams.get('view');
    if (!viewId || students.length === 0) return;
    const found = students.find(s => s.id === viewId || s.studentId === viewId);
    if (found) {
      const openStudent = () => setViewingStudent(found);
      window.setTimeout(openStudent, 0);
      const next = new URLSearchParams(searchParams);
      next.delete('view');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, students]);

  // Add / Edit Form State (no hardcoded batch fallbacks)
  const [formState, setFormState] = useState({
    name: '',
    studentId: '',
    email: '',
    phone: '',
    competition: '',
    batch: '',
    status: 'Active',
    password: '' });

  const instituteId = userData?.instituteId || userData?.uid || 'default';

  const notify = (msg, isErr = false) => {
    if (isErr) {
      setErrorMsg(msg);
      setTimeout(() => setErrorMsg(''), 4500);
    } else {
      setActionMsg(msg);
      setTimeout(() => setActionMsg(''), 3500);
    }
  };

  // Real-time Firestore subscriptions: students, batches, events
  useEffect(() => {
    const unsubStudents = onSnapshot(collection(db, 'students'), (snap) => {
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      docs.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      setStudents(docs);
      setLoading(false);
    }, (err) => {
      console.warn('Students listener:', err);
      setLoading(false);
    });

    const unsubBatches = onSnapshot(collection(db, 'batches'), (snap) => {
      setBatches(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, () => {});

    const unsubEvents = onSnapshot(collection(db, 'events'), (snap) => {
      setEvents(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, () => {});

    const unsubEnrollments = onSnapshot(collection(db, 'event_enrollments'), (snap) => {
      setEnrollments(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, () => {});

    return () => {
      unsubStudents();
      unsubBatches();
      unsubEvents();
      unsubEnrollments();
    };
  }, []);

  const filtersKey = JSON.stringify([activeTab, searchQuery, sortOrder, filterBatch, filterCompetition, filterStatus]);
  const [previousFilters, setPreviousFilters] = useState(filtersKey);
  if (filtersKey !== previousFilters) {
    setPreviousFilters(filtersKey);
    setCurrentPage(1);
  }

  // Unique options derived from real Firestore data
  const competitionOptions = useMemo(() => {
    const set = new Set();
    events.forEach(e => e.title && set.add(e.title));
    students.forEach(s => s.competition && set.add(s.competition));
    return Array.from(set).sort();
  }, [events, students]);

  const batchOptions = useMemo(() => {
    const set = new Set();
    batches.forEach(b => b.name && set.add(b.name));
    students.forEach(s => s.batch && set.add(s.batch));
    return Array.from(set).sort();
  }, [batches, students]);

  // Real enrollments map keyed by studentId/email/phone
  const enrollmentsByStudent = useMemo(() => {
    const map = {};
    enrollments.forEach(enr => {
      if (enr.studentId) {
        if (!map[enr.studentId]) map[enr.studentId] = [];
        map[enr.studentId].push(enr);
      }
    });
    return map;
  }, [enrollments]);

  const getStudentEnrollments = (s) => {
    const byDocId = enrollmentsByStudent[s.id] || [];
    const byStuId = s.studentId && s.studentId !== s.id ? (enrollmentsByStudent[s.studentId] || []) : [];
    const seen = new Set();
    return [...byDocId, ...byStuId].filter(e => {
      if (seen.has(e.id)) return false;
      seen.add(e.id);
      return true;
    });
  };

  // Save / Update Student in Firestore
  const handleSaveStudent = async (e) => {
    e.preventDefault();
    if (!formState.name.trim()) {
      notify('Student full name is required.', true);
      return;
    }
    setSaving(true);
    try {
      const normalizedId = formState.studentId.trim().toUpperCase() || `STU${Math.floor(1000000 + Math.random() * 9000000)}`;
      const studentData = {
        name: formState.name.trim(),
        studentId: normalizedId,
        email: formState.email.trim(),
        phone: formState.phone.trim(),
        competition: formState.competition || '',
        batch: formState.batch || '',
        status: formState.status || 'Active',
        instituteId,
        updatedAt: new Date().toISOString(),
      };

      const trimmedPassword = formState.password.trim();
      if (trimmedPassword) {
        const { hash, salt } = await hashPasswordWeb(trimmedPassword);
        studentData.passwordHash = hash;
        studentData.passwordSalt = salt;
      }

      if (editingStudent) {
        await saveStudent(doc(db, 'students', editingStudent.id), studentData, true);
        notify(`Updated ${studentData.name}.`);
      } else {
        const duplicate = students.some(s =>
          (s.studentId || '').toUpperCase() === normalizedId ||
          (studentData.email && (s.email || '').toLowerCase() === studentData.email.toLowerCase())
        );
        if (duplicate) {
          notify('A student with this Student ID or Email already exists.', true);
          setSaving(false);
          return;
        }
        const now = new Date();
        studentData.createdAt = now.toISOString();
        studentData.joinedDate = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
        studentData.joinedTime = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
        studentData.wpm = null;
        studentData.accuracy = null;
        studentData.testsCompleted = 0;
        await saveStudent(doc(collection(db, 'students')), studentData);
        notify(`Created ${studentData.name} (ID: ${normalizedId}).`);
      }

      closeAddModal();
    } catch (err) {
      notify('Error saving student: ' + err.message, true);
    }
    setSaving(false);
  };

  // Delete single student (with audit log & explicit warning)
  const handleDeleteStudent = async (student) => {
    const linkedCount = getStudentEnrollments(student).length;
    const msg = linkedCount > 0
      ? `Permanently delete "${student.name || student.studentId}"? This student has ${linkedCount} event registration(s) — historical event records will be preserved. Consider marking Inactive instead if you only want to disable login.`
      : `Permanently delete "${student.name || student.studentId}"? This cannot be undone.`;
    if (!await confirmDialog(msg, { title: 'Delete Student', confirmText: 'Delete Permanently', danger: true })) return;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'students', student.id));
      batch.delete(doc(db, 'public_students', student.id));
      batch.delete(doc(db, 'student_sessions', student.id));
      await batch.commit();
      await addDoc(collection(db, 'adminLogs'), {
        action: 'DELETE_STUDENT',
        actorUid: userData?.uid || userData?.id || null,
        studentDocId: student.id,
        studentId: student.studentId || student.id,
        studentName: student.name || '',
        linkedRegistrationsPreserved: linkedCount,
        timestamp: new Date().toISOString(),
      }).catch(() => {});
      setSelectedIds(prev => prev.filter(id => id !== student.id));
      if (viewingStudent?.id === student.id) setViewingStudent(null);
      notify(`Deleted ${student.name || student.studentId}.`);
    } catch (err) {
      notify('Error removing student: ' + err.message, true);
    }
  };

  // Quick toggle status
  const handleToggleStatus = async (student) => {
    const nextStatus = student.status === 'Active' ? 'Inactive' : 'Active';
    try {
      await updateDoc(doc(db, 'students', student.id), {
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      });
      notify(`${student.name} marked as ${nextStatus}.`);
    } catch (err) {
      notify('Failed to update status: ' + err.message, true);
    }
  };

  // Bulk Actions
  const handleBulkStatus = async (newStatus) => {
    if (selectedIds.length === 0) return;
    try {
      const batch = writeBatch(db);
      const nowIso = new Date().toISOString();
      selectedIds.forEach(id => {
        batch.update(doc(db, 'students', id), { status: newStatus, updatedAt: nowIso });
      });
      await batch.commit();
      notify(`Updated ${selectedIds.length} student(s) to ${newStatus}.`);
      setSelectedIds([]);
    } catch (err) {
      notify('Bulk update failed: ' + err.message, true);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    if (!await confirmDialog(`Delete ${selectedIds.length} selected student(s)?`)) return;
    try {
      const batch = writeBatch(db);
      selectedIds.forEach(id => {
        batch.delete(doc(db, 'students', id));
        batch.delete(doc(db, 'public_students', id));
        batch.delete(doc(db, 'student_sessions', id));
      });
      await batch.commit();
      notify(`Deleted ${selectedIds.length} student(s).`);
      setSelectedIds([]);
    } catch (err) {
      notify('Bulk delete failed: ' + err.message, true);
    }
  };

  // Export CSV
  const handleExportCSV = () => {
    const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csvRows = [
      'Name,EnrollmentID,Email,Phone,Competition,Batch,Status,WPM,Accuracy,JoinedDate',
      ...filteredStudents.map(s => [
        escape(s.name), escape(s.studentId || s.id), escape(s.email), escape(s.phone),
        escape(s.competition), escape(s.batch), escape(s.status),
        escape(s.wpm > 0 ? s.wpm : 'Not attempted'),
        escape(s.wpm > 0 && s.accuracy !== null && s.accuracy !== undefined ? s.accuracy : 'Not attempted'),
        escape(s.joinedDate || '')
      ].join(','))
    ];
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ZTypers_Students_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
    notify(`Exported ${filteredStudents.length} student(s) to CSV.`);
  };

  // Real CSV Import into Firestore (with properly hashed passwordHash + passwordSalt)
  const handleProcessCsvImport = async () => {
    if (!importFile) {
      notify('Please choose a .csv file first.', true);
      return;
    }
    setImporting(true);
    try {
      const text = await importFile.text();
      const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      if (lines.length < 2) {
        notify('CSV file must have a header row and at least one student row.', true);
        setImporting(false);
        return;
      }

      const headers = parseCsvLine(lines[0]).map(h => h.toLowerCase().replace(/\s+/g, ''));
      const idx = (names) => headers.findIndex(h => names.includes(h));
      const nameIdx = idx(['name', 'fullname', 'studentname']);
      const emailIdx = idx(['email', 'emailaddress']);
      const phoneIdx = idx(['phone', 'mobile', 'phonenumber']);
      const idIdx = idx(['enrollmentid', 'studentid', 'id']);
      const batchIdx = idx(['batch']);
      const compIdx = idx(['competition', 'event']);
      const passIdx = idx(['password']);

      if (nameIdx === -1) {
        notify('CSV must include a "Name" column.', true);
        setImporting(false);
        return;
      }

      const defaultPwd = await hashPasswordWeb('Student@123');
      const now = new Date();
      const existingIds = new Set(students.map(s => (s.studentId || '').toUpperCase()).filter(Boolean));
      const existingEmails = new Set(students.map(s => (s.email || '').toLowerCase()).filter(Boolean));
      let importedCount = 0;
      let skippedDuplicates = 0;

      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        const name = (cols[nameIdx] || '').trim();
        if (!name) continue;

        const rawId = idIdx !== -1 ? (cols[idIdx] || '').trim() : '';
        const studentId = rawId ? rawId.toUpperCase() : `STU${Math.floor(1000000 + Math.random() * 9000000)}`;
        const email = emailIdx !== -1 ? (cols[emailIdx] || '').trim() : '';

        if (existingIds.has(studentId) || (email && existingEmails.has(email.toLowerCase()))) {
          skippedDuplicates++;
          continue;
        }
        existingIds.add(studentId);
        if (email) existingEmails.add(email.toLowerCase());

        const rawPass = passIdx !== -1 ? (cols[passIdx] || '').trim() : '';
        const pwdObj = rawPass ? await hashPasswordWeb(rawPass) : defaultPwd;

        await saveStudent(doc(collection(db, 'students')), {
          name,
          studentId,
          email,
          phone: phoneIdx !== -1 ? (cols[phoneIdx] || '').trim() : '',
          batch: batchIdx !== -1 && cols[batchIdx] ? cols[batchIdx].trim() : '',
          competition: compIdx !== -1 && cols[compIdx] ? cols[compIdx].trim() : '',
          status: 'Active',
          passwordHash: pwdObj.hash,
          passwordSalt: pwdObj.salt,
          instituteId,
          wpm: null,
          accuracy: null,
          testsCompleted: 0,
          joinedDate: now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
          joinedTime: now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        });
        importedCount++;
      }

      closeImportModal();
      setImportFile(null);
      if (csvInputRef.current) csvInputRef.current.value = '';
      const skipNote = skippedDuplicates > 0 ? ` Skipped ${skippedDuplicates} duplicate(s).` : '';
      notify(`Imported ${importedCount} student(s) into Firestore.${skipNote}`);
    } catch (err) {
      notify('CSV import failed: ' + err.message, true);
    }
    setImporting(false);
  };

  // Filtered & Sorted list
  const filteredStudents = (() => {
    return students.filter(s => {
      if (activeTab === 'Active' && s.status !== 'Active') return false;
      if (activeTab === 'Inactive' && s.status !== 'Inactive' && s.status !== 'Pending') return false;
      if (filterStatus !== 'All' && s.status !== filterStatus) return false;
      if (filterBatch !== 'All' && s.batch !== filterBatch) return false;
      if (filterCompetition !== 'All' && s.competition !== filterCompetition) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hit =
          (s.name || '').toLowerCase().includes(q) ||
          (s.email || '').toLowerCase().includes(q) ||
          (s.phone || '').toLowerCase().includes(q) ||
          (s.studentId || s.id || '').toLowerCase().includes(q) ||
          (s.competition || '').toLowerCase().includes(q) ||
          (s.batch || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    }).sort((a, b) => {
      if (sortOrder === 'newest') return (b.createdAt || b.joinedDate || '').localeCompare(a.createdAt || a.joinedDate || '');
      if (sortOrder === 'oldest') return (a.createdAt || a.joinedDate || '').localeCompare(b.createdAt || b.joinedDate || '');
      if (sortOrder === 'name') return (a.name || '').localeCompare(b.name || '');
      if (sortOrder === 'wpm') return (Number(b.wpm) || 0) - (Number(a.wpm) || 0);
      return 0;
    });
  })();

  // Real pagination
  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedStudents = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredStudents.slice(start, start + PAGE_SIZE);
  }, [filteredStudents, safePage]);

  const handleToggleSelectAll = () => {
    const pageIds = paginatedStudents.map(s => s.id);
    const allSelected = pageIds.length > 0 && pageIds.every(id => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds(prev => prev.filter(id => !pageIds.includes(id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const handleToggleSelectOne = (id) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  // Real KPIs — Top Performer requires valid WPM > 0
  const kpiMetrics = useMemo(() => {
    const totalEnrolled = students.length;
    const activeStudents = students.filter(s => s.status === 'Active' || s.status === 'In Progress').length;
    const pendingStudents = students.filter(s => s.status === 'Pending' || s.status === 'Registered' || s.status === 'Pending Approval').length;
    const completedStudents = students.filter(s => s.status === 'Completed').length;
    const inactiveStudents = students.filter(s => s.status === 'Inactive' || s.status === 'Suspended').length;
    const scoredStudents = students.filter(s => Number(s.wpm) > 0);
    const topPerformer = scoredStudents.length > 0
      ? [...scoredStudents].sort((a, b) => (Number(b.wpm) || 0) - (Number(a.wpm) || 0))[0]
      : null;
    return { totalEnrolled, activeStudents, pendingStudents, completedStudents, inactiveStudents, totalCompetitions: events.length, topPerformer };
  }, [students, events]);

  // Real Donut chart data
  const donutData = useMemo(() => {
    const active = kpiMetrics.activeStudents;
    const completed = kpiMetrics.completedStudents;
    const pending = kpiMetrics.pendingStudents;
    const inactive = kpiMetrics.inactiveStudents;
    const hasAny = active + completed + pending + inactive > 0;
    return {
      datasets: [{
        data: hasAny ? [active, completed, pending, inactive] : [1],
        backgroundColor: hasAny ? ['#059669', '#2563eb', '#d97706', '#64748b'] : ['#94a3b8'],
        borderWidth: 0,
        cutout: '72%' }]
    };
  }, [kpiMetrics]);

  // Real Competition breakdown from actual event_enrollments (excludes deleted events)
  const competitionBreakdown = useMemo(() => {
    const eventTitles = new Map(events.map(e => [e.id, e.title || e.id]));
    const counts = {};
    enrollments.forEach(enr => {
      if (enr.eventId && eventTitles.has(enr.eventId)) {
        const name = eventTitles.get(enr.eventId);
        counts[name] = (counts[name] || 0) + 1;
      }
    });
    const list = Object.entries(counts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
    const max = list[0]?.count || 1;
    return list.map(item => ({ ...item, pct: Math.round((item.count / max) * 100) }));
  }, [events, enrollments]);

  // Real Recent Activity from Firestore students
  const recentStudents = useMemo(() => {
    return [...students]
      .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''))
      .slice(0, 4);
  }, [students]);

  const cardStyle = {
    background: 'var(--bg-secondary)',
    border: '1px solid var(--bg-glass-border)',
    borderRadius: '14px',
    boxShadow: 'var(--shadow-sm)',
  };

  const inputStyle = {
    width: '100%',
    height: '40px',
    padding: '0 12px',
    borderRadius: '10px',
    border: '1px solid var(--bg-glass-border)',
    background: 'var(--bg-input)',
    color: 'var(--text-primary)',
    fontSize: '13.5px',
    outline: 'none',
    boxSizing: 'border-box',
  };

  const openCreateModal = () => {
    setEditingStudent(null);
    setFormState({
      name: '',
      studentId: '',
      email: '',
      phone: '',
      competition: '',
      batch: batchOptions[0] || '',
      status: 'Active',
      password: '' });
    setShowAddModal(true);
  };

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: 'var(--bg-primary)',
      color: 'var(--text-primary)',
      fontFamily: 'var(--font-primary)',
      padding: '28px 24px 56px',
      width: '100%',
      boxSizing: 'border-box' }}>
      <Seo
        title="Student Management | Z Typers Admin" description="Manage enrolled students, credentials, and real-time stats." />

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '22px', flexWrap: 'wrap', gap: '14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            width: '42px', height: '42px', borderRadius: '10px',
            background: 'var(--bg-secondary)', border: '1px solid var(--bg-glass-border)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--accent-primary)',
          }}>
            <FiUsers size={20} />
          </div>
          <div>
            <h1 style={{ fontSize: '23px', fontWeight: 600, color: 'var(--text-primary)', margin: 0, letterSpacing: '-0.02em' }}> Student Management
            </h1>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '2px 0 0' }}> Create, edit, filter, import, and manage student accounts
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" onClick={handleExportCSV} className="btn btn-secondary btn-sm" style={{ height: '38px' }}>
            <FiUpload size={14} /> Export CSV
          </button>
          <button type="button" onClick={() => setShowImportModal(true)} className="btn btn-secondary btn-sm" style={{ height: '38px' }}>
            <FiDownload size={14} /> Import CSV
          </button>
          <button type="button" onClick={openCreateModal} className="btn btn-primary btn-sm" style={{ height: '38px' }}>
            <FiPlus size={15} /> Add Student
          </button>
        </div>
      </div>

      {/* Feedback banners */}
      {actionMsg && (
        <div style={{
          padding: '10px 14px', borderRadius: '10px', marginBottom: '16px',
          background: 'rgba(5,150,105,0.1)', border: '1px solid rgba(5,150,105,0.28)',
          color: 'var(--accent-success)', fontSize: '13px', fontWeight: 600,
          display: 'flex', alignItems: 'center', gap: '8px',
        }}>
          <FiCheck size={15} /> {actionMsg}
        </div>
      )}
      {errorMsg && (
        <div style={{
          padding: '10px 14px', borderRadius: '10px', marginBottom: '16px',
          background: 'rgba(220,38,38,0.1)', border: '1px solid rgba(220,38,38,0.28)',
          color: 'var(--accent-danger)', fontSize: '13px', fontWeight: 600,
        }}>
          {errorMsg}
        </div>
      )}

      {/* KPI Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '14px', marginBottom: '22px' }}>
        {[
          { icon: <FiUsers size={18} />, label: 'Total Students', value: kpiMetrics.totalEnrolled, sub: 'In Firestore' },
          { icon: <FiUserPlus size={18} />, label: 'Active Students', value: kpiMetrics.activeStudents, sub: 'Can log in' },
          { icon: <FiClock size={18} />, label: 'Pending / Reg.', value: kpiMetrics.pendingStudents, sub: 'Awaiting review' },
          { icon: <FiAward size={18} />, label: 'Events', value: kpiMetrics.totalCompetitions, sub: 'Total created' },
          { icon: <FiBarChart2 size={18} />, label: 'Top Performer', value: kpiMetrics.topPerformer ? `${kpiMetrics.topPerformer.wpm} WPM` : 'No data', sub: kpiMetrics.topPerformer?.name || 'No performance data' },
        ].map((item, i) => (
          <div key={i} style={{ ...cardStyle, padding: '16px 18px', display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{
              width: '40px', height: '40px', borderRadius: '10px', flexShrink: 0,
              background: 'var(--bg-input)', color: 'var(--accent-primary)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              {item.icon}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--text-muted)' }}>{item.label}</div>
              <div style={{ fontSize: '20px', fontWeight: 600, color: 'var(--text-primary)', fontFamily: 'var(--font-display)', lineHeight: 1.2 }}>
                {item.value}
              </div>
              <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {item.sub}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Main 2-Column Layout */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 310px', gap: '20px', alignItems: 'start' }} className="student-mgr-grid">
        {/* LEFT: Students Table */}
        <div style={{ ...cardStyle, padding: '20px' }}>
          {/* Tabs */}
          <div style={{ display: 'flex', gap: '18px', flexWrap: 'wrap', borderBottom: '1px solid var(--bg-glass-border)', paddingBottom: '12px', marginBottom: '16px' }}>
            {['All Students', 'Active', 'Inactive', 'By Competition', 'By Batch'].map(tab => {
              const active = activeTab === tab;
              return (
                <button
                  key={tab}
                  type="button" onClick={() => setActiveTab(tab)}
                  style={{
                    background: 'none', border: 'none', padding: '4px 0',
                    fontSize: '13.5px', fontWeight: active ? 700 : 500,
                    color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    borderBottom: active ? '2px solid var(--accent-primary)' : '2px solid transparent',
                    cursor: 'pointer', marginBottom: '-13px', paddingBottom: '12px',
                  }}
                >
                  {tab}
                </button>
              );
            })}
          </div>

          {/* Search, Inline tab dropdowns, Filter, Sort */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '16px' }}>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', flex: 1 }}>
              <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: '300px' }}>
                <FiSearch size={14} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input
                  type="text" placeholder="Search name, ID, email, phone..." value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  style={{ ...inputStyle, height: '38px', paddingLeft: '34px' }}
                />
              </div>

              {activeTab === 'By Competition' && (
                <select value={filterCompetition} onChange={e => setFilterCompetition(e.target.value)} style={{ ...inputStyle, width: 'auto', minWidth: '180px', height: '38px', cursor: 'pointer' }}>
                  <option value="All">All Competitions</option>
                  {competitionOptions.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              )}

              {activeTab === 'By Batch' && (
                <select value={filterBatch} onChange={e => setFilterBatch(e.target.value)} style={{ ...inputStyle, width: 'auto', minWidth: '160px', height: '38px', cursor: 'pointer' }}>
                  <option value="All">All Batches</option>
                  {batchOptions.map(b => <option key={b} value={b}>{b}</option>)}
                </select>
              )}
            </div>

            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', position: 'relative' }}>
              <button type="button" onClick={() => setShowFilterPopover(v => !v)} className="btn btn-secondary btn-sm" style={{ height: '38px' }}>
                <FiFilter size={13} /> Filter
              </button>

              {showFilterPopover && (
                <div style={{
                  position: 'absolute', right: 0, top: '44px', zIndex: 60, width: '260px',
                  ...cardStyle, padding: '16px', boxShadow: 'var(--shadow-lg)',
                  display: 'flex', flexDirection: 'column', gap: '12px',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: '13px', color: 'var(--text-primary)' }}>Filters</strong>
                    <button type="button" onClick={() => setShowFilterPopover(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}><FiX size={15} /></button>
                  </div>
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>STATUS</label>
                    <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} style={{ ...inputStyle, height: '36px' }}>
                      <option value="All">All Statuses</option>
                      <option value="Active">Active</option>
                      <option value="Registered">Registered</option>
                      <option value="Pending">Pending</option>
                      <option value="Completed">Completed</option>
                      <option value="Inactive">Inactive</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>BATCH</label>
                    <select value={filterBatch} onChange={e => setFilterBatch(e.target.value)} style={{ ...inputStyle, height: '36px' }}>
                      <option value="All">All Batches</option>
                      {batchOptions.map(b => <option key={b} value={b}>{b}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={{ fontSize: '11px', fontWeight: 500, color: 'var(--text-muted)', display: 'block', marginBottom: '4px' }}>COMPETITION</label>
                    <select value={filterCompetition} onChange={e => setFilterCompetition(e.target.value)} style={{ ...inputStyle, height: '36px' }}>
                      <option value="All">All Competitions</option>
                      {competitionOptions.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button type="button" onClick={() => { setFilterStatus('All'); setFilterBatch('All'); setFilterCompetition('All'); setSearchQuery(''); }} className="btn btn-secondary btn-sm" style={{ flex: 1 }}>Reset</button>
                    <button type="button" onClick={() => setShowFilterPopover(false)} className="btn btn-primary btn-sm" style={{ flex: 1 }}>Apply</button>
                  </div>
                </div>
              )}

              <select value={sortOrder} onChange={e => setSortOrder(e.target.value)} style={{ ...inputStyle, width: 'auto', height: '38px', cursor: 'pointer' }}>
                <option value="newest">Newest First</option>
                <option value="oldest">Oldest First</option>
                <option value="name">Name A–Z</option>
                <option value="wpm">Highest WPM</option>
              </select>
            </div>
          </div>

          {/* Bulk Action Bar */}
          {selectedIds.length > 0 && (
            <div style={{
              marginBottom: '14px', padding: '10px 14px', borderRadius: '10px',
              background: 'var(--bg-input)', border: '1px solid var(--bg-glass-border)',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px',
            }}>
              <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)' }}>
                {selectedIds.length} selected
              </span>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button type="button" onClick={() => handleBulkStatus('Active')} className="btn btn-secondary btn-sm">Set Active</button>
                <button type="button" onClick={() => handleBulkStatus('Inactive')} className="btn btn-secondary btn-sm">Set Inactive</button>
                <button type="button" onClick={handleBulkDelete} className="btn btn-danger btn-sm">Delete Selected</button>
              </div>
            </div>
          )}

          {/* Table */}
          <div style={{ overflowX: 'auto' }}>
            {loading ? (
              <div style={{ padding: '48px 20px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading students...</div>
            ) : paginatedStudents.length === 0 ? (
              <div style={{ padding: '48px 20px', textAlign: 'center', color: 'var(--text-muted)' }}> No students match your filters. Click <strong>Add Student</strong> to enroll one.
              </div>
            ) : (
              <table className="data-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th style={{ width: '34px' }}>
                      <input
                        type="checkbox" checked={paginatedStudents.length > 0 && paginatedStudents.every(s => selectedIds.includes(s.id))}
                        onChange={handleToggleSelectAll}
                      />
                    </th>
                    <th>Student</th>
                    <th>Student ID</th>
                    <th>Contact</th>
                    <th>Batch / Event</th>
                    <th>Status</th>
                    <th>Speed</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedStudents.map(s => {
                    const isSelected = selectedIds.includes(s.id);
                    const statusColor = s.status === 'Active' ? 'var(--accent-success)' : s.status === 'Completed' ? 'var(--accent-primary)' : s.status === 'Pending' || s.status === 'In Progress' || s.status === 'Registered' ? 'var(--accent-warning)' : 'var(--text-muted)';

                    return (
                      <tr key={s.id}>
                        <td>
                          <input type="checkbox" checked={isSelected} onChange={() => handleToggleSelectOne(s.id)} />
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <Avatar name={s.name || 'Student'} seed={s.studentId || s.id || s.name} size={32} />
                            <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{s.name}</span>
                          </div>
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: '12.5px', fontWeight: 600 }}>{s.studentId || s.id}</td>
                        <td style={{ fontSize: '12.5px' }}>
                          <div style={{ color: 'var(--text-primary)' }}>{s.email || '—'}</div>
                          <div style={{ color: 'var(--text-muted)', fontSize: '11.5px' }}>{s.phone || '—'}</div>
                        </td>
                        <td style={{ fontSize: '12.5px' }}>
                          <div style={{ color: 'var(--text-primary)' }}>{s.batch || '—'}</div>
                          <div style={{ color: 'var(--text-muted)', fontSize: '11.5px' }}>
                            {getStudentEnrollments(s).length > 0
                              ? `${getStudentEnrollments(s).length} event(s)`
                              : (s.competition || '—')}
                          </div>
                        </td>
                        <td>
                          <button
                            type="button" onClick={() => handleToggleStatus(s)}
                            title="Click to toggle Active/Inactive" style={{
                              border: 'none', background: 'var(--bg-input)', color: statusColor,
                              fontSize: '11.5px', fontWeight: 500, padding: '4px 9px', borderRadius: '6px', cursor: 'pointer',
                            }}
                          >
                            {s.status || 'Active'}
                          </button>
                        </td>
                        <td style={{ fontFamily: 'var(--font-mono)', fontSize: '12.5px', fontWeight: 500, color: Number(s.wpm) > 0 ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                          {Number(s.wpm) > 0 ? `${s.wpm} WPM` : 'Not attempted'}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: '6px', position: 'relative' }}>
                            <button type="button" onClick={() => setViewingStudent(s)} className="btn btn-secondary btn-sm" style={{ padding: '6px' }} title="View"><FiEye size={13} /></button>
                            <button
                              type="button" onClick={() => {
                                setEditingStudent(s);
                                setFormState({
                                  name: s.name || '',
                                  studentId: s.studentId || '',
                                  email: s.email || '',
                                  phone: s.phone || '',
                                  competition: s.competition || '',
                                  batch: s.batch || '',
                                  status: s.status || 'Active',
                                  password: '' });
                                setShowAddModal(true);
                              }}
                              className="btn btn-secondary btn-sm" style={{ padding: '6px' }}
                              title="Edit" >
                              <FiEdit2 size={13} />
                            </button>
                            <button type="button" onClick={() => setOpenMenuId(openMenuId === s.id ? null : s.id)} className="btn btn-secondary btn-sm" style={{ padding: '6px' }} title="More">
                              <FiMoreVertical size={13} />
                            </button>
                            {openMenuId === s.id && (
                              <div style={{
                                position: 'absolute', right: 0, top: '34px', zIndex: 60, width: '170px',
                                ...cardStyle, padding: '6px', boxShadow: 'var(--shadow-lg)', textAlign: 'left',
                              }}>
                                <button
                                  type="button" onClick={() => { navigate('/admin/analytics'); setOpenMenuId(null); }}
                                  style={{ width: '100%', padding: '8px 10px', border: 'none', background: 'none', color: 'var(--text-primary)', fontSize: '12.5px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', borderRadius: '6px' }}
                                >
                                  <FiBarChart2 size={13} /> Analytics
                                </button>
                                <button
                                  type="button" onClick={() => { handleDeleteStudent(s); setOpenMenuId(null); }}
                                  style={{ width: '100%', padding: '8px 10px', border: 'none', background: 'none', color: 'var(--accent-danger)', fontSize: '12.5px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', borderRadius: '6px' }}
                                >
                                  <FiTrash2 size={13} /> Remove Student
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Real Pagination */}
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            marginTop: '16px', paddingTop: '14px', borderTop: '1px solid var(--bg-glass-border)',
            flexWrap: 'wrap', gap: '10px', fontSize: '12.5px', color: 'var(--text-secondary)',
          }}>
            <div>
              {filteredStudents.length === 0
                ? 'Showing 0 students' : `Showing ${(safePage - 1) * PAGE_SIZE + 1}–${Math.min(safePage * PAGE_SIZE, filteredStudents.length)} of ${filteredStudents.length}`}
            </div>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              <button
                type="button" disabled={safePage <= 1}
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                className="btn btn-secondary btn-sm" style={{ padding: '6px 8px', opacity: safePage <= 1 ? 0.45 : 1 }}
              >
                <FiChevronLeft size={14} />
              </button>
              <span style={{ fontWeight: 500, color: 'var(--text-primary)', padding: '0 6px' }}>
                {safePage} / {totalPages}
              </span>
              <button
                type="button" disabled={safePage >= totalPages}
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                className="btn btn-secondary btn-sm" style={{ padding: '6px 8px', opacity: safePage >= totalPages ? 0.45 : 1 }}
              >
                <FiChevronRight size={14} />
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT SIDEBAR: Real Analytics */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Status Overview */}
          <div style={{ ...cardStyle, padding: '20px' }}>
            <h3 style={{ fontSize: '15px', fontWeight: 600, margin: '0 0 14px', color: 'var(--text-primary)' }}>Status Overview</h3>
            {kpiMetrics.totalEnrolled === 0 ? (
              <div style={{ padding: '28px 12px', textAlign: 'center', fontSize: '13px', color: 'var(--text-muted)' }}>
                No data available
              </div>
            ) : (
              <>
                <div style={{ position: 'relative', width: '146px', height: '146px', margin: '0 auto 14px' }}>
                  <Doughnut data={donutData} options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } }} />
                  <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                    <span style={{ fontSize: '20px', fontWeight: 600, color: 'var(--text-primary)', lineHeight: 1 }}>{kpiMetrics.totalEnrolled}</span>
                    <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>Total</span>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12.5px' }}>
                  {[
                    { label: 'Active', count: kpiMetrics.activeStudents, color: '#059669' },
                    { label: 'Completed', count: kpiMetrics.completedStudents, color: '#2563eb' },
                    { label: 'Pending / Reg.', count: kpiMetrics.pendingStudents, color: '#d97706' },
                    { label: 'Inactive', count: kpiMetrics.inactiveStudents, color: '#64748b' },
                  ].map((row, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', color: 'var(--text-secondary)' }}>
                        <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: row.color }} /> {row.label}
                      </span>
                      <strong style={{ color: 'var(--text-primary)' }}>{row.count}</strong>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Real Competition Breakdown */}
          <div style={{ ...cardStyle, padding: '20px' }}>
            <h3 style={{ fontSize: '15px', fontWeight: 600, margin: '0 0 14px', color: 'var(--text-primary)' }}>By Competition</h3>
            {competitionBreakdown.length === 0 ? (
              <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>No registrations available.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {competitionBreakdown.map((item, i) => (
                  <div key={i}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '4px', gap: '8px' }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
                      <span style={{ fontFamily: 'var(--font-mono)', flexShrink: 0 }}>{item.count}</span>
                    </div>
                    <div style={{ height: '6px', background: 'var(--bg-input)', borderRadius: '999px', overflow: 'hidden' }}>
                      <div style={{ width: `${item.pct}%`, height: '100%', background: 'var(--accent-primary)', borderRadius: '999px' }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Quick Actions */}
          <div style={{ ...cardStyle, padding: '20px' }}>
            <h3 style={{ fontSize: '15px', fontWeight: 600, margin: '0 0 12px', color: 'var(--text-primary)' }}>Quick Actions</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
              <button type="button" onClick={openCreateModal} className="btn btn-secondary btn-sm" style={{ justifyContent: 'center' }}><FiUserPlus size={13} /> Add</button>
              <button type="button" onClick={() => setShowImportModal(true)} className="btn btn-secondary btn-sm" style={{ justifyContent: 'center' }}><FiDownload size={13} /> Import</button>
              <button type="button" onClick={() => navigate('/admin/batches')} className="btn btn-secondary btn-sm" style={{ justifyContent: 'center' }}><FiPackage size={13} /> Batches</button>
              <button type="button" onClick={() => navigate('/admin/analytics')} className="btn btn-secondary btn-sm" style={{ justifyContent: 'center' }}><FiBarChart2 size={13} /> Analytics</button>
            </div>
          </div>

          {/* Real Recent Activity */}
          <div style={{ ...cardStyle, padding: '20px' }}>
            <h3 style={{ fontSize: '15px', fontWeight: 600, margin: '0 0 12px', color: 'var(--text-primary)' }}>Recent Students</h3>
            {recentStudents.length === 0 ? (
              <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>No activity yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {recentStudents.map(s => (
                  <button
                    key={s.id}
                    type="button" onClick={() => setViewingStudent(s)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: '10px', textAlign: 'left',
                      padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--bg-glass-border)',
                      background: 'var(--bg-input)', color: 'var(--text-primary)', cursor: 'pointer',
                    }}
                  >
                    <span style={{
                      width: '28px', height: '28px', borderRadius: '50%', flexShrink: 0,
                      background: 'var(--bg-secondary)', color: 'var(--accent-primary)',
                      fontSize: '12px', fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      {(s.name || 'S')[0].toUpperCase()}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '12.5px', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{s.studentId || s.id} • {s.status}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <style>{` @media (max-width: 980px) {
          .student-mgr-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>

      {/* ADD / EDIT MODAL */}
      {isAddModalOpen && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(15,23,42,0.62)', backdropFilter: 'blur(4px)', display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '20px' }}
          onClick={closeAddModal}
        >
          <div onClick={e => e.stopPropagation()} style={{ maxWidth: '540px', width: '100%', maxHeight: '90vh', overflowY: 'auto', ...cardStyle, padding: 0, boxShadow: 'var(--shadow-lg)' }}>
            <div style={{ padding: '18px 22px', borderBottom: '1px solid var(--bg-glass-border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: '17px', fontWeight: 600, margin: 0, color: 'var(--text-primary)' }}>
                {editingStudent ? 'Edit Student' : 'Add New Student'}
              </h3>
              <button type="button" onClick={closeAddModal} className="btn btn-secondary btn-sm" style={{ padding: '6px' }}><FiX size={15} /></button>
            </div>
            <form onSubmit={handleSaveStudent} style={{ padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>Full Name *</label>
                <input type="text" required value={formState.name} onChange={e => setFormState({ ...formState, name: e.target.value })} placeholder="e.g. Aman Verma" style={inputStyle} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>Email</label>
                  <input type="email" value={formState.email} onChange={e => setFormState({ ...formState, email: e.target.value })} placeholder="student@gmail.com" style={inputStyle} />
                </div>
                <div>
                  <label style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>Phone</label>
                  <input type="tel" value={formState.phone} onChange={e => setFormState({ ...formState, phone: e.target.value })} placeholder="9876543210" style={inputStyle} />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>Student ID (auto if blank)</label>
                  <input type="text" value={formState.studentId} onChange={e => setFormState({ ...formState, studentId: e.target.value })} placeholder="e.g. STU2408001" style={{ ...inputStyle, fontFamily: 'var(--font-mono)' }} />
                </div>
                <div>
                  <label style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>Status</label>
                  <select value={formState.status} onChange={e => setFormState({ ...formState, status: e.target.value })} style={inputStyle}>
                    <option value="Active">Active</option>
                    <option value="Registered">Registered</option>
                    <option value="Pending">Pending</option>
                    <option value="Completed">Completed</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>Batch</label>
                  <select value={formState.batch} onChange={e => setFormState({ ...formState, batch: e.target.value })} style={inputStyle}>
                    {batchOptions.map(b => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>Competition</label>
                  <select value={formState.competition} onChange={e => setFormState({ ...formState, competition: e.target.value })} style={inputStyle}>
                    <option value="">None / General</option>
                    {competitionOptions.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>
                  {editingStudent ? 'New Password (leave blank to keep unchanged)' : 'Login Password *'}
                </label>
                <input type="password" required={!editingStudent} value={formState.password} onChange={e => setFormState({ ...formState, password: e.target.value })} placeholder="Password for student login" style={inputStyle} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', paddingTop: '12px', borderTop: '1px solid var(--bg-glass-border)' }}>
                <button type="button" onClick={closeAddModal} className="btn btn-secondary">Cancel</button>
                <button type="submit" disabled={saving} className="btn btn-primary">{saving ? 'Saving...' : editingStudent ? 'Update Student' : 'Create Student'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* VIEW DRAWER */}
      {viewingStudent && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(15,23,42,0.58)', backdropFilter: 'blur(4px)', display: 'flex', justifyContent: 'flex-end' }}
          onClick={() => setViewingStudent(null)}
        >
          <div onClick={e => e.stopPropagation()} style={{ maxWidth: '420px', width: '100%', height: '100%', overflowY: 'auto', background: 'var(--bg-secondary)', borderLeft: '1px solid var(--bg-glass-border)', padding: '26px 22px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 style={{ fontSize: '18px', fontWeight: 600, color: 'var(--text-primary)', margin: 0 }}>{viewingStudent.name}</h2>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px', fontFamily: 'var(--font-mono)' }}>
                  {viewingStudent.studentId || viewingStudent.id} • {viewingStudent.status}
                </div>
              </div>
              <button type="button" onClick={() => setViewingStudent(null)} className="btn btn-secondary btn-sm" style={{ padding: '6px' }}><FiX size={16} /></button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div style={{ padding: '14px', borderRadius: '10px', background: 'var(--bg-input)', border: '1px solid var(--bg-glass-border)' }}>
                <div style={{ fontSize: '11px', fontWeight: 500, color: 'var(--text-muted)' }}>SPEED</div>
                <div style={{ fontSize: '18px', fontWeight: 600, color: Number(viewingStudent.wpm) > 0 ? 'var(--accent-primary)' : 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                  {Number(viewingStudent.wpm) > 0 ? `${viewingStudent.wpm} WPM` : 'Not attempted'}
                </div>
              </div>
              <div style={{ padding: '14px', borderRadius: '10px', background: 'var(--bg-input)', border: '1px solid var(--bg-glass-border)' }}>
                <div style={{ fontSize: '11px', fontWeight: 500, color: 'var(--text-muted)' }}>ACCURACY</div>
                <div style={{ fontSize: '18px', fontWeight: 600, color: Number(viewingStudent.wpm) > 0 ? 'var(--accent-success)' : 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                  {Number(viewingStudent.wpm) > 0 && viewingStudent.accuracy !== null && viewingStudent.accuracy !== undefined ? `${viewingStudent.accuracy}%` : 'Not attempted'}
                </div>
              </div>
            </div>
            <div style={{ padding: '16px', borderRadius: '10px', background: 'var(--bg-input)', border: '1px solid var(--bg-glass-border)', display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px' }}>
              <div><span style={{ color: 'var(--text-muted)', fontSize: '11px', fontWeight: 500 }}>EMAIL</span><div style={{ fontWeight: 600 }}>{viewingStudent.email || '—'}</div></div>
              <div><span style={{ color: 'var(--text-muted)', fontSize: '11px', fontWeight: 500 }}>PHONE</span><div style={{ fontWeight: 600 }}>{viewingStudent.phone || '—'}</div></div>
              <div><span style={{ color: 'var(--text-muted)', fontSize: '11px', fontWeight: 500 }}>BATCH</span><div style={{ fontWeight: 600 }}>{viewingStudent.batch || '—'}</div></div>
              <div><span style={{ color: 'var(--text-muted)', fontSize: '11px', fontWeight: 500 }}>COMPETITION</span><div style={{ fontWeight: 600 }}>{viewingStudent.competition || '—'}</div></div>
              <div><span style={{ color: 'var(--text-muted)', fontSize: '11px', fontWeight: 500 }}>JOINED</span><div style={{ fontWeight: 600 }}>{viewingStudent.joinedDate || '—'}</div></div>
            </div>
            <div style={{ display: 'flex', gap: '8px', marginTop: 'auto' }}>
              <button type="button" onClick={() => handleToggleStatus(viewingStudent)} className="btn btn-secondary" style={{ flex: 1, justifyContent: 'center' }}> Mark {viewingStudent.status === 'Active' ? 'Inactive' : 'Active'}
              </button>
              <button type="button" onClick={() => setViewingStudent(null)} className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* REAL CSV IMPORT MODAL */}
      {isImportModalOpen && (
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(15,23,42,0.62)', backdropFilter: 'blur(4px)', display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '20px' }}
          onClick={() => !importing && closeImportModal()}
        >
          <div onClick={e => e.stopPropagation()} style={{ maxWidth: '460px', width: '100%', ...cardStyle, padding: '22px', boxShadow: 'var(--shadow-lg)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ fontSize: '17px', fontWeight: 600, margin: 0, color: 'var(--text-primary)' }}>Import Students CSV</h3>
              <button type="button" onClick={closeImportModal} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}><FiX size={17} /></button>
            </div>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '0 0 14px', lineHeight: 1.5 }}> Upload a UTF-8 CSV with columns: <strong>Name, Email, Phone, EnrollmentID, Batch, Competition, Password</strong>. If Password is empty, default is <code>Student@123</code>.
            </p>
            <input
              ref={csvInputRef}
              type="file" accept=".csv,text/csv" onChange={e => setImportFile(e.target.files?.[0] || null)}
              style={{ ...inputStyle, paddingTop: '9px', marginBottom: '16px' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button type="button" onClick={() => setShowImportModal(false)} className="btn btn-secondary" disabled={importing}>Cancel</button>
              <button type="button" onClick={handleProcessCsvImport} className="btn btn-primary" disabled={importing || !importFile}>
                {importing ? 'Importing...' : 'Upload & Import'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
