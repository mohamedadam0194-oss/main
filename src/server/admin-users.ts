import { z } from 'zod';
import { ROLES } from '@/lib/auth/routes';

export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  fullName: z.string().trim().min(1).max(120),
  role: z.enum(ROLES),
  departmentId: z.string().uuid().nullable().optional(),
  // Temporary password chosen by the administrator; the user must change it. Never logged or returned.
  password: z.string().min(12).max(128),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;
