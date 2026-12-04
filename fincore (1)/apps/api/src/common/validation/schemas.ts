import { z } from "zod";

export const registerSchema = z.object({ email: z.string().email().max(180), password: z.string().min(10).max(128), fullName: z.string().trim().min(2).max(120), phone: z.string().trim().min(7).max(30) });
export const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1).max(128) });
export const mfaChallengeSchema = z.object({ userId: z.string().uuid().optional() });
export const mfaVerifySchema = z.object({ challengeId: z.string().uuid(), code: z.string().regex(/^\d{6}$/) });
export const profilePatchSchema = z.object({ fullName: z.string().trim().min(2).max(120).optional(), phone: z.string().trim().min(7).max(30).optional() }).refine((value) => Object.keys(value).length > 0, "At least one field is required");
export const beneficiaryCreateSchema = z.object({ name: z.string().trim().min(2).max(100), walletId: z.string().uuid() });
export const beneficiaryPatchSchema = z.object({ name: z.string().trim().min(2).max(100).optional(), status: z.enum(["ACTIVE", "DISABLED"]).optional() }).refine((value) => Object.keys(value).length > 0, "At least one field is required");
export const paginationSchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) });
export const auditFilterSchema = paginationSchema.extend({ action: z.string().max(80).optional(), actorId: z.string().uuid().optional() });
