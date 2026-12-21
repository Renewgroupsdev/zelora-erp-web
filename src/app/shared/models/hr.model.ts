/**
 * HR Management - the full in-and-out flow:
 * manpower request (vacancy + budget) -> job posted to portals -> candidates -> hire -> onboarding ->
 * employee (attendance, leave/permission, payroll + payslips, appraisals + bonus) -> exit + F&F settlement.
 */

export type EmployeeStatus = 'Onboarding' | 'Active' | 'On Notice' | 'Exited';
export type Gender = 'Male' | 'Female' | 'Other';
export type EmployeeType = 'Management' | 'Staff';
export const EMPLOYEE_TYPES: EmployeeType[] = ['Management', 'Staff'];


export interface SalaryStructure {
  /** Monthly amounts. */
  basic: number;
  hra: number;
  conveyance: number;
  special: number;
  /** Employee PF % of basic (12% statutory). */
  pfPercent: number;
  /** ESI applies when gross <= 21,000 (0.75% employee share). */
  esiApplicable: boolean;
  professionalTax: number;
}

export interface Employee {
  id: string;
  empCode: string;
  name: string;
  gender: Gender;
  dob: string | null;
  phone: string;
  email: string;
  address: string;
  bloodGroup: string;
  /** Profile photo as a data URL (design stage keeps it in browser storage). */
  photo?: string;
  /** Login type; HR employees are Staff. */
  userType?: EmployeeType;
  /** Telephony extension - only for a telecaller designation. */
  extension?: string;
  deviceType?: string;
  sipUsername?: string;
  sipDomain?: string;
  designation: string;
  department: string;
  /** Branch / franchise name as the API shows it (a franchise ends in "(Franchise)"). */
  branch: string;
  /** branches.id / franchises.id of `branch` as saved (with branchType; keeps an inactive one savable on edit). */
  branchId?: number | null;
  /** Every branch (or franchise, per branchType) the employee and their login may work in; the first is the main one. */
  branchIds?: number[];
  /** Whether `branch` is a branch or a franchise. */
  branchType?: 'branch' | 'franchise';
  reportingTo: string;
  joinDate: string;
  employmentType: 'Full Time' | 'Part Time' | 'Contract' | 'Intern';
  /** 0 = work from home (WFH), 1 = work from office (WFO - punches in / out at the branch / franchise). Default 1. */
  isWfh?: 0 | 1;
  pan: string;
  aadhaarLast4: string;
  uan: string;
  bankName: string;
  accountNo: string;
  ifsc: string;
  emergencyContact: string;
  /** Alternate contact number (10-digit mobile). */
  secondaryPhone?: string;
  referralSource?: ReferralSource | '';
  /** Who referred this employee (name) and how to reach them. */
  referredBy?: string;
  referralPhone?: string;
  kycDocuments?: KycDocument[];
  salary: SalaryStructure;
  status: EmployeeStatus;
  createdAt?: string;
}

export type ReferralSource = 'Employee' | 'Agency' | 'Job Portal' | 'Walk-in' | 'Social Media' | 'Other';
export const REFERRAL_SOURCES: ReferralSource[] = ['Employee', 'Agency', 'Job Portal', 'Walk-in', 'Social Media', 'Other'];

export type KycDocType = 'Aadhaar' | 'PAN' | 'Passport' | 'Driving Licence' | 'Voter ID' | 'Address Proof' | 'Education Certificate' | 'Experience Letter' | 'Other';
export const KYC_DOC_TYPES: KycDocType[] = ['Aadhaar', 'PAN', 'Passport', 'Driving Licence', 'Voter ID', 'Address Proof', 'Education Certificate', 'Experience Letter', 'Other'];
/** Design stage keeps files in browser storage, so each is capped; the API will store them server side. */
export const KYC_MAX_BYTES = 1024 * 1024;
export const KYC_ACCEPT = '.pdf,.jpg,.jpeg,.png';

export interface KycDocument {
  id: string;
  type: KycDocType;
  /** Document number (optional). */
  number: string;
  fileName: string;
  mime: string;
  size: number;
  /** Set for files picked in the form (preview only); documents already on the server are fetched on demand. */
  dataUrl?: string;
  /** Server URL of a saved document (uploads/employee_kyc). */
  url?: string;
  /** Carried over from the candidate's hiring verification (the number still has to be confirmed for Aadhaar / PAN). */
  fromVerification?: boolean;
  /** The picked file, uploaded when the employee is saved. */
  file?: File;
  uploadedAt: string;
}

export type AttendanceStatus = 'Present' | 'Late' | 'Half Day' | 'Absent' | 'On Leave' | 'Permission' | 'Holiday';

export type BreakType = 'Morning Break' | 'Lunch' | 'Evening Break';
export const BREAK_TYPES: BreakType[] = ['Morning Break', 'Lunch', 'Evening Break'];

export interface AttendanceBreak {
  type: BreakType;
  start: string;
  /** null while the break is still running. */
  end: string | null;
}

export interface AttendanceRecord {
  id: string;
  empId: string;
  date: string;
  checkIn: string | null;
  checkOut: string | null;
  status: AttendanceStatus;
  source: 'Biometric' | 'Web' | 'Mobile' | 'Manual';
  remarks?: string;
  breaks?: AttendanceBreak[];
  /** Server-reported metres from the branch at punch-in (null when no location was sent). */
  distanceM?: number | null;
  /** Mobile app selfies taken at the check-in / check-out (null for web, biometric and manual punches). */
  checkInPhotoUrl?: string | null;
  checkOutPhotoUrl?: string | null;
  /** Server-reported metres from the branch at the check-out. */
  checkOutDistanceM?: number | null;
  /** Why the employee checked out (early check-out, work from home, auto check-out, ...). */
  checkOutReason?: string | null;
  /** Employee app: GPS accuracy (metres) of the check-in / check-out fix. */
  checkInAccuracyM?: number | null;
  checkOutAccuracyM?: number | null;
  /** A mock (fake) GPS reading was reported during the day. */
  isMockLocation?: boolean;
  /** The server closed the day (employee stayed outside the geofence, phone died on low battery). */
  autoClosed?: boolean;
  autoCloseReason?: string | null;
}

/** One employee app location reading of an attendance day (GET /hr/attendance/{id}/geofence). */
export interface AttendanceTrailPoint {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  distanceM: number | null;
  /** null = too inaccurate (or mocked) to decide. */
  inside: boolean | null;
  isMock: boolean;
  source: string;
  at: string;
}

/** A stretch outside the work location; the server owns the deadline. */
export interface GeofenceViolation {
  id: number;
  status: 'open' | 'returned' | 'auto_closed' | 'cancelled' | 'review';
  startedAt: string;
  deadlineAt: string;
  returnedAt: string | null;
  autoClosedAt: string | null;
  distanceM: number | null;
  resolution: string | null;
}

export interface AttendanceGeofence {
  radiusM: number;
  branch: { name: string; latitude: number; longitude: number } | null;
  autoClosed: boolean;
  autoCloseReason: string | null;
  isMockLocation: boolean;
  violations: GeofenceViolation[];
  points: AttendanceTrailPoint[];
}

export type LeaveType = 'Casual Leave' | 'Sick Leave' | 'Earned Leave' | 'Comp Off' | 'Loss of Pay';
export type RequestStatus = 'Pending' | 'Approved' | 'Rejected';

/** Yearly entitlement per leave type (Loss of Pay is unlimited). */
export const LEAVE_QUOTA: Record<LeaveType, number> = {
  'Casual Leave': 12,
  'Sick Leave': 8,
  'Earned Leave': 15,
  'Comp Off': 4,
  'Loss of Pay': 0,
};

export interface LeaveRequest {
  id: string;
  requestNo: string;
  empId: string;
  kind: 'Leave' | 'Permission';
  leaveType: LeaveType | null;
  fromDate: string;
  toDate: string;
  halfDay: boolean;
  /** Permission only - HH:mm. */
  fromTime: string | null;
  toTime: string | null;
  reason: string;
  appliedAt: string;
  status: RequestStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewRemarks?: string;
  /** Working days of a leave, as the API counts them (Sundays skipped, half day = 0.5). */
  days?: number;
  /** Who the request belongs to, as the leave API returns it. */
  employee?: { code: string; name: string; department: string; branch: string };
}

/** One employee's leave quota / used / balance per leave type (GET /hr/leave-balances). */
export interface LeaveBalanceRow {
  empId: string;
  empCode: string;
  name: string;
  department: string;
  branch: string;
  balances: { type: LeaveType; quota: number; used: number; balance: number }[];
}

export type JobPortal = 'Indeed' | 'LinkedIn' | 'Naukri';
export const JOB_PORTALS: JobPortal[] = ['Indeed', 'LinkedIn', 'Naukri'];

export type ManpowerStatus = 'Pending' | 'Approved' | 'Rejected';
export type VacancyStatus = 'Open' | 'On Hold' | 'Filled' | 'Closed';

export interface ManpowerRequest {
  id: string;
  requestNo: string;
  branch: string;
  department: string;
  designation: string;
  positions: number;
  employmentType: Employee['employmentType'];
  experience: string;
  /** Monthly CTC range per position. */
  budgetMin: number;
  budgetMax: number;
  skills: string;
  justification: string;
  replacementFor: string;
  requiredBy: string | null;
  requestedBy: string;
  requestedAt: string;
  status: ManpowerStatus;
  reviewedBy?: string;
  reviewRemarks?: string;
  /** Set once approved - the request becomes a vacancy. */
  vacancyStatus?: VacancyStatus;
  postedTo: JobPortal[];
  hired: number;
}

/**
 * Hiring pipeline: Applied -> Shortlisted -> Interview (scheduled) -> Interviewed -> Selected ->
 * Verification (documents + background check) -> Offered (offer letter released) -> Hired (accepted).
 * A candidate can be Rejected at any step, or Offer Declined after the offer.
 */
export type CandidateStage = 'Applied' | 'Shortlisted' | 'Interview' | 'Interviewed' | 'Selected' | 'Verification' | 'Offered' | 'Hired' | 'Offer Declined' | 'Rejected';
export const CANDIDATE_STAGES: CandidateStage[] = ['Applied', 'Shortlisted', 'Interview', 'Interviewed', 'Selected', 'Verification', 'Offered', 'Hired', 'Offer Declined', 'Rejected'];

export type InterviewMode = 'In-person' | 'Video call' | 'Phone';
export const INTERVIEW_MODES: InterviewMode[] = ['In-person', 'Video call', 'Phone'];

/** Certificates / proofs HR collects from a selected candidate. `required` ones must be verified before an offer. */
export const VERIFICATION_DOCUMENTS: { type: string; required: boolean }[] = [
  { type: 'Photo ID (Aadhaar / Passport)', required: true },
  { type: 'PAN Card', required: true },
  { type: 'Address Proof', required: true },
  { type: 'Education Certificates', required: true },
  { type: 'Experience / Relieving Letter', required: false },
  { type: 'Last 3 Payslips', required: false },
  { type: 'Professional License / Registration', required: false },
];

export type DocumentStatus = 'Uploaded' | 'Verified' | 'Rejected';

export interface CandidateDocument {
  /** hr_candidate_documents id (needed to verify / download the file). */
  id?: string;
  type: string;
  fileName: string;
  /** Server URL of the uploaded file (uploads/candidate_document); missing on documents recorded before uploads. */
  url?: string;
  uploadedAt: string;
  uploadedBy: string;
  status: DocumentStatus;
  verifiedBy?: string;
  verifiedAt?: string;
  remarks?: string;
}

export type BackgroundCheckStatus = 'Pending' | 'Clear' | 'Issue Found';

export interface CandidateInterview {
  scheduledAt: string;
  interviewer: string;
  mode: InterviewMode;
  /** Google Meet link of a "Video call" interview (the candidate is emailed it too). */
  meetLink?: string;
  scheduledBy: string;
  /** Set once the interview has taken place. */
  interviewedAt?: string;
  /** 1-5 performance in the interview. */
  performanceRating?: number;
  interviewNotes?: string;
}

export interface CandidateReview {
  reviewedBy: string;
  reviewedAt: string;
  rating: number;
  comments: string;
  decision: 'Selected' | 'Rejected';
}

export interface CandidateVerification {
  startedAt: string;
  startedBy: string;
  documents: CandidateDocument[];
  backgroundCheck: BackgroundCheckStatus;
  backgroundRemarks?: string;
  /** HR sign-off once every required document is verified and the background check is clear. */
  completedAt?: string;
  completedBy?: string;
}

export type OfferResponse = 'Pending' | 'Accepted' | 'Declined';

export interface CandidateOffer {
  offerNo: string;
  releasedAt: string;
  releasedBy: string;
  monthlyGross: number;
  joiningDate: string;
  validUntil: string;
  response: OfferResponse;
  respondedAt?: string;
  responseRemarks?: string;
}

/** Who did what to a candidate, newest last - answers "how was this person moved to this stage". */
export interface CandidateEvent {
  at: string;
  by: string;
  stage: CandidateStage;
  action: string;
  note?: string;
}

export interface Candidate {
  id: string;
  vacancyId: string;
  name: string;
  email: string;
  phone: string;
  source: JobPortal | 'Referral' | 'Walk-in';
  profileUrl: string;
  location: string;
  experienceYears: number;
  currentCompany: string;
  currentCtc: number;
  expectedCtc: number;
  noticeDays: number;
  skills: string;
  education: string;
  appliedAt: string;
  createdAt?: string;
  stage: CandidateStage;
  rating: number;
  interviewAt?: string | null;
  notes?: string;
  resumeFile: string;
  photoUrl?: string;
  /** A resume file was uploaded (or fetched from the portal) for this applicant: the Download icon gets that file. */
  hasOriginalResume?: boolean;
  shortlistedBy?: string;
  shortlistedAt?: string;
  interview?: CandidateInterview;
  review?: CandidateReview;
  rejectedBy?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  /** Stage the candidate was in when rejected. */
  rejectedAtStage?: CandidateStage;
  verification?: CandidateVerification;
  offer?: CandidateOffer;
  history?: CandidateEvent[];
  /** The employee created from this candidate (set once the hire has joined). */
  employeeId?: string;
  /** Hired, and no employee record has been created yet. */
  awaitingJoining?: boolean;
}

export interface Payslip {
  id: string;
  month: string;
  empId: string;
  workingDays: number;
  paidDays: number;
  lopDays: number;
  earnings: { basic: number; hra: number; da: number; conveyance: number; special: number; bonus: number; incentive: number };
  deductions: { pf: number; esi: number; professionalTax: number; lop: number; fine: number; advance: number };
  gross: number;
  totalDeductions: number;
  net: number;
  status: 'Processed' | 'Paid';
  paidAt?: string;
  createdAt?: string;
  /** Who the slip belongs to, as the payslips API returns it (so the list needs no separate employee fetch). */
  employee?: { code: string; name: string; branch: string; department: string; designation: string };
}

/** One task of the employee inside an appraisal cycle (Task & Tracker). */
export interface PerformanceTask {
  id: number;
  title: string;
  type: string | null;
  status: string;
  result: string | null;
  metric: string | null;
  due_date: string | null;
  completed_date: string | null;
  overdue: boolean;
  days_late?: number;
}

export interface PerformanceSummary {
  total: number;
  completed: number;
  in_progress: number;
  not_started: number;
  blocked: number;
  overdue: number;
  on_time: number;
  due_so_far?: number;
  avg_delay_days?: number;
  completion_rate: number;
  on_time_rate: number;
  results: { achieved: number; partial: number; not_achieved: number };
}

/** GET hr/employees/{id}/performance: the employee's tasks for a cycle and the rating / KPI they suggest. */
export interface EmployeePerformance {
  cycle: string;
  from: string;
  to: string;
  range_label: string;
  summary: PerformanceSummary;
  /** 0-100 suggested KPI, null when the employee has no task in the cycle. */
  kpi: number | null;
  /** 1-5 suggested ("self") rating. */
  suggested_rating: number | null;
  grade?: string | null;
  /** improving | steady | declining, null with fewer than 4 months of work */
  trend?: 'improving' | 'steady' | 'declining' | null;
  /** Delivery / Timeliness / Quality / Consistency / Reliability, each 0-100 and weighted into the KPI. */
  pillars?: PerformancePillar[];
  monthly?: { month: string; label: string; total: number; completed: number; rate: number | null }[];
  by_type?: { type: string; total: number; completed: number; rate: number }[];
  /** Suggested strengths / areas of improvement, in plain sentences. */
  insights?: { strengths: string[]; improvements: string[] };
  tasks: PerformanceTask[];
}

export interface PerformancePillar { key: string; label: string; score: number; weight: number; detail: string; }

export type BonusType = 'Performance' | 'Festival' | 'Retention' | 'Referral' | 'Joining';

export interface Appraisal {
  id: string;
  empId: string;
  cycle: string;
  /** 1-5 */
  rating: number;
  kpiScore: number;
  strengths: string;
  improvements: string;
  reviewer: string;
  incrementPercent: number;
  oldMonthlyGross: number;
  newMonthlyGross: number;
  effectiveFrom: string;
  /** Draft = waiting for the admin; Approved = waiting for HR to release; Released = salary revised. */
  status: 'Draft' | 'Approved' | 'Released' | 'Rejected';
  createdAt: string;
  /** What the system read from the employee's tasks for the cycle (suggested rating / KPI) when the request was made. */
  selfRating?: number | null;
  selfKpi?: number | null;
  /** The scorecard as it was when the request was submitted (older requests only have the summary and tasks). */
  taskSummary?: ({ range: string } & Partial<EmployeePerformance>) | null;
  approvalRemarks?: string;
  approvedAt?: string;
  releasedAt?: string;
  /** Who it is for, as the appraisals API returns it. */
  employee?: { code: string; name: string; department: string; designation: string; branch: string };
}

export interface BonusRecord {
  id: string;
  empId: string;
  type: BonusType;
  amount: number;
  /** Paid with this month's payroll. */
  payMonth: string;
  reason: string;
  /** Pending = waiting for the admin; Approved = waiting for HR; Released = payroll pays it; Paid = paid. */
  status: 'Pending' | 'Approved' | 'Rejected' | 'Released' | 'Paid';
  reviewRemarks?: string;
  createdAt?: string;
  appraisalId?: string;
  employee?: { code: string; name: string; department: string; branch: string };
}

export interface ChecklistItem {
  label: string;
  done: boolean;
}

export interface Onboarding {
  id: string;
  empId: string;
  candidateId?: string;
  joinDate: string;
  buddy: string;
  checklist: ChecklistItem[];
  status: 'In Progress' | 'Completed';
  employee?: { code: string; name: string; designation: string; department: string; branch: string };
}

export interface ExitCase {
  id: string;
  empId: string;
  exitType: 'Resignation' | 'Termination' | 'Retirement' | 'Absconding';
  resignationDate: string;
  lastWorkingDay: string;
  reason: string;
  checklist: ChecklistItem[];
  /** Full & final settlement. */
  fnf: { pendingSalary: number; leaveEncashment: number; bonus: number; gratuity: number; recoveries: number };
  status: 'Notice Period' | 'Clearance' | 'Settled';
  settledAt?: string;
  employee?: { code: string; name: string; designation: string; department: string; branch: string };
}

/** An employee's resignation request: admin / super admin / HR approve it, which opens the exit and puts the employee On Notice. */
export interface ResignationRequest {
  id: string;
  /** BR-NP-2026-001 (branch) / FR-NP-2026-001 (franchise); the year is the financial year. */
  requestNo: string;
  /** The exit case opened on approval, and its status - a Settled exit has a relieving letter. */
  exitCaseId?: string;
  exitStatus?: string;
  empId: string;
  resignationDate: string;
  lastWorkingDay: string;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  reviewRemarks?: string;
  /** File name of the uploaded resignation letter (PDF); opened through the API. */
  letterName?: string;
  appliedAt?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  employee?: { code: string; name: string; designation: string; department: string; branch: string };
}

export const ONBOARDING_CHECKLIST = [
  'Offer letter signed',
  'ID proof & address proof collected',
  'PAN / Aadhaar / bank details verified',
  'Employee ID & biometric enrolled',
  'Email / ERP login created',
  'Uniform & ID card issued',
  'Induction & policy walkthrough',
  'Reporting manager introduction',
];

export const EXIT_CHECKLIST = [
  'Resignation accepted',
  'Knowledge transfer completed',
  'Assets returned (ID card, uniform, devices)',
  'ERP / email access revoked',
  'No-dues from accounts',
  'Exit interview done',
  'Relieving & experience letter issued',
];

export interface SalaryBreakup {
  gross: number;
  pf: number;
  esi: number;
  professionalTax: number;
  totalDeductions: number;
  net: number;
  annualCtc: number;
}

export function salaryBreakup(s: SalaryStructure): SalaryBreakup {
  const gross = s.basic + s.hra + s.conveyance + s.special;
  const pf = Math.round((s.basic * s.pfPercent) / 100);
  const esi = s.esiApplicable && gross <= 21000 ? Math.round(gross * 0.0075) : 0;
  const totalDeductions = pf + esi + s.professionalTax;
  // Employer PF (12% of basic) + employer ESI (3.25%) sit on top of gross in CTC.
  const employer = Math.round(s.basic * 0.12) + (s.esiApplicable && gross <= 21000 ? Math.round(gross * 0.0325) : 0);
  return { gross, pf, esi, professionalTax: s.professionalTax, totalDeductions, net: gross - totalDeductions, annualCtc: (gross + employer) * 12 };
}

/** Splits a monthly gross into the standard structure (basic 50%, HRA 20%, conveyance 1,600, rest special). */
export function structureFromGross(gross: number, base?: Partial<SalaryStructure>): SalaryStructure {
  const basic = Math.round(gross * 0.5);
  const hra = Math.round(gross * 0.2);
  const conveyance = Math.min(1600, Math.max(0, gross - basic - hra));
  return {
    basic,
    hra,
    conveyance,
    special: Math.max(0, gross - basic - hra - conveyance),
    pfPercent: base?.pfPercent ?? 12,
    esiApplicable: gross <= 21000,
    professionalTax: base?.professionalTax ?? (gross > 21000 ? 208 : 0),
  };
}

/** Worked hours between check-in and check-out, 0 when either is missing. */
export function workedHours(r: Pick<AttendanceRecord, 'checkIn' | 'checkOut'>): number {
  if (!r.checkIn || !r.checkOut) return 0;
  return Math.max(0, (new Date(r.checkOut).getTime() - new Date(r.checkIn).getTime()) / 3600000);
}

/** Minutes spent on a break; a running break counts up to `now`. */
export function breakMinutes(b: AttendanceBreak, now = Date.now()): number {
  const end = b.end ? new Date(b.end).getTime() : now;
  return Math.max(0, Math.round((end - new Date(b.start).getTime()) / 60000));
}

export function minutesLabel(minutes: number): string {
  if (!minutes) return '-';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

export function hoursLabel(hours: number): string {
  if (!hours) return '-';
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/** Shift starts 09:30 with 15 minutes grace. */
export const SHIFT_START = { hour: 9, minute: 45 };
export const FULL_DAY_HOURS = 8;

/** KYC number as displayed: Aadhaar is masked to XXXX-XXXX-1234, everything else is shown as entered. */
export function kycNumberLabel(d: Pick<KycDocument, 'type' | 'number'>): string {
  if (d.type !== 'Aadhaar') return d.number;
  const digits = d.number.replace(/\D/g, '');
  return digits.length >= 4 ? `XXXX-XXXX-${digits.slice(-4)}` : d.number;
}
