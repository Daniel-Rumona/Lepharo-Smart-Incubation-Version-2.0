// ───────────────────────────────────────────────────────────
// Core Libraries
// ───────────────────────────────────────────────────────────
import {
    BrowserRouter,
    Route,
    Routes,
    Outlet,
    useParams,
    useNavigate,
    useLocation,
    Navigate,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Suspense, lazy, useEffect } from "react";

// ───────────────────────────────────────────────────────────
// Refine Core & Utilities
// ───────────────────────────────────────────────────────────
import { Refine, Authenticated } from "@refinedev/core";
import routerProvider, {
    CatchAllNavigate,
    UnsavedChangesNotifier,
} from "@refinedev/react-router-v6";
import { Helmet } from "react-helmet";
import { useNotificationProvider } from "@refinedev/antd";
import { DevtoolsProvider } from "@refinedev/devtools";

// ───────────────────────────────────────────────────────────
// Ant Design
// ───────────────────────────────────────────────────────────
import { ConfigProvider, App as AntdApp } from "antd";
import { FriendlyMessages, installStaticFriendlyMessages } from "@/components/shared/FriendlyMessages";

installStaticFriendlyMessages();
import "@refinedev/antd/dist/reset.css";
import "@/styles/modal-footer.css";
import "@/styles/buttons.css";
import "@/styles/segmented.css";
import "@/styles/mobile-sheet.css";
import "@/styles/pagination.css";
import "@/styles/modal-backdrop.css";
import "@/styles/date-picker.css";
// Loaded last so its html[data-theme="dark"] rules win over the light defaults
// the stylesheets above establish.
import "@/styles/dark-mode.css";
// Ocean/Violet accent deltas — after dark-mode.css so Blue's baseline tokens
// exist before anything overrides them.
import "@/styles/accent-themes.css";
import "@/styles/scrollbars.css";

// ───────────────────────────────────────────────────────────
// App Providers
// ───────────────────────────────────────────────────────────
import { authProvider } from "@/providers";
import { GuideProvider } from "@/components/guide-me";
import { useColorMode } from "@/contexts/ThemeContext";
import { getAntdTheme } from "@/config/antdTheme";
import AntdTokenVariables from "@/components/shared/AntdTokenVariables";

// ───────────────────────────────────────────────────────────
// Layout
// ───────────────────────────────────────────────────────────
import { CustomLayout } from "@/components/layout";
import { RouteFallback } from "@/components/layout/RouteFallback";
import { PageSkeleton } from "@/components/shared/PageSkeleton";
import ApplicantLayout from "./components/ApplicantLayout";
import { useIdentity } from "@/contexts/IdentityContext";

// ───────────────────────────────────────────────────────────
// Public / Auth Routes
// ───────────────────────────────────────────────────────────

// ───────────────────────────────────────────────────────────
// Admin / System Routes
// ───────────────────────────────────────────────────────────

// ───────────────────────────────────────────────────────────
// Director Routes
// ───────────────────────────────────────────────────────────

// ───────────────────────────────────────────────────────────
// Funder Routes
// ───────────────────────────────────────────────────────────

// ───────────────────────────────────────────────────────────
// Incubatee and applicant routes
// ───────────────────────────────────────────────────────────

// ───────────────────────────────────────────────────────────
// Coordinator Routes
// ───────────────────────────────────────────────────────────

// ───────────────────────────────────────────────────────────
// Operations Routes
// ───────────────────────────────────────────────────────────
import ConfirmedInterventionsView from "./routes/operations/plan/confirmed";

// ───────────────────────────────────────────────────────────
// Project Admin / Center Coordinator Routes
// ───────────────────────────────────────────────────────────

// ───────────────────────────────────────────────────────────
// Project Manager Routes
// ───────────────────────────────────────────────────────────

// ───────────────────────────────────────────────────────────
// Receptionist Routes
// ───────────────────────────────────────────────────────────

// ───────────────────────────────────────────────────────────
// Shared / Generic Routes
// ───────────────────────────────────────────────────────────
import { ChatSessionProvider } from "@/routes/chat/ChatSessionContext";

// ───────────────────────────────────────────────────────────
// Reporting / Analytics Widgets
// ───────────────────────────────────────────────────────────

// ───────────────────────────────────────────────────────────
// Hooks / Context / External
// ───────────────────────────────────────────────────────────
import { AuthSessionTracker } from "./components/AuthSessionTracker";
import { UsageTracker } from "./components/UsageTracker";
import { LoginPromptProvider } from "./contexts/LoginPromptContext";
import { UpdatePrompt } from "@/components/pwa/UpdatePrompt";
import { OfflineIndicator } from "@/components/pwa/OfflineIndicator";
import { IdleSignOut } from "@/components/auth/IdleSignOut";
// Prompts that sit over every page but apply to some roles only (each one decides
// for itself and releases its gate in LoginPromptContext when it does not apply).
// Loaded as their own chunks, in parallel, instead of inside the start-up bundle.
const MandatoryDailyClockIn = lazy(() => import("./components/attendance/MandatoryDailyClockIn"));
const MandatoryMeetingCoverage = lazy(() => import("./components/appointments/MandatoryMeetingCoverage"));
const InvoiceRequestPrompt = lazy(() => import("./components/shared/InvoiceRequestPrompt"));
const WhatsNewModal = lazy(() =>
    import("./components/shared/WhatsNewModal").then((module) => ({ default: module.WhatsNewModal }))
);

// ───────────────────────────────────────────────────────────
// Route components, loaded on demand
// ───────────────────────────────────────────────────────────
// Every screen used to be imported eagerly, which put the whole application into
// a single ~11 MB chunk that every user downloaded and parsed before seeing
// anything. These load only when their route is visited. Anything that renders
// on every page -- providers, layouts, the always-mounted components -- stays
// eagerly imported above.
const AdminDashboard = lazy(() => import("./routes/admin/dashboard"));
const AdminEmailMonitor = lazy(() => import("./routes/admin/email"));
const AdminUsageStatistics = lazy(() => import("./routes/admin/usage"));
const AdminStorage = lazy(() => import("./routes/admin/storage"));
const AdminLeaveManagement = lazy(() => import("./routes/operations/hr/leave"));
const AllocatedInterventions = lazy(() => import("@/routes/shared/allocated"));
const CheckBacks = lazy(() => import("@/routes/shared/check-backs"));
const ApplicantInquiriesPage = lazy(() => import("./routes/applicant/inquiries"));
const ApplicantInquirySubmission = lazy(() => import("./routes/applicant/submit-inquiry"));
const ApplicantLandingPage = lazy(() => import("./routes/applicant"));
const ApplicantProfileForm = lazy(() => import("./routes/applicant/profile"));
const ApplicationTracker = lazy(() => import("./routes/applicant/tracker"));
const ApplicationsPage = lazy(() => import("./routes/applications"));
const MarketLinkagePage = lazy(() => import("./routes/market-linkage"));
const SmeOpportunitiesPage = lazy(() => import("./routes/incubatee/opportunities"));
const BeneficiariesOverview = lazy(() => import("./routes/directors/reports"));
const BranchManagement = lazy(() => import("@/components/branch-management/BranchManagement").then(m => ({ default: m.BranchManagement })));
const CenterCoordinatorDashboard = lazy(() => import("./routes/projectadmin"));
const CenterCoordinatorFollowUps = lazy(() => import("./routes/projectadmin/follow-ups"));
const Chat = lazy(() => import("@/routes/chat/chat"));
const ClockinPage = lazy(() => import("./routes/shared/timesheet/ClockInPage"));
const CollaborativeReportsModule = lazy(() => import("./routes/operations/reports/collaborative").then(m => ({ default: m.CollaborativeReportsModule })));
const ComplianceDocuments = lazy(() => import("./routes/incubatee/documents/compliance").then(m => ({ default: m.ComplianceDocuments })));
const ComplianceTrackingPage = lazy(() => import("./routes/shared/compliance"));
const ConsolidatedInvoicePacks = lazy(() => import("./routes/operations/inhouse/invoices"));
const ContactsList = lazy(() => import("@/routes/receptionist/contacts"));
const CoordinatorAnalytics = lazy(() => import("@/routes/coordinator/analytics").then(m => ({ default: m.CoordinatorAnalytics })));
const CoordinatorDashboard = lazy(() => import("@/routes/coordinator/CoordinatorDashboard").then(m => ({ default: m.CoordinatorDashboard })));
const CoordinatorMOVApprovals = lazy(() => import("./routes/projectadmin/movs"));
const CoordinatorMOVs = lazy(() => import("./routes/coordinator/movs"));
const CoordinatorPerformance = lazy(() => import("./routes/operations/coordinators/perfomance"));
const CoordinatorTasksAndAppointments = lazy(() => import("./components/tasks/CoordinatorTaskUpdate"));
const CoordinatorsPage = lazy(() => import("./routes/operations/coordinators").then(m => ({ default: m.CoordinatorsPage })));
const DashboardSwitcher = lazy(() => import("./routes/operations/dashboardSwitcher"));
const DataExportPage = lazy(() => import("./routes/data-export"));
const DataExportSettingsPage = lazy(() => import("./routes/admin/data-export-settings"));
const DiagnosticPlanBuilder = lazy(() => import("./routes/operations/plan/diagnostic"));
const DiagnosticPlanConfirmations = lazy(() => import("./routes/operations/plan"));
const DirectorDashboard = lazy(() => import("@/routes/directors/directorDashboard").then(m => ({ default: m.DirectorDashboard })));
const DirectorOnboardingPage = lazy(() => import("./routes/directors/onboarding").then(m => ({ default: m.DirectorOnboardingPage })));
const DocumentationHub = lazy(() => import("./routes/operations/documentation"));
const DocumentsHub = lazy(() => import("./routes/incubatee/documents/hub"));
const EditInquiry = lazy(() => import("@/routes/receptionist/inquiries/[id]/edit"));
const EmployeeLeave = lazy(() => import("./routes/shared/leave"));
const EmployeePerformancePage = lazy(() => import("./routes/operations/hr/performance"));
const EmployeesPage = lazy(() => import("./routes/operations/hr/employees"));
const FeatureGovernancePage = lazy(() => import("./routes/admin/features"));
const FeedbackWorkspace = lazy(() => import("@/routes/coordinator/feedback/FeedbackWorkspace").then(m => ({ default: m.FeedbackWorkspace })));
const FinancePayments = lazy(() => import("./routes/operations/inhouse/payments/FinancePayments"));
const FinanceReports = lazy(() => import("./routes/operations/inhouse/reports/FinanceReports"));
const FinanceRequests = lazy(() => import("./routes/operations/inhouse/requested/FinanceRequest"));
const FollowUpsList = lazy(() => import("@/routes/receptionist/follow-ups"));
const CoordinatorFollowUps = lazy(() => import("@/routes/coordinator/follow-ups"));
const FunderAnalytics = lazy(() => import("@/routes/funder/analytics/funderAnalytics"));
const FunderDashboard = lazy(() => import("@/routes/funder/funderDashboard"));
const GAPAnalysisDetailView = lazy(() => import("./routes/gap/view"));
const GAPAnalysisFormWrapper = lazy(() => import("./components/GAPAnalysisFormWrapper"));
const GAPAnalysisTable = lazy(() => import("./routes/gap"));
const GroupMovementTimeline = lazy(() => import("./routes/operations/groupHistory"));
const GroupProgressForm = lazy(() => import("./routes/incubatee/group"));
const ImpactAnalysisForm = lazy(() => import("./routes/operations/impact").then(m => ({ default: m.ImpactAnalysisForm })));
const IncubateeAnalytics = lazy(() => import("./routes/incubatee/analytics"));
const IncubateeDashboard = lazy(() => import("@/routes/incubatee").then(m => ({ default: m.IncubateeDashboard })));
const IncubateesOverview = lazy(() => import("./routes/funder/smes"));
const InquiriesList = lazy(() => import("@/routes/receptionist/inquiries"));
const InquiryDetailPage = lazy(() => import("@/routes/receptionist/inquiries/[id]"));
const InternalResourceRequestView = lazy(() => import("./routes/resources/internal"));
const InterventionDatabaseView = lazy(() => import("./routes/interventions"));
const VerifiedInterventions = lazy(() => import("./routes/interventions/VerifiedInterventions"));
const InterventionsAssignments = lazy(() => import("./routes/operations/assignments"));
const InterventionDigitalTwin = lazy(() => import("./routes/oversight/digital-twin"));
const InterventionsControlTower = lazy(() => import("./routes/oversight/interventions"));
const InterventionsManager = lazy(() => import("./routes/operations/interventions"));
const ImpactAnalyticsPage = lazy(() => import("./routes/impact"));
const InterventionsRequests = lazy(() => import("./routes/operations/requests"));
const InterventionsTrackingView = lazy(() => import("./routes/incubatee/interventions"));
const InvoicesView = lazy(() => import("./routes/operations/inhouse/verifications"));
const JobsManagementPage = lazy(() => import("./routes/coordinator/interventions/hse/JobManagement"));
const IncidentManagementPage = lazy(() => import("./routes/coordinator/interventions/hse/incidents"));
const KPIManager = lazy(() => import("./routes/kpis"));
const KPITrackerView = lazy(() => import("./routes/kpis/KPITrackerView"));
const LandingPage = lazy(() => import("./routes/landing"));
const LibraryPage = lazy(() => import("./routes/shared/library"));
const LoginPage = lazy(() => import("@/routes/login").then(m => ({ default: m.LoginPage })));
const MOAForm = lazy(() => import("./routes/incubatee/moa"));
const MOVApprovalsForm = lazy(() => import("./routes/operations/movs"));
const MeetingCheckInPage = lazy(() => import("./components/shared/AppointmentCheckIn"));
const MonitoringActivity = lazy(() => import("./routes/operations/monitoring/activity"));
const MonitoringMOVApprovals = lazy(() => import("./routes/operations/monitoring/movs"));
const MonthlyPerformanceForm = lazy(() => import("@/routes/incubatee/metrics").then(m => ({ default: m.MonthlyPerformanceForm })));
// /calendar and /interventions/appointments pick the page by department (ROM and M&E use the oversight calendar).
const CalendarRoute = lazy(() => import("./routes/shared/calendar/CalendarRoute").then(m => ({ default: m.CalendarRoute })));
const AppointmentsRoute = lazy(() => import("./routes/shared/calendar/CalendarRoute").then(m => ({ default: m.AppointmentsRoute })));
const NewInquiry = lazy(() => import("@/routes/receptionist/inquiries/new"));
const NotFoundPage = lazy(() => import("./routes/not-found"));
const OperationsInquiriesPage = lazy(() => import("./routes/operations/inquiries"));
const OperationsOnboardingDashboard = lazy(() => import("./routes/directors/operations"));
const ParticipantFormalRegistration = lazy(() => import("./routes/registration/onboarding"));
const ParticipantOnboardingForm = lazy(() => import("./routes/operations/participants/new/ParticipantOnboardingForm"));
const ParticipantsFinancialView = lazy(() => import("./routes/operations/finance").then(m => ({ default: m.ParticipantsFinancialView })));
const ProgramManager = lazy(() => import("./routes/programs"));
const ProjectAdminEditInquiryPage = lazy(() => import("./routes/projectadmin/inquiries/[id]/edit"));
const ProjectAdminInquiryDetailPage = lazy(() => import("./routes/projectadmin/inquiries/[id]"));
const ProjectAdminReports = lazy(() => import("./routes/projectadmin/reports"));
const FacilitiesManagementPage = lazy(() => import("./routes/projectadmin/facilities"));
const ProposalPipeline = lazy(() => import("./routes/shared/proposal-pipeline"));
const QualityObjectiveManagement = lazy(() => import("./components/quality-objectives/QualityObjectiveManagement").then(m => ({ default: m.QualityObjectiveManagement })));
const ReceptionistDashboardPage = lazy(() => import("@/routes/receptionist/dashboard"));
const ReceptionistReports = lazy(() => import("@/routes/receptionist/reports"));
const RegisterPage = lazy(() => import("@/routes/registration").then(m => ({ default: m.RegisterPage })));
const ReportSwitcher = lazy(() => import("./routes/operations/reports/reportsSwitcher"));
const ResetPasswordPage = lazy(() => import("./routes/reset-password"));
const ResourceRequestForm = lazy(() => import("./routes/incubatee/resources"));
const Resources = lazy(() => import("./routes/resources"));
const RespondSurvey = lazy(() => import("./components/surveys/response"));
const RoadmapFlow = lazy(() => import("./routes/incubatee/roadmap"));
const SMECoverageRegisterPage = lazy(() => import("./routes/operations/reports/monitoring/SMERiskRegister"));
const DigitalTwinPage = lazy(() => import("./routes/twin"));
const SMEOverview = lazy(() => import("./routes/shared/incubatees"));
const SmeFeedbackPage = lazy(() => import("./routes/incubatee/feedback"));
const StakeholderEngagementPage = lazy(() => import("./routes/operations/stakeholder"));
const StrategicDashboard = lazy(() => import("./routes/directors/strategic"));
const SuccessChallengesPage = lazy(() => import("./routes/operations/success-challenges"));
const SurveyBuilder = lazy(() => import("./components/surveys/index"));
const CourseBuilder = lazy(() => import("./components/courses/index"));
const CoursesRepository = lazy(() => import("./components/courses/repository"));
const LearnerCoursePage = lazy(() => import("./components/courses/CoursePlayer"));
const LearnerCatalog = lazy(() => import("./components/courses/LearnerCatalog"));
const AcademyRedirect = lazy(() => import("./components/courses/LearnerCatalog").then(module => ({ default: module.AcademyRedirect })));
const AddTraining = lazy(() => import("./components/trainings/AddTraining"));
const SmeDashboard = lazy(() => import("./components/trainings/SmeDashboard"));
const SmePlan = lazy(() => import("./components/trainings/SmePlan"));
const SmeSurveys = lazy(() => import("./components/trainings/SmeSurveys"));
const SmePeople = lazy(() => import("./components/trainings/SmePeople"));
const EnrollSme = lazy(() => import("./components/trainings/EnrollSme"));
const TrainingCertificates = lazy(() => import("./components/trainings/TrainingCertificates"));
const VerifyCertificatePage = lazy(() => import("./components/trainings/VerifyCertificatePage"));
const WitnessSignPage = lazy(() => import("./components/agreements/witness/WitnessSignPage"));
const SurveysDetailsPage = lazy(() => import("./components/surveys/SurveysDetails"));
const SurveysAccessGuard = lazy(() =>
    import("./components/surveys/SurveysAccess").then(m => ({ default: m.SurveysAccessGuard }))
);
const SystemSetupForm = lazy(() => import("./routes/system"));
const TasksModule = lazy(() => import("./components/tasks/TaskModule"));
const TrainingDashboard = lazy(() => import("@/components/dashboards/training"));
const TutorialsPage = lazy(() => import("./components/shared/TutorialsPage"));
const UserAppointments = lazy(() => import("./routes/incubatee/appointments"));
const UserManagement = lazy(() => import("./components/user-management").then(m => ({ default: m.UserManagement })));
const WelcomeWizard = lazy(() => import("./components/modals/WelcomeWizard"));
const WhatsAppConsentPage = lazy(() => import("./routes/incubatee/whatsapp-consent"));
const PlanReviewPage = lazy(() => import("./routes/incubatee/plan-review"));
const WellnessResponsesPage = lazy(() => import("./routes/coordinator/interventions/pdswellness"));



const SystemAdminOnlyRoute = () => {
    const { actor, loading } = useIdentity();
    if (loading) return <PageSkeleton variant="list" />;

    const role = String(actor?.role || "").toLowerCase();
    return role === "system_admin" ? (
        <Outlet />
    ) : (
        <Navigate to="/operations" replace />
    );
};

const queryClient = new QueryClient();

/** Deep link to one department's plan: open the plan view, and go back to the list on close. */
const ConfirmedInterventionsWrapper = () => {
    const { participantId, department } = useParams();
    const navigate = useNavigate();
    return (
        <ConfirmedInterventionsView
            open
            participantId={participantId as string}
            department={decodeURIComponent(department || "")}
            onClose={() => navigate("/plan")}
        />
    );
};

/**
 * A page that used to live in one role's area and is now shared. Old links
 * (stored notifications, sent emails, bookmarks) land on the same page, keeping
 * the rest of the path, the query and the hash.
 */
const MovedRoute = ({ to }: { to: string }) => {
    const { "*": rest = "" } = useParams();
    const { search, hash } = useLocation();
    return <Navigate to={`${to}${rest ? `/${rest}` : ""}${search}${hash}`} replace />;
};

const App = () => {
    const notificationProvider = useNotificationProvider();
    const { mode, accent } = useColorMode();

    // Highcharts colours are inline SVG attributes, so they need a real theme
    // rather than CSS. Applied here so every dashboard picks it up centrally.
    // Loaded on demand: a static import put the whole Highcharts library in the
    // startup bundle, though only chart pages (all lazily loaded) use it. The
    // import starts on first render, well before any chart page's code arrives,
    // and applyHighchartsTheme also restyles charts already on screen.
    useEffect(() => {
        let cancelled = false;
        void import("@/lib/highchartsTheme").then(({ applyHighchartsTheme }) => {
            if (!cancelled) applyHighchartsTheme(mode);
        });
        return () => {
            cancelled = true;
        };
    }, [mode]);

    // The static APIs — message.success(), Modal.confirm(), notification.open() —
    // render into their own root outside this tree, so they never see the
    // ConfigProvider below and would pop up light on a dark page. holderRender
    // gives that detached root the same theme. Around 160 files call these.
    useEffect(() => {
        ConfigProvider.config({
            holderRender: (children) => (
                <ConfigProvider theme={getAntdTheme(mode, accent)} modal={{ centered: true }}>{children}</ConfigProvider>
            ),
        });
    }, [mode, accent]);

    return (
        <>
            <QueryClientProvider client={queryClient}>
                <BrowserRouter>
                    {/* Every modal opens centred unless a page says otherwise. */}
                    <ConfigProvider theme={getAntdTheme(mode, accent)} modal={{ centered: true }}>
                        {/* Theme colours as CSS variables for plain stylesheets. */}
                        <AntdTokenVariables />
                        <AntdApp>
                            {/* Error and warning toasts in plain language (lib/friendlyError). */}
                            <FriendlyMessages>
                            <LoginPromptProvider>
                                <AuthSessionTracker />
                                <UsageTracker />
                                <Suspense fallback={null}>
                                    <MandatoryDailyClockIn />
                                    <MandatoryMeetingCoverage />
                                    {/* HODs: finance has asked for a MOV pack invoice */}
                                    <InvoiceRequestPrompt />
                                    <WhatsNewModal />
                                </Suspense>
                                <UpdatePrompt />
                                <OfflineIndicator />
                                <IdleSignOut />
                                <DevtoolsProvider>
                                    <Refine
                                        routerProvider={routerProvider}
                                        // No dataProvider: every screen reads Firestore directly.
                                        // Refine is used for routing, auth and notifications only.
                                        notificationProvider={notificationProvider}
                                        authProvider={authProvider}
                                        options={{
                                            syncWithLocation: true,
                                            warnWhenUnsavedChanges: true,
                                            useNewQueryKeys: true,
                                            title: {
                                                text: "Smart Incubation Platform",
                                                icon: null,
                                            },
                                        }}
                                    >
                                        <GuideProvider>
                                            {/* Outer boundary for routes that render outside a layout --
                                                login, landing, registration. Layout-wrapped routes hit the
                                                nearer boundary around each layout's <Outlet />, so their
                                                shell stays on screen while the chunk loads. */}
                                            <Suspense fallback={<RouteFallback />}>
                                                <Routes>
                                                    {/* Full screen, outside the app layout; the page itself admits staff, and SMEs to their own twin. */}
                                                    <Route
                                                        path="twin/:applicationId"
                                                        element={
                                                            <Authenticated key="digital-twin" fallback={<CatchAllNavigate to="/" />}>
                                                                <DigitalTwinPage />
                                                            </Authenticated>
                                                        }
                                                    />
                                                    <Route
                                                        element={
                                                            <Authenticated fallback={<CatchAllNavigate to="/" />}>
                                                                <ChatSessionProvider>
                                                                    <CustomLayout />
                                                                </ChatSessionProvider>
                                                            </Authenticated>
                                                        }
                                                    >
                                                        {/* Legacy learner links; courses now live under /training/courses */}
                                                        <Route path="academy" element={<Navigate to="/training/courses" replace />} />
                                                        <Route path="academy/:id" element={<AcademyRedirect />} />
                                                        {/* System Admin Routes */}
                                                        <Route path="system_admin" element={<SystemAdminOnlyRoute />}>
                                                            <Route index element={<AdminDashboard />} />
                                                            <Route path="users" element={<UserManagement />} />
                                                            <Route path="email" element={<AdminEmailMonitor />} />
                                                            <Route path="usage" element={<AdminUsageStatistics />} />
                                                            <Route path="storage" element={<AdminStorage />} />
                                                            <Route
                                                                path="features"
                                                                element={<FeatureGovernancePage />}
                                                            />
                                                            <Route
                                                                path="data-export-settings"
                                                                element={<DataExportSettingsPage />}
                                                            />
                                                            {/* Roles are now set on each department in System Setup. */}
                                                            <Route
                                                                path="department-roles"
                                                                element={<Navigate to="/system" replace />}
                                                            />
                                                        </Route>
                                                        {/* Project Admin Routes */}
                                                        <Route path="projectadmin">
                                                            <Route
                                                                index
                                                                element={<CenterCoordinatorDashboard />}
                                                            />
                                                            {/* No list page here: a project admin's "Inquiries → All" is the shared receptionist list. */}
                                                            <Route
                                                                path="inquiries"
                                                                element={<Navigate to="/inquiries" replace />}
                                                            />
                                                            <Route
                                                                path="inquiries/:id"
                                                                element={<ProjectAdminInquiryDetailPage />}
                                                            />
                                                            <Route
                                                                path="inquiries/:id/edit"
                                                                element={<ProjectAdminEditInquiryPage />}
                                                            />
                                                            <Route
                                                                path="follow-ups"
                                                                element={<CenterCoordinatorFollowUps />}
                                                            />
                                                            <Route
                                                                path="movs"
                                                                element={<CoordinatorMOVApprovals />}
                                                            />
                                                            <Route
                                                                path="reports"
                                                                element={<ProjectAdminReports />}
                                                            />
                                                            <Route
                                                                path="control-tower"
                                                                element={<InterventionsControlTower />}
                                                            />
                                                            <Route path="digital-twin" element={<InterventionDigitalTwin />} />
                                                            <Route
                                                                path="facilities"
                                                                element={<FacilitiesManagementPage />}
                                                            />
                                                        </Route>
                                                        {/* Director Routes */}
                                                        <Route path="director">
                                                            <Route index element={<DirectorDashboard />} />
                                                            <Route
                                                                path="operators"
                                                                element={<OperationsOnboardingDashboard />}
                                                            />
                                                            <Route
                                                                path="branches"
                                                                element={<BranchManagement />}
                                                            />
                                                            {/* Departments are managed in System Setup. */}
                                                            <Route
                                                                path="departments"
                                                                element={<Navigate to="/system" replace />}
                                                            />
                                                            <Route
                                                                path="strategic"
                                                                element={<StrategicDashboard />}
                                                            />
                                                            <Route
                                                                path="reports"
                                                                element={<BeneficiariesOverview />}
                                                            />
                                                            <Route
                                                                path="hr/performance"
                                                                element={<EmployeePerformancePage />}
                                                            />
                                                            <Route
                                                                path="hr/quality-objectives"
                                                                element={<QualityObjectiveManagement />}
                                                            />
                                                        </Route>
                                                        {/* Funder Routes */}
                                                        <Route path="funder">
                                                            <Route index element={<FunderDashboard />} />
                                                            <Route path="smes" element={<IncubateesOverview />} />
                                                            <Route
                                                                path="analytics"
                                                                element={<FunderAnalytics />}
                                                            />
                                                            <Route path="tasks" element={<TasksModule />} />
                                                        </Route>
                                                        {/* Training SME portal (role: training_sme). courses/* is the shared
                                                            learner side of the Academy for every role. */}
                                                        <Route path="training">
                                                            <Route index element={<SmeDashboard />} />
                                                            <Route path="courses" element={<LearnerCatalog />} />
                                                            <Route path="courses/:id" element={<LearnerCoursePage />} />
                                                            <Route path="agenda" element={<SmePlan />} />
                                                            <Route path="people" element={<SmePeople />} />
                                                            <Route path="surveys" element={<SmeSurveys />} />
                                                            <Route path="surveys/:surveyId" element={<RespondSurvey />} />
                                                            {/* Older portal links: appointments and the plan now live in the agenda */}
                                                            <Route path="appointments" element={<Navigate to="/training/agenda" replace />} />
                                                            <Route path="plan" element={<Navigate to="/training/agenda" replace />} />
                                                        </Route>
                                                        {/* Incubatee Routes */}
                                                        <Route path="incubatee">
                                                            <Route index element={<IncubateeDashboard />} />
                                                            <Route
                                                                path="interventions"
                                                                element={<InterventionsTrackingView />}
                                                            />
                                                            <Route path="group" element={<GroupProgressForm />} />
                                                            <Route path="roadmap" element={<RoadmapFlow />} />
                                                            <Route
                                                                path="appointments"
                                                                element={<UserAppointments />}
                                                            />
                                                            <Route
                                                                path="feedback"
                                                                element={<SmeFeedbackPage />}
                                                            />
                                                            <Route path="opportunities" element={<SmeOpportunitiesPage />} />
                                                            <Route
                                                                path="metrics"
                                                                element={<MonthlyPerformanceForm />}
                                                            />
                                                            <Route
                                                                path="analytics"
                                                                element={<IncubateeAnalytics />}
                                                            />
                                                            <Route
                                                                path="resources"
                                                                element={<ResourceRequestForm />}
                                                            />
                                                            <Route path="library" element={<LibraryPage />} />
                                                            <Route
                                                                path="compliance"
                                                                element={<ComplianceDocuments />}
                                                            />
                                                            <Route
                                                                path="documents/hub"
                                                                element={<DocumentsHub />}
                                                            />
                                                            <Route
                                                                path="surveys/respond/:surveyId"
                                                                element={<RespondSurvey />}
                                                            />
                                                        </Route>

                                                        {/* Coordinator Routes */}
                                                        <Route path="coordinator">
                                                            <Route index element={<CoordinatorDashboard />} />
                                                            <Route path="follow-ups" element={<CoordinatorFollowUps />} />
                                                            <Route
                                                                path="feedback"
                                                                element={<FeedbackWorkspace />}
                                                            />
                                                            <Route
                                                                path="interventions/wellness"
                                                                element={<WellnessResponsesPage />}
                                                            />
                                                            <Route
                                                                path="tasks"
                                                                element={<CoordinatorTasksAndAppointments />}
                                                            />
                                                            <Route
                                                                path="analytics"
                                                                element={<CoordinatorAnalytics />}
                                                            />
                                                            <Route path="movs" element={<CoordinatorMOVs />} />
                                                        </Route>

                                                        {/* Operations Routes */}
                                                        <Route path="operations">
                                                            <Route index element={<DashboardSwitcher />} />
                                                            <Route path="library" element={<LibraryPage />} />
                                                            <Route
                                                                path="stakeholder"
                                                                element={<StakeholderEngagementPage />}
                                                            />
                                                            <Route
                                                                path="hr/employees"
                                                                element={<EmployeesPage />}
                                                            />
                                                            <Route
                                                                path="hr/performance"
                                                                element={<EmployeePerformancePage />}
                                                            />
                                                            <Route
                                                                path="hr/quality-objectives"
                                                                element={<QualityObjectiveManagement />}
                                                            />
                                                            <Route
                                                                path="surveys"
                                                                element={
                                                                    <SurveysAccessGuard>
                                                                        <SurveysDetailsPage />
                                                                    </SurveysAccessGuard>
                                                                }
                                                            />
                                                            <Route
                                                                path="surveys/builder"
                                                                element={
                                                                    <SurveysAccessGuard>
                                                                        <SurveyBuilder />
                                                                    </SurveysAccessGuard>
                                                                }
                                                            />
                                                            <Route
                                                                path="surveys/builder/:id"
                                                                element={
                                                                    <SurveysAccessGuard>
                                                                        <SurveyBuilder />
                                                                    </SurveysAccessGuard>
                                                                }
                                                            />
                                                            <Route
                                                                path="impact"
                                                                element={<ImpactAnalysisForm />}
                                                            />
                                                            <Route
                                                                path="inhouse/requested"
                                                                element={<FinanceRequests />}
                                                            />
                                                            <Route
                                                                path="inhouse/verification"
                                                                element={<InvoicesView />}
                                                            />
                                                            <Route
                                                                path="inhouse/reported"
                                                                element={<FinanceReports />}
                                                            />
                                                            <Route
                                                                path="inhouse/payments"
                                                                element={<FinancePayments />}
                                                            />
                                                            <Route
                                                                path="inhouse/invoices"
                                                                element={<ConsolidatedInvoicePacks />}
                                                            />
                                                            <Route
                                                                path="control-tower"
                                                                element={<InterventionsControlTower />}
                                                            />
                                                            <Route path="digital-twin" element={<InterventionDigitalTwin />} />
                                                            <Route
                                                                path="monitoring/movs"
                                                                element={<MonitoringMOVApprovals />}
                                                            />
                                                            <Route
                                                                path="monitoring/activity"
                                                                element={<MonitoringActivity />}
                                                            />
                                                            <Route
                                                                path="training"
                                                                element={<TrainingDashboard />}
                                                            />
                                                            <Route path="training/courses/builder" element={<CourseBuilder />} />
                                                            <Route path="training/courses/builder/:id" element={<CourseBuilder />} />
                                                            <Route path="training/courses" element={<CoursesRepository />} />
                                                            <Route path="training/trainings" element={<AddTraining />} />
                                                            {/* Older links to the trainings list */}
                                                            <Route path="training/new" element={<Navigate to="/operations/training/trainings" replace />} />
                                                            <Route path="training/enroll" element={<EnrollSme />} />
                                                            <Route path="training/certificates" element={<TrainingCertificates />} />
                                                            <Route
                                                                path="requests"
                                                                element={<InterventionsRequests />}
                                                            />
                                                            <Route
                                                                path="assignments"
                                                                element={<InterventionsAssignments />}
                                                            />
                                                            <Route
                                                                path="interventions"
                                                                element={<InterventionsManager />}
                                                            />
                                                            <Route
                                                                path="groups"
                                                                element={<GroupMovementTimeline />}
                                                            />
                                                            <Route path="coordinators">
                                                                <Route index element={<CoordinatorsPage />} />
                                                                <Route
                                                                    path=":id/performance"
                                                                    element={<CoordinatorPerformance />}
                                                                />
                                                            </Route>
                                                            <Route path="movs" element={<MOVApprovalsForm />} />
                                                            <Route
                                                                path="inquiries"
                                                                element={<OperationsInquiriesPage />}
                                                            />
                                                            <Route path="reports" element={<ReportSwitcher />} />
                                                        </Route>

                                                        {/* Receptionist Routes */}
                                                        <Route path="receptionist">
                                                            <Route
                                                                index
                                                                element={<ReceptionistDashboardPage />}
                                                            />
                                                            <Route path="contacts" element={<ContactsList />} />
                                                            <Route
                                                                path="follow-ups"
                                                                element={<FollowUpsList />}
                                                            />
                                                            <Route
                                                                path="reports"
                                                                element={<ReceptionistReports />}
                                                            />
                                                        </Route>

                                                        {/* Shared Routes: pages more than one role uses. Each role's own
                                                            area (/operations, /coordinator, ...) holds only that role's pages. */}
                                                        <Route
                                                            path="interventions"
                                                            element={<InterventionDatabaseView />}
                                                        />
                                                        <Route path="gap">
                                                            <Route index element={<GAPAnalysisTable />} />
                                                            <Route path=":id" element={<GAPAnalysisDetailView />} />
                                                        </Route>
                                                        <Route path="plan">
                                                            <Route index element={<DiagnosticPlanConfirmations />} />
                                                            <Route path="build" element={<DiagnosticPlanBuilder />} />
                                                            <Route
                                                                path="confirmed/:participantId/:department"
                                                                element={<ConfirmedInterventionsWrapper />}
                                                            />
                                                        </Route>
                                                        <Route path="inquiries">
                                                            <Route index element={<InquiriesList />} />
                                                            <Route path="new" element={<NewInquiry />} />
                                                            <Route path=":id" element={<InquiryDetailPage />} />
                                                            <Route path=":id/edit" element={<EditInquiry />} />
                                                        </Route>
                                                        <Route path="allocated" element={<AllocatedInterventions />} />
                                                        <Route path="allocated/history" element={<Navigate to="/allocated" replace />} />
                                                        <Route path="check-backs" element={<CheckBacks />} />
                                                        <Route path="success-challenges" element={<SuccessChallengesPage />} />
                                                        <Route path="documentation" element={<DocumentationHub />} />
                                                        <Route path="finance" element={<ParticipantsFinancialView />} />
                                                        <Route path="tasks" element={<TasksModule />} />
                                                        <Route
                                                            path="reports/collaborative/*"
                                                            element={<CollaborativeReportsModule />}
                                                        />
                                                        <Route
                                                            path="participants/risk"
                                                            element={<SMECoverageRegisterPage parentPadding={24} />}
                                                        />

                                                        <Route
                                                            path="interventions/appointments"
                                                            element={<AppointmentsRoute />}
                                                        />

                                                        <Route
                                                            path="interventions/assignments"
                                                            element={<InterventionsAssignments />}
                                                        />
                                                        <Route
                                                            path="interventions/verified"
                                                            element={<VerifiedInterventions />}
                                                        />
                                                        <Route path="kpis">
                                                            <Route path="setup" element={<KPIManager />} />
                                                            <Route path="track" element={<KPITrackerView />} />
                                                        </Route>
                                                        <Route path="participants" element={<SMEOverview />} />
                                                        <Route path="team" element={<UserManagement />} />
                                                        <Route
                                                            path="participants/new/:id"
                                                            element={<ParticipantOnboardingForm />}
                                                        />
                                                        <Route
                                                            path="compliance"
                                                            element={<ComplianceTrackingPage />}
                                                        />
                                                        <Route
                                                            path="metrics/jobs"
                                                            element={<JobsManagementPage />}
                                                        />
                                                        <Route
                                                            path="metrics/incidents"
                                                            element={<IncidentManagementPage />}
                                                        />
                                                        <Route path="calendar" element={<CalendarRoute />} />
                                                        <Route path="timesheet" element={<ClockinPage />} />
                                                        <Route path="leave" element={<EmployeeLeave />} />
                                                        <Route path="leave-management" element={<AdminLeaveManagement />} />
                                                        <Route path="leave-management/calendar" element={<Navigate to="/leave-management?view=calendar" replace />} />
                                                        <Route path="performance" element={<EmployeePerformancePage />} />
                                                        <Route
                                                            path="data-export"
                                                            element={<DataExportPage />}
                                                        />
                                                        <Route path="tutorials" element={<TutorialsPage />} />
                                                        <Route path="chat" element={<Chat />} />
                                                        <Route path="impact" element={<ImpactAnalyticsPage />} />
                                                        <Route path="system" element={<SystemSetupForm />} />

                                                        <Route
                                                            path="applications"
                                                            element={<ApplicationsPage />}
                                                        />
                                                        <Route path="market-linkage" element={<MarketLinkagePage />} />
                                                        <Route path="resources">
                                                            <Route index element={<Resources />} />
                                                            <Route
                                                                path="internal"
                                                                element={<InternalResourceRequestView />}
                                                            />
                                                        </Route>
                                                        <Route path="programs" element={<ProgramManager />} />
                                                        <Route
                                                            path="proposals"
                                                            element={<ProposalPipeline />}
                                                        />
                                                    </Route>
                                                    {/* Shared pages' old addresses inside a role's area. Outside the
                                                        workspace layout so they redirect before its role check. */}
                                                    <Route path="operations/gap/*" element={<MovedRoute to="/gap" />} />
                                                    <Route path="operations/plan/*" element={<MovedRoute to="/plan" />} />
                                                    <Route path="operations/diagnostic-plan" element={<MovedRoute to="/plan/build" />} />
                                                    <Route path="operations/success-challenges" element={<MovedRoute to="/success-challenges" />} />
                                                    <Route path="projectadmin/success-challenges" element={<MovedRoute to="/success-challenges" />} />
                                                    <Route path="operations/participants/risk" element={<MovedRoute to="/participants/risk" />} />
                                                    <Route path="operations/hr/leave/*" element={<MovedRoute to="/leave-management" />} />
                                                    <Route path="operations/participants/new/*" element={<MovedRoute to="/participants/new" />} />
                                                    <Route path="operations/documentation" element={<MovedRoute to="/documentation" />} />
                                                    <Route path="operations/finance" element={<MovedRoute to="/finance" />} />
                                                    <Route path="operations/tasks" element={<MovedRoute to="/tasks" />} />
                                                    <Route path="operations/reports/collaborative/*" element={<MovedRoute to="/reports/collaborative" />} />
                                                    <Route path="receptionist/inquiries/*" element={<MovedRoute to="/inquiries" />} />
                                                    <Route path="coordinator/allocated/*" element={<MovedRoute to="/allocated" />} />
                                                    <Route path="coordinator/check-backs" element={<MovedRoute to="/check-backs" />} />

                                                    {/* Applicant portal routes. The user remains an "incubatee" in
                                                Firestore; applicant is a journey stage, not a role. */}
                                                    <Route
                                                        element={
                                                            <Authenticated
                                                                fallback={<CatchAllNavigate to="/login" />}
                                                            >
                                                                <ApplicantLayout />
                                                            </Authenticated>
                                                        }
                                                    >
                                                        <Route path="applicant" element={<ApplicantLandingPage />} />
                                                        <Route
                                                            path="applicant/submit-inquiry"
                                                            element={<ApplicantInquirySubmission />}
                                                        />
                                                        <Route
                                                            path="applicant/inquiries"
                                                            element={<ApplicantInquiriesPage />}
                                                        />
                                                        <Route path="applicant/tracker" element={<ApplicationTracker />} />
                                                        <Route path="applicant/profile" element={<ApplicantProfileForm />} />
                                                    </Route>

                                                    {/* Preserve existing applicant bookmarks and email links. */}
                                                    <Route
                                                        path="applicant/sme"
                                                        element={<Navigate to="/applicant" replace />}
                                                    />
                                                    <Route
                                                        path="applicant/sme/submit-inquiry"
                                                        element={<Navigate to="/applicant/submit-inquiry" replace />}
                                                    />
                                                    <Route
                                                        path="applicant/sme/inquiries"
                                                        element={<Navigate to="/applicant/inquiries" replace />}
                                                    />
                                                    <Route
                                                        path="incubatee/sme"
                                                        element={<Navigate to="/applicant" replace />}
                                                    />
                                                    <Route
                                                        path="incubatee/sme/submit-inquiry"
                                                        element={
                                                            <Navigate
                                                                to="/applicant/submit-inquiry"
                                                                replace
                                                            />
                                                        }
                                                    />
                                                    <Route
                                                        path="incubatee/sme/inquiries"
                                                        element={
                                                            <Navigate to="/applicant/inquiries" replace />
                                                        }
                                                    />
                                                    <Route
                                                        path="incubatee/tracker"
                                                        element={<Navigate to="/applicant/tracker" replace />}
                                                    />
                                                    <Route
                                                        path="incubatee/profile"
                                                        element={<Navigate to="/applicant/profile" replace />}
                                                    />

                                                    <Route path="/" element={<LandingPage />} />
                                                    <Route path="/landing/sme" element={<ApplicantLandingPage />} />
                                                    <Route path="/login" element={<LoginPage />} />
                                                    {/* Public: anyone holding a certificate's code can check it. */}
                                                    <Route path="/verify-certificate" element={<VerifyCertificatePage />} />
                                                    {/* Public: a witness opens their one-time link here; staff witnesses sign in first. */}
                                                    <Route path="/witness" element={<WitnessSignPage />} />
                                                    <Route
                                                        path="/reset-password"
                                                        element={<ResetPasswordPage />}
                                                    />
                                                    <Route path="/welcome" element={<WelcomeWizard />} />
                                                    <Route path="/whatsapp-consent" element={<WhatsAppConsentPage />} />
                                                    <Route path="/plan-review" element={<PlanReviewPage />} />
                                                    <Route path="/incubatee/moa" element={<MOAForm />} />
                                                    <Route
                                                        path="/incubatee/gap-analysis"
                                                        element={<GAPAnalysisFormWrapper />}
                                                    />

                                                    <Route
                                                        path="/director/onboarding"
                                                        element={<DirectorOnboardingPage />}
                                                    />
                                                    <Route path="/registration">
                                                        <Route index element={<RegisterPage />} />
                                                        <Route
                                                            path="/registration/onboarding"
                                                            element={<ParticipantFormalRegistration />}
                                                        />
                                                    </Route>

                                                    <Route path="*" element={<NotFoundPage />} />
                                                    <Route
                                                        path="meeting-checkin"
                                                        element={<MeetingCheckInPage />}
                                                    />
                                                </Routes>
                                            </Suspense>

                                            <UnsavedChangesNotifier />
                                            {/* Default tab title for pages that don't set one. Refine's
                                                DocumentTitleHandler used to fill this role, but with no
                                                Refine resources defined it wrote "Refine" over every
                                                page's own Helmet title. */}
                                            <Helmet defaultTitle="Lepharo Smart Incubation Platform" />
                                        </GuideProvider>
                                    </Refine>
                                </DevtoolsProvider>
                            </LoginPromptProvider>
                            </FriendlyMessages>
                        </AntdApp>
                    </ConfigProvider>
                </BrowserRouter>
            </QueryClientProvider>
        </>
    );
};

export default App;
