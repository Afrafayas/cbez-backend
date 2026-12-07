/**
 * One-off cleanup: remove the password of every non-admin user.
 *
 * Customers and sellers log in with WhatsApp OTP only. Older sign-ups saved a password for
 * them (often the default "cbez_otp_pass", which anyone could use with POST /auth/login).
 * Admin accounts (admin, super_admin, superadmin) keep their password.
 *
 * WRITES TO THE DATABASE when run with --apply. Take a database backup first.
 *
 * Usage (from the cbez-backend folder, with DATABASE_URL pointing at the target database):
 *   npx ts-node scripts/clear-non-admin-passwords.ts            # dry run: counts only, writes nothing
 *   npx ts-node scripts/clear-non-admin-passwords.ts --apply    # sets password = null
 */
import { PrismaClient } from '@prisma/client';
import { ADMIN_ROLES } from '../src/auth/roles';

async function main() {
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaClient();

  try {
    // Admin roles in any letter case are kept.
    const adminRoleVariants = Array.from(
      new Set(ADMIN_ROLES.flatMap((r) => [r, r.toUpperCase(), r[0].toUpperCase() + r.slice(1)])),
    );
    const where = {
      role: { notIn: adminRoleVariants },
      password: { not: null },
    };

    const byRole = await prisma.user.groupBy({ by: ['role'], where, _count: { _all: true } });
    const total = byRole.reduce((sum, row) => sum + row._count._all, 0);

    console.log(`Non-admin users with a password: ${total}`);
    for (const row of byRole) {
      console.log(`  ${row.role}: ${row._count._all}`);
    }

    if (!apply) {
      console.log('Dry run: nothing was changed. Run again with --apply to clear these passwords.');
      return;
    }
    if (total === 0) {
      console.log('Nothing to do.');
      return;
    }

    const result = await prisma.user.updateMany({ where, data: { password: null } });
    console.log(`Cleared the password of ${result.count} non-admin user(s). Admin accounts were not touched.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
