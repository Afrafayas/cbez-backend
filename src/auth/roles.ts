/** Roles that count as admin. Only admin accounts may have a password. */
export const ADMIN_ROLES = ['admin', 'super_admin', 'superadmin'];

export const isAdminRole = (role?: string | null): boolean =>
  ADMIN_ROLES.includes((role || '').toLowerCase().trim());
