import {
  LayoutDashboard,
  UserPlus,
  GraduationCap,
  Users,
  UserCog,
  Smartphone,
  CreditCard,
  BookOpen,
  School,
  BookMarked,
  ClipboardList,
  CalendarCheck,
  CalendarOff,
  DollarSign,
  Wallet,
  FileText,
  ClipboardCheck,
  Calendar,
  Video,
  Library,
  Bus,
  Package,
  Award,
  Megaphone,
  Bell,
  MessageSquareWarning,
  BarChart3,
  Shield,
  FileSearch,
  CreditCard as SubscriptionIcon,
  HelpCircle,
  Settings,
  CalendarDays,
  BookOpenCheck,
  Building2,
  UserCheck,
  type LucideIcon,
} from 'lucide-react';

/* ══════════════════════════════════════════════════════════════════
   SIDEBAR GROUPS (Centralized for scalability)
   ══════════════════════════════════════════════════════════════════ */
export const SIDEBAR_GROUPS = [
  'Overview',
  'People & Apps',
  'Academics',
  'Operations & Finance',
  'Campus Services',
  'Communication',
  'System & Administration',
] as const;

export type SidebarGroup = typeof SIDEBAR_GROUPS[number];

/* ══════════════════════════════════════════════════════════════════
   NAVIGATION ITEM INTERFACE
   ══════════════════════════════════════════════════════════════════ */
export interface SidebarNavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  permissionKey: string;
  featureKey?: string;
  group: SidebarGroup;
  badge?: string; // For "New", "Beta", etc.
}

/* ══════════════════════════════════════════════════════════════════
   SIDEBAR NAVIGATION ITEMS
   FIX: No hardcoded IDs, granular permissions, proper grouping
   ══════════════════════════════════════════════════════════════════ */
export const SIDEBAR_NAV_ITEMS: SidebarNavItem[] = [
  // ══════════════════════════════════════════════════════════════════
  // OVERVIEW
  // ══════════════════════════════════════════════════════════════════
  {
    label: 'Dashboard',
    href: '/dashboard',
    icon: LayoutDashboard,
    permissionKey: 'dashboard',
    group: 'Overview',
  },
  {
    label: 'Reports & Analytics',
    href: '/dashboard/reports',
    icon: BarChart3,
    permissionKey: 'reports',
    group: 'Overview',
  },

  // ══════════════════════════════════════════════════════════════════
  // PEOPLE & APPS
  // ══════════════════════════════════════════════════════════════════
  {
    label: 'Admissions',
    href: '/dashboard/admissions',
    icon: UserPlus,
    permissionKey: 'admissions',
    group: 'People & Apps',
  },
  {
    label: 'Students',
    href: '/dashboard/students',
    icon: GraduationCap,
    permissionKey: 'students',
    group: 'People & Apps',
  },
  {
    label: 'Parents / Guardians',
    href: '/dashboard/parents',
    icon: Users,
    permissionKey: 'parents',
    group: 'People & Apps',
  },
  {
    label: 'Teachers & Staff',
    href: '/dashboard/staff',
    icon: UserCog,
    permissionKey: 'staff',
    group: 'People & Apps',
  },
  {
    label: 'Teacher App Access',
    href: '/dashboard/app-access/teachers',
    icon: Smartphone,
    permissionKey: 'app_access_teacher', // FIX: Granular permission
    featureKey: 'teacher_app',
    group: 'People & Apps',
  },
  {
    label: 'Student App Access',
    href: '/dashboard/app-access/students',
    icon: Smartphone,
    permissionKey: 'app_access_student', // FIX: Granular permission
    featureKey: 'student_app',
    group: 'People & Apps',
  },
  {
    label: 'Guardian App Access',
    href: '/dashboard/app-access/guardians',
    icon: Smartphone,
    permissionKey: 'app_access_guardian', // FIX: Granular permission
    featureKey: 'guardian_app', // FIX: Correct feature key
    group: 'People & Apps',
  },
  {
    label: 'Mobile App Overview',
    href: '/dashboard/app-access/overview',
    icon: Smartphone,
    permissionKey: 'app_access_overview', // FIX: Specific permission
    group: 'People & Apps',
  },
  {
    label: 'ID Cards',
    href: '/dashboard/id-cards',
    icon: CreditCard,
    permissionKey: 'id_cards', // FIX: Specific permission
    group: 'People & Apps',
  },

  // ══════════════════════════════════════════════════════════════════
  // ACADEMICS
  // ══════════════════════════════════════════════════════════════════
  {
    label: 'Academic Sessions',
    href: '/dashboard/academics/sessions',
    icon: BookOpen,
    permissionKey: 'academics',
    group: 'Academics',
  },
  {
    label: 'Classes & Sections',
    href: '/dashboard/academics/classes',
    icon: School,
    permissionKey: 'academics',
    group: 'Academics',
  },
  {
    label: 'Subjects',
    href: '/dashboard/academics/subjects',
    icon: BookMarked,
    permissionKey: 'academics',
    group: 'Academics',
  },
  {
    label: 'Syllabus & Curriculum',
    href: '/dashboard/academics/syllabus',
    icon: BookOpenCheck,
    permissionKey: 'academics',
    group: 'Academics',
    badge: 'New',
  },
  {
    label: 'Teacher Class Assign',
    href: '/dashboard/academics/teacher-assignments',
    icon: ClipboardList,
    permissionKey: 'academics',
    group: 'Academics',
  },
  {
    label: 'Attendance',
    href: '/dashboard/attendance',
    icon: CalendarCheck,
    permissionKey: 'attendance',
    group: 'Academics',
  },
  {
    label: 'Leave Requests',
    href: '/dashboard/leave-requests',
    icon: CalendarOff,
    permissionKey: 'leave_requests', // FIX: Specific permission
    group: 'Academics',
  },
  {
    label: 'Exams & Results',
    href: '/dashboard/exams',
    icon: FileText,
    permissionKey: 'exams',
    group: 'Academics',
  },
  {
    label: 'Daily Homework',
    href: '/dashboard/homework',
    icon: ClipboardCheck,
    permissionKey: 'homework',
    group: 'Academics',
  },
  {
    label: 'Timetable',
    href: '/dashboard/timetable',
    icon: Calendar,
    permissionKey: 'timetable',
    group: 'Academics',
  },
  {
    label: 'Online Classes',
    href: '/dashboard/online-classes',
    icon: Video,
    permissionKey: 'online_classes',
    featureKey: 'online_classes',
    group: 'Academics',
  },

  // ══════════════════════════════════════════════════════════════════
  // OPERATIONS & FINANCE
  // ══════════════════════════════════════════════════════════════════
  {
    label: 'Fees & Finance',
    href: '/dashboard/fees',
    icon: DollarSign,
    permissionKey: 'fees',
    group: 'Operations & Finance',
  },
  {
    label: 'Payroll',
    href: '/dashboard/payroll',
    icon: Wallet,
    permissionKey: 'payroll',
    featureKey: 'payroll',
    group: 'Operations & Finance',
  },

  // ══════════════════════════════════════════════════════════════════
  // CAMPUS SERVICES
  // ══════════════════════════════════════════════════════════════════
  {
    label: 'Library',
    href: '/dashboard/library',
    icon: Library,
    permissionKey: 'library',
    featureKey: 'library',
    group: 'Campus Services',
  },
  {
    label: 'Transport',
    href: '/dashboard/transport',
    icon: Bus,
    permissionKey: 'transport',
    featureKey: 'transport',
    group: 'Campus Services',
  },
  {
    label: 'Inventory',
    href: '/dashboard/inventory',
    icon: Package,
    permissionKey: 'inventory',
    featureKey: 'inventory',
    group: 'Campus Services',
  },
  {
    label: 'Certificates',
    href: '/dashboard/certificates',
    icon: Award,
    permissionKey: 'certificates',
    group: 'Campus Services',
  },
  {
    label: 'Hostel Management',
    href: '/dashboard/hostel',
    icon: Building2,
    permissionKey: 'hostel',
    featureKey: 'hostel',
    group: 'Campus Services',
    badge: 'New',
  },
  {
    label: 'Visitor Management',
    href: '/dashboard/visitors',
    icon: UserCheck,
    permissionKey: 'visitors',
    featureKey: 'visitors',
    group: 'Campus Services',
    badge: 'New',
  },

  // ══════════════════════════════════════════════════════════════════
  // COMMUNICATION
  // ══════════════════════════════════════════════════════════════════
  {
    label: 'Announcements',
    href: '/dashboard/announcements',
    icon: Megaphone,
    permissionKey: 'announcements', // FIX: Specific permission
    group: 'Communication',
  },
  {
    label: 'Notifications',
    href: '/dashboard/notifications',
    icon: Bell,
    permissionKey: 'notifications', // FIX: Specific permission
    group: 'Communication',
  },
  {
    label: 'Complaints',
    href: '/dashboard/complaints',
    icon: MessageSquareWarning,
    permissionKey: 'complaints', // FIX: Specific permission
    group: 'Communication',
  },
  {
    label: 'School Calendar',
    href: '/dashboard/calendar',
    icon: CalendarDays,
    permissionKey: 'calendar',
    group: 'Communication',
  },

  // ══════════════════════════════════════════════════════════════════
  // SYSTEM & ADMINISTRATION
  // ══════════════════════════════════════════════════════════════════
  {
    label: 'Roles & Permissions',
    href: '/dashboard/roles',
    icon: Shield,
    permissionKey: 'roles',
    group: 'System & Administration',
  },
  {
    label: 'Audit Logs',
    href: '/dashboard/audit-logs',
    icon: FileSearch,
    permissionKey: 'audit_logs',
    group: 'System & Administration',
  },
  {
    label: 'My Subscription',
    href: '/dashboard/subscription',
    icon: SubscriptionIcon,
    permissionKey: 'subscription',
    group: 'System & Administration',
  },
  {
    label: 'Help & Support',
    href: '/dashboard/support',
    icon: HelpCircle,
    permissionKey: 'support',
    group: 'System & Administration',
  },
  {
    label: 'School Settings',
    href: '/dashboard/settings',
    icon: Settings,
    permissionKey: 'settings',
    group: 'System & Administration',
  },
];

/* ══════════════════════════════════════════════════════════════════
   HELPER FUNCTIONS
   ══════════════════════════════════════════════════════════════════ */

// Get all unique groups in order
export const getSidebarGroups = (): SidebarGroup[] => {
  return [...SIDEBAR_GROUPS];
};

// Get items for a specific group
export const getItemsByGroup = (group: SidebarGroup): SidebarNavItem[] => {
  return SIDEBAR_NAV_ITEMS.filter((item) => item.group === group);
};

// Find item by href
export const findItemByHref = (href: string): SidebarNavItem | undefined => {
  return SIDEBAR_NAV_ITEMS.find((item) => item.href === href);
};

// Check if user has permission to view item
export const hasPermission = (
  item: SidebarNavItem,
  userPermissions: string[],
  enabledFeatures: string[]
): boolean => {
  // Check permission
  if (!userPermissions.includes(item.permissionKey)) {
    return false;
  }
  
  // Check feature flag (if exists)
  if (item.featureKey && !enabledFeatures.includes(item.featureKey)) {
    return false;
  }
  
  return true;
};

// Filter sidebar items based on user permissions and features
export const getFilteredSidebarItems = (
  userPermissions: string[],
  enabledFeatures: string[]
): Record<SidebarGroup, SidebarNavItem[]> => {
  const filtered: Record<SidebarGroup, SidebarNavItem[]> = {} as any;
  
  SIDEBAR_GROUPS.forEach((group) => {
    filtered[group] = SIDEBAR_NAV_ITEMS.filter((item) => 
      item.group === group && hasPermission(item, userPermissions, enabledFeatures)
    );
  });
  
  return filtered;
};