import { lazy, Suspense, useState, useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { db } from './lib/firebase';
import { useAuth } from './context/AuthContext';
import { useSuperAdmin } from './context/SuperAdminContext';
import Navbar from './components/Navbar';
import ScrollToTop from './components/ScrollToTop';
import Landing from './pages/Landing';
const Login = lazy(() => import('./pages/Login'));
const Compete = lazy(() => import('./pages/Compete'));
const Leaderboard = lazy(() => import('./pages/Leaderboard'));
const Profile = lazy(() => import('./pages/Profile'));
const Compare = lazy(() => import('./pages/Compare'));
const Results = lazy(() => import('./pages/Results'));
const Practice = lazy(() => import('./pages/Practice'));
const Playground = lazy(() => import('./pages/Playground'));
const LiveViewer = lazy(() => import('./pages/LiveViewer'));
const LiveDashboard = lazy(() => import('./pages/LiveDashboard'));
const Winners = lazy(() => import('./pages/Winners'));
const AboutDeveloper = lazy(() => import('./pages/AboutDeveloper'));
const Enroll = lazy(() => import('./pages/Enroll'));
const UpcomingEvents = lazy(() => import('./pages/UpcomingEvents'));
const PaymentPage = lazy(() => import('./pages/PaymentPage'));
const AdminDashboard = lazy(() => import('./pages/admin/Dashboard'));
const CompetitionsList = lazy(() => import('./pages/admin/CompetitionsList'));
const AdminCreate = lazy(() => import('./pages/admin/CreateCompetition'));
const AdminManage = lazy(() => import('./pages/admin/ManageCompetition'));
const AdminPerformance = lazy(() => import('./pages/admin/Performance'));
const AdminDisputes = lazy(() => import('./pages/admin/Disputes'));
const StudentManager = lazy(() => import('./pages/admin/StudentManager'));
const PlaygroundControl = lazy(() => import('./pages/admin/PlaygroundControl'));
const BatchManager = lazy(() => import('./pages/admin/BatchManager'));
const EnrollmentManager = lazy(() => import('./pages/admin/EnrollmentManager'));
const BatchHistory = lazy(() => import('./pages/admin/BatchHistory'));
const SessionHistory = lazy(() => import('./pages/admin/SessionHistory'));
const Analytics = lazy(() => import('./pages/admin/Analytics'));
const AdminProfile = lazy(() => import('./pages/admin/AdminProfile'));
const SystemHealth = lazy(() => import('./pages/admin/SystemHealth'));
const EventManager = lazy(() => import('./pages/admin/EventManager'));
const EventAnalytics = lazy(() => import('./pages/admin/EventAnalytics'));
const SuperAdminLogin = lazy(() => import('./pages/admin/SuperAdminLogin'));
const SuperAdminDashboard = lazy(() => import('./pages/admin/SuperAdminDashboard'));
import { StudentAuthProvider, useStudentAuth } from './context/StudentAuthContext';
const StudentDashboard = lazy(() => import('./pages/student/StudentDashboard'));
const PracticeHistory = lazy(() => import('./pages/student/PracticeHistory'));
const CompetitionHistory = lazy(() => import('./pages/student/CompetitionHistory'));
const StudentAnalytics = lazy(() => import('./pages/student/StudentAnalytics'));
const StudentAchievements = lazy(() => import('./pages/student/StudentAchievements'));
const StudentProfile = lazy(() => import('./pages/student/StudentProfile'));
const PrizeCalculator = lazy(() => import('./pages/admin/PrizeCalculator'));
const AuditLogs = lazy(() => import('./pages/admin/AuditLogs'));
const CompetitionReports = lazy(() => import('./pages/admin/CompetitionReports'));
const FinanceManager = lazy(() => import('./pages/admin/FinanceManager'));
const WinnerManager = lazy(() => import('./pages/admin/WinnerManager'));
const SmartGroups = lazy(() => import('./pages/admin/SmartGroups'));
const SmartGroupDetail = lazy(() => import('./pages/admin/SmartGroupDetail'));
const Tournaments = lazy(() => import('./pages/admin/Tournaments'));
const StudentTournaments = lazy(() => import('./pages/student/StudentTournaments'));
const TournamentDisplay = lazy(() => import('./pages/TournamentDisplay'));
const CompetitionDetail = lazy(() => import('./pages/admin/CompetitionDetail'));
const PublicCertificateVerification = lazy(() => import('./pages/PublicCertificateVerification'));
const DownloadApp = lazy(() => import('./pages/DownloadApp'));
import MaintenancePage from './pages/MaintenancePage';
import ConfirmDialogHost from './components/ConfirmDialog';
import PWABanner from './components/PWABanner';
const AdminLayout = lazy(() => import('./components/admin/AdminLayout'));

function AdminRoute({ children }) {
  const { user, isAdmin, loading } = useAuth();
  const { student } = useStudentAuth();
  if (loading) return <div className="page-container" style={{ textAlign: 'center', paddingTop: '100px' }}><div className="timer">Loading...</div></div>;
  // Never expose /admin while a student session is active in the browser.
  if (student) return <Navigate to="/student/dashboard" replace />;
  if (!user || !isAdmin()) return <Navigate to="/login" />;
  return <AdminLayout>{children}</AdminLayout>;
}

function AdminLoginRoute() {
  const { user, isAdmin } = useAuth();
  const { student } = useStudentAuth();
  if (student) return <Navigate to="/student/dashboard" replace />;
  return user && isAdmin() ? <Navigate to="/admin" /> : <Login />;
}

function SuperAdminRoute({ children }) {
  const { isSuperAdmin, loading } = useSuperAdmin();
  if (loading) return <div className="page-container" style={{ textAlign: 'center', paddingTop: '100px' }}><div className="timer">Loading...</div></div>;
  if (!isSuperAdmin) return <Navigate to="/SU" />;
  return children;
}

export default function App() {
  const { user, isAdmin } = useAuth();
  const { isSuperAdmin } = useSuperAdmin();
  const location = useLocation();
  const [maintenance, setMaintenance] = useState({ enabled: false, message: '' });
  const isAdminPath = location.pathname === '/admin' || location.pathname.startsWith('/admin/');

  // Check maintenance mode safely without holding an unnecessary global watch stream
  useEffect(() => {
    let active = true;
    getDoc(doc(db, 'appConfig', 'maintenance'))
      .then((snap) => {
        if (active && snap.exists()) {
          setMaintenance(snap.data());
        }
      })
      .catch(() => {
        // Gracefully ignore maintenance read errors
      });
    return () => { active = false; };
  }, []);

  // Show maintenance page for non-superadmin users
  if (maintenance.enabled && (!user || !isAdmin()) && !isSuperAdmin) {
    return <MaintenancePage message={maintenance.message} />;
  }

  return (
    <StudentAuthProvider>
      <ScrollToTop />
      <ConfirmDialogHost />
      <PWABanner />
      {!isAdminPath && <Navbar />}
      <Suspense fallback={<div role="status" className="page-container">Loading…</div>}><Routes>
        {/* Public routes */}
        <Route path="/" element={<Landing />} />
        <Route path="/practice" element={<Practice />} />
        <Route path="/playground" element={<Playground />} />
        <Route path="/live" element={<LiveViewer />} />
        <Route path="/live/:compId" element={<LiveViewer />} />
        <Route path="/live/dashboard" element={<LiveDashboard />} />
        <Route path="/leaderboard" element={<Leaderboard />} />
        <Route path="/leaderboard/:compId" element={<Leaderboard />} />
        <Route path="/results/:compId" element={<Results />} />
        <Route path="/competition/:compId/results" element={<Results />} />
        <Route path="/compare" element={<Compare />} />
        <Route path="/winners" element={<Winners />} />
        <Route path="/verify/:certificateId" element={<PublicCertificateVerification />} />
        <Route path="/download" element={<DownloadApp />} />
        <Route path="/about-developer" element={<AboutDeveloper />} />
        <Route path="/about" element={<AboutDeveloper />} />
        <Route path="/enroll" element={<Enroll />} />
        <Route path="/events" element={<UpcomingEvents />} />
        <Route path="/tournaments/:tournamentId/display" element={<TournamentDisplay />} />
        <Route path="/payment/:eventId" element={<PaymentPage />} />

        {/* Student Portal Routes */}
        <Route path="/student/dashboard" element={<StudentDashboard />} />
        <Route path="/student/practice-history" element={<PracticeHistory />} />
        <Route path="/student/competition-history" element={<CompetitionHistory />} />
        <Route path="/student/analytics" element={<StudentAnalytics />} />
        <Route path="/student/achievements" element={<StudentAchievements />} />
        <Route path="/student/tournaments" element={<StudentTournaments />} />
        <Route path="/student/profile" element={<StudentProfile />} />

        {/* Admin auth */}
        <Route path="/login" element={<AdminLoginRoute />} />
        <Route path="/register" element={<Navigate to="/login" replace />} />

        {/* Protected routes */}
        <Route path="/compete/:compId" element={<Compete />} />
        <Route path="/profile" element={user ? <Profile /> : <Navigate to="/login" />} />

        {/* Admin Routes */}
        <Route path="/admin" element={<AdminRoute><AdminDashboard /></AdminRoute>} />
        <Route path="/admin/competitions" element={<AdminRoute><CompetitionsList /></AdminRoute>} />
        <Route path="/admin/create" element={<AdminRoute><AdminCreate /></AdminRoute>} />
        <Route path="/admin/manage/:compId" element={<AdminRoute><AdminManage /></AdminRoute>} />
        <Route path="/admin/competition/:compId" element={<AdminRoute><CompetitionDetail /></AdminRoute>} />
        <Route path="/admin/performance/:compId" element={<AdminRoute><AdminPerformance /></AdminRoute>} />
        <Route path="/admin/disputes/:compId" element={<AdminRoute><AdminDisputes /></AdminRoute>} />
        <Route path="/admin/students" element={<AdminRoute><StudentManager /></AdminRoute>} />
        <Route path="/admin/playground" element={<AdminRoute><PlaygroundControl /></AdminRoute>} />
        <Route path="/admin/batches" element={<AdminRoute><BatchManager /></AdminRoute>} />
        <Route path="/admin/enrollments" element={<AdminRoute><EnrollmentManager /></AdminRoute>} />
        <Route path="/admin/batch-history" element={<AdminRoute><BatchHistory /></AdminRoute>} />
        <Route path="/admin/session-history" element={<AdminRoute><SessionHistory /></AdminRoute>} />
        <Route path="/admin/analytics" element={<AdminRoute><Analytics /></AdminRoute>} />
        <Route path="/admin/profile" element={<AdminRoute><AdminProfile /></AdminRoute>} />
        <Route path="/admin/system-health" element={<AdminRoute><SystemHealth /></AdminRoute>} />
        <Route path="/admin/events" element={<AdminRoute><EventManager /></AdminRoute>} />
        <Route path="/admin/event-analytics/:eventId" element={<AdminRoute><EventAnalytics /></AdminRoute>} />
        <Route path="/admin/prize-calculator" element={<AdminRoute><PrizeCalculator /></AdminRoute>} />
        <Route path="/admin/prize-calculator/:compId" element={<AdminRoute><PrizeCalculator /></AdminRoute>} />
        <Route path="/admin/winners" element={<AdminRoute><WinnerManager /></AdminRoute>} />
        <Route path="/admin/smart-groups" element={<AdminRoute><SmartGroups /></AdminRoute>} />
        <Route path="/admin/smart-groups/:groupId" element={<AdminRoute><SmartGroupDetail /></AdminRoute>} />
        <Route path="/admin/tournaments" element={<AdminRoute><Tournaments /></AdminRoute>} />
        <Route path="/admin/audit-logs" element={<AdminRoute><AuditLogs /></AdminRoute>} />
        <Route path="/admin/competition-reports" element={<AdminRoute><CompetitionReports /></AdminRoute>} />
        <Route path="/admin/finance" element={<AdminRoute><FinanceManager /></AdminRoute>} />

        {/* Super Admin (Supabase Auth) */}
        <Route path="/SU" element={<SuperAdminLogin />} />
        <Route path="/SU/dashboard" element={<SuperAdminRoute><SuperAdminDashboard /></SuperAdminRoute>} />
      </Routes></Suspense>
    </StudentAuthProvider>
  );
}
