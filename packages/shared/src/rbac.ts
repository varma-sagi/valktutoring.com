import type { UserRole } from './types.js';
import { STAFF_ROLES } from './types.js';

export type Permission =
  | 'eoi:read_all'
  | 'eoi:screen'
  | 'eoi:assign_interviewer'
  | 'eoi:schedule_interview'
  | 'eoi:submit_scorecard'
  | 'eoi:manage_assessments'
  | 'eoi:grade_assessments'
  | 'eoi:selection_decide'
  | 'eoi:view_financial_margin'
  | 'eoi:approve_margin'
  | 'eoi:manage_contracts'
  | 'eoi:legal_approve'
  | 'eoi:issue_access'
  | 'eoi:override_gate'
  | 'training:manage_modules'
  | 'training:review_readiness'
  | 'onboarding:activate_teacher'
  | 'teacher:suspend'
  | 'teacher:edit_own_profile'
  | 'teacher:manage_own_availability'
  | 'learner:manage_own_profile'
  | 'learner:buy_packages'
  | 'learner:book_class'
  | 'matching:manage'
  | 'bookings:manage_all'
  | 'bookings:substitute_teacher'
  | 'bookings:ops_override'
  | 'reminders:monitor_all'
  | 'finance:manage_packages'
  | 'finance:reconcile_payments'
  | 'finance:refund'
  | 'finance:adjust_hours'
  | 'finance:manage_compensation'
  | 'media:retry_jobs'
  | 'admin:manage_roles'
  | 'admin:manage_catalog'
  | 'admin:manage_policies'
  | 'admin:view_audit_logs'
  | 'admin:manage_retention';

const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  STUDENT: ['learner:manage_own_profile', 'learner:buy_packages', 'learner:book_class'],
  GUARDIAN: ['learner:manage_own_profile', 'learner:buy_packages', 'learner:book_class'],
  TEACHER: ['teacher:edit_own_profile', 'teacher:manage_own_availability'],
  OPS: [
    'eoi:read_all',
    'eoi:screen',
    'eoi:assign_interviewer',
    'eoi:schedule_interview',
    'eoi:manage_assessments',
    'eoi:issue_access',
    'onboarding:activate_teacher',
    'teacher:suspend',
    'matching:manage',
    'bookings:manage_all',
    'bookings:substitute_teacher',
    'bookings:ops_override',
    'reminders:monitor_all',
    'media:retry_jobs',
  ],
  RECRUITER: [
    'eoi:read_all',
    'eoi:screen',
    'eoi:assign_interviewer',
    'eoi:schedule_interview',
    'eoi:manage_assessments',
  ],
  INTERVIEWER: ['eoi:submit_scorecard'],
  ASSESSOR: ['eoi:grade_assessments', 'eoi:submit_scorecard'],
  SELECTION_APPROVER: ['eoi:read_all', 'eoi:selection_decide'],
  TRAINING_COORDINATOR: ['eoi:read_all', 'training:manage_modules', 'training:review_readiness'],
  ONBOARDING_STAFF: ['eoi:read_all', 'eoi:issue_access', 'onboarding:activate_teacher'],
  LEGAL: ['eoi:read_all', 'eoi:manage_contracts', 'eoi:legal_approve', 'teacher:suspend'],
  FINANCE: [
    'eoi:read_all',
    'eoi:view_financial_margin',
    'eoi:approve_margin',
    'finance:manage_packages',
    'finance:reconcile_payments',
    'finance:refund',
    'finance:adjust_hours',
    'finance:manage_compensation',
  ],
  ADMIN: [
    'eoi:read_all',
    'eoi:screen',
    'eoi:assign_interviewer',
    'eoi:schedule_interview',
    'eoi:submit_scorecard',
    'eoi:manage_assessments',
    'eoi:grade_assessments',
    'eoi:selection_decide',
    'eoi:view_financial_margin',
    'eoi:approve_margin',
    'eoi:manage_contracts',
    'eoi:legal_approve',
    'eoi:issue_access',
    'eoi:override_gate',
    'training:manage_modules',
    'training:review_readiness',
    'onboarding:activate_teacher',
    'teacher:suspend',
    'matching:manage',
    'bookings:manage_all',
    'bookings:substitute_teacher',
    'bookings:ops_override',
    'reminders:monitor_all',
    'finance:manage_packages',
    'finance:reconcile_payments',
    'finance:refund',
    'finance:adjust_hours',
    'finance:manage_compensation',
    'media:retry_jobs',
    'admin:manage_roles',
    'admin:manage_catalog',
    'admin:manage_policies',
    'admin:view_audit_logs',
    'admin:manage_retention',
  ],
};

export function isStaffRole(role: UserRole): boolean {
  return (STAFF_ROLES as readonly string[]).includes(role);
}

export function hasPermission(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

export function getPermissionsForRole(role: UserRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}
