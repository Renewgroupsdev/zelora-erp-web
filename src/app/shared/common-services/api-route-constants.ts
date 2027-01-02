export class ApiRoutesConstants {
//user_login
  public static AUTH_REGISTER = "users";
  public static AUTH_LOGIN = "login";
  public static AUTH_REFRESH = "refresh-token";
  public static AUTH_EMPLOYEE_LOGIN = "employee/login";
  public static AUTH_CUSTOMER_OTP_SEND = "customer/otp/send";
  public static AUTH_CUSTOMER_OTP_VERIFY = "customer/otp/verify";
  public static CUSTOMERS = "customers";
  public static CUSTOMER_STATS = "customers/stats";
  public static AUTH_LOGOUT = "logout";
  public static AUTH_CHANGE_PASSWORD = "change-password";
  public static AUTH_FORGOT_PASSWORD = "forgot-password";
  public static AUTH_RESET_PASSWORD = "reset-password";
  public static AUTH_ME = "me";
  public static USER_ROLE_ACCESS = "side-bar";
  public static ROLE_GET_ACCESS = "";


//Lead Management (CURD)
   public static LEAD_GET_List = "customer-leads";
   public static LEAD_ADD = "customer-leads";
   public static LEAD_DELETE = "customer-leads";
   public static LEAD_EXPORT = "customer-leads/export";

   //Lookup Data
   public static Source_List_Options ='sources';
   public static Type_List_Options    ='service-category-requests';
   public static Status_List_Options    ='lead-statuses';

   //Service Category (CURD)
   public static SERVICE_CATEGORY_GET_List = "service-category-requests/2";
   public static SERVICE_CATEGORY_TREE_LIST = "service-category-requests/3";
   public static SERVICE_CATEGORY_ADD = "service-category-requests";
   public static SERVICE_CATEGORY_DELETE = "service-category-requests";

   //Source (CURD)
   public static SOURCE_GET_List = "sources";
   public static SOURCE_ADD = "sources";
   public static SOURCE_DELETE = "sources";

   //Settings -> Department Module
   public static DEPARTMENT_LIST = "departments?per_page=200";
   public static DEPARTMENTS = "departments";
   public static DEPARTMENT_OPTIONS = "departments/options";

   //Settings -> Task Type Module (group = parent, task type = child, per department)
   public static TASK_TYPE_LIST = "task-types?per_page=500";
   public static TASK_TYPES = "task-types";
   public static TASK_TYPE_OPTIONS = "task-types/options";
   public static TASK_TYPE_PARENTS = "task-types/parents";

   //Lead Status (CURD)
   public static LEAD_STATUS_GET_List = "lead-statuses";
   public static LEAD_STATUS_ADD = "lead-statuses";
   public static LEAD_STATUS_DELETE = "lead-statuses";

   //Roles (CURD)
   public static ROLES_GET_List = "roles";
   public static ROLES_ADD = "roles";
   public static ROLES_DELETE = "roles";

   //Roles & Permission (CURD)
   public static ROLES_PERMISSION_GET_List = "module-with-actions";
   public static ROLES_PERMISSION_ADD = "module-with-actions";
   public static ROLES_PERMISSION_DELETE = "module-with-actions";
   public static ROLES_PERMISSION_BULK_UPDATE = "module-with-actions/bulk-update";
   public static ROLES_PERMISSION_REORDER = "module-with-actions/reorder";
   public static ROLES_PERMISSION_SIDEBAR = 'side-bar';

   //Treatments (CURD)
   public static TREATMENT_GET_List = "treatments";

   // Appointment wizard -> invoice -> customer, and the treatment sittings
   public static APPOINTMENT_FLOW = "appointment-flow";
   public static APPOINTMENT_FLOW_LOOKUP = "appointment-flow/lookup";
   public static SITTINGS = "sittings";
   public static CUSTOMER_TREATMENTS = "customer-treatments";
   public static SITTING_PHOTOS = "sitting-photos";
   public static TREATMENT_ADD = "treatments";
   public static TREATMENT_DELETE = "treatments";
   public static TREATMENT_CATEGORY_OPTIONS = "service-category-requests/1";
   public static TREATMENT_PRODUCT_OPTIONS = "products";

   //Inventory - Products & Vendors (CURD)
   public static PRODUCT_GET_List = "products";
   public static PRODUCT_ADD = "products";
   public static PRODUCT_DELETE = "products";
   public static VENDOR_GET_List = "vendors";
   public static VENDOR_ADD = "vendors";
   public static VENDOR_DELETE = "vendors";

   //Lead Appointment (CURD)
   public static LEAD_APPOINTMENT_ADD = "appointments";

   //Lead Follow-up (CURD)
   public static LEAD_FOLLOWUP_ADD = "follow-ups";

   //Reports
   public static REPORT_CUSTOMER_SOURCE = "reports/customer-source";
   public static REPORT_CUSTOMER_SOURCE_SUMMARY = "reports/customer-source/summary";
   public static REPORT_CUSTOMER_SOURCE_PERFORMANCE = "reports/customer-source/performance";
   public static REPORT_CUSTOMER_SOURCE_TREND = "reports/customer-source/trend";
   public static REPORT_CUSTOMER_SOURCE_COMPARISON = "reports/customer-source/comparison";
   public static REPORT_CUSTOMER_SOURCE_EXPORT = "reports/customer-source/export";

   public static REPORT_LEAD_CONVERSION_FUNNEL = "reports/lead-conversion/funnel";
   public static REPORT_LEAD_CONVERSION_SUMMARY = "reports/lead-conversion/summary";
   public static REPORT_LEAD_CONVERSION_TREND = "reports/lead-conversion/trend";
   public static REPORT_LEAD_CONVERSION_COMPARISON = "reports/lead-conversion/comparison";
   public static REPORT_LEAD_CONVERSION_EXPORT = "reports/lead-conversion/export";

   public static REPORT_LEAD_STATUS = "reports/lead-status";
   public static REPORT_LEAD_STATUS_SUMMARY = "reports/lead-status/summary";
   public static REPORT_LEAD_STATUS_PERFORMANCE = "reports/lead-status/performance";
   public static REPORT_LEAD_STATUS_TREND = "reports/lead-status/trend";
   public static REPORT_LEAD_STATUS_COMPARISON = "reports/lead-status/comparison";
   public static REPORT_LEAD_STATUS_EXPORT = "reports/lead-status/export";

   public static REPORT_FOLLOW_UP = "reports/follow-up";
   public static REPORT_FOLLOW_UP_SUMMARY = "reports/follow-up/summary";
   public static REPORT_FOLLOW_UP_PERFORMANCE = "reports/follow-up/performance";
   public static REPORT_FOLLOW_UP_TREND = "reports/follow-up/trend";
   public static REPORT_FOLLOW_UP_COMPARISON = "reports/follow-up/comparison";
   public static REPORT_FOLLOW_UP_EXPORT = "reports/follow-up/export";

   // CRM / Telephony
   public static CALL_LIST = "telephony/calls";
   public static CALL_OUTBOUND = "telephony/outbound";
   public static CALL_ALERT_LIST = "telephony/alerts";
   public static CALL_AGENT_LIST = "telephony/agents";
   public static CALL_AGENT_ME = "telephony/agents/me";
   public static CALL_AGENT_STATUS = "telephony/agents/status";
   public static CALL_DISPOSITIONS = "telephony/dispositions";
   public static CALL_REPORTS = "telephony/reports";
   public static LEAD_ASSIGN = "telephony/leads/assign";
   public static LEAD_VALIDATE = "telephony/leads";
   public static LEAD_AUTO_ASSIGN = "telephony/leads/auto-assign";
   public static LEAD_WORK_STATS = "telephony/leads/stats";
   public static LEAD_FOLLOWUPS = "telephony/leads/followups";
   public static LEAD_FOLLOWUPS_EXPORT = "telephony/leads/followups/export";
   public static LEAD_ABSENT_ALERTS = "telephony/leads/absent-alerts";
   /** GET customer-leads/{id}/activities - the lead's audit trail. */
   public static LEAD_ACTIVITIES = "customer-leads";
   public static USER_LIST = "users";
   public static USER_ADD = "users";
   public static USER_DELETE = "users";

   //HR Management
   public static HR_EMPLOYEES = "hr/employees";
   public static HR_DESIGNATIONS = "hr/designations";
   public static HR_MY_ONBOARDING = "hr/my-onboarding";
   public static HR_INTEGRATIONS = "hr/integrations";
   public static HR_ATTENDANCE = "hr/attendance";
   public static HR_PAYSLIPS = "hr/payslips";
   public static HR_ONBOARDINGS = "hr/onboardings";
   public static HR_EXITS = "hr/exits";
   public static HR_RESIGNATIONS = "hr/resignations";
   public static HR_APPRAISALS = "hr/appraisals";
   public static HR_BONUSES = "hr/bonuses";
   public static HR_MANPOWER = "hr/manpower-requests";
   public static HR_CANDIDATES = "hr/candidates";
   public static HR_LEAVE_REQUESTS = "hr/leave-requests";
   public static HR_LEAVE_BALANCES = "hr/leave-balances";
   public static HR_PAYROLL_RUN = "hr/payroll/run";
   public static HR_TASKS = "hr/tasks";
   public static HR_APP_ACTIVITY = "hr/app-activity";
   //Targets & incentives (Accounts Management -> Targets)
   public static TARGETS = "targets";

   //Direct file uploads (POST/DELETE file-uploads/{folder}). Not "uploads/{folder}": on the live server that URL is
   //also the real public/uploads/<folder> directory, so it gets a 301 redirect, turns into a GET and fails with 404.
   public static UPLOADS = "file-uploads";
   public static BRANCHES = "branches";
   public static BRANCH_OPTIONS = "branches/options";
   /** Branches + franchises for the header filter and every branch / franchise dropdown (see BranchOptionsService). */
   public static SCOPE_OPTIONS = "scope/options";
   public static FRANCHISES = "franchises";

   //Settings (key-value)
   public static SETTINGS_GET = "settings";
   public static SETTINGS_UPDATE = "settings";

   //Settings -> Meta Lead Ads (Facebook / Instagram Lead Ads import)
   public static META_INTEGRATION = "meta/integration";
   public static META_OAUTH_START = "meta/oauth/start";
   public static META_OAUTH_PAGES = "meta/oauth/pages";
   public static META_OAUTH_RESET = "meta/oauth/reset";
   public static META_CONNECTIONS = "meta/connections";
   public static META_APPS = "meta/apps";
   public static META_EVENTS = "meta/events";
   public static META_LOGS = "meta/logs";

   //WhatsApp Business module (sidebar "WhatsApp Business")
   public static WA_SWITCHER = "whatsapp/switcher";
   public static WA_ACCOUNTS = "whatsapp/accounts";
   public static WA_CONNECT_CONFIG = "whatsapp/accounts/connect/config";
   public static WA_CONNECT_EMBEDDED = "whatsapp/accounts/connect/embedded";
   public static WA_CONNECT_TOKEN = "whatsapp/accounts/connect/token";
   public static WA_CONNECT_FINISH = "whatsapp/accounts/connect/finish";
   public static WA_CONNECT_DIRECT = "whatsapp/accounts/connect/direct";
   public static WA_PHONE_NUMBERS = "whatsapp/phone-numbers";
   public static WA_TEMPLATES = "whatsapp/templates";
   public static WA_TEMPLATE_LIBRARY = "whatsapp/template-library";
   public static WA_SEND_TEMPLATE = "whatsapp/messages/template";
   public static WA_MESSAGES = "whatsapp/messages";
   public static WA_RECIPIENTS = "whatsapp/recipients";
   public static WA_CONVERSATIONS = "whatsapp/conversations";
   public static WA_CHATBOT = "whatsapp/chatbot";
   public static WA_FLOWS = "whatsapp/flows";
   public static SOCIAL_POSTS = "meta/social-posts";
   public static WA_TEMPLATES_SYNC = "whatsapp/templates/sync";
   public static WA_BILLING = "whatsapp/billing";

   //Branch / franchise QR landing page (public, no auth): public/units/{type}/{id}
   public static PUBLIC_UNIT_SHOW = "public/units";

   //Working hours of a branch / franchise (branch_type + branch_id)
   public static WORKING_HOURS = "working-hours";

   //QR scan tracking (public write, auth required for reporting)
   public static QR_SCAN_STORE = "qr-scans";
   public static QR_SCAN_CLICK = "qr-scans";
   public static QR_SCAN_LIST = "qr-scans";
   public static QR_SCAN_SUMMARY = "qr-scans/summary";
   /** ?branch_type=&branch_id= -> encrypted code the branch / franchise QR carries. */
   public static QR_SCAN_TOKEN = "qr-scans/token";

   /** Audit Trail (read-only): summary, events, changes, history, users, security, filters, export. */
   public static AUDIT = "audit";

}