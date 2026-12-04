import { z } from 'zod';

export const beneficiarySchema = z.object({
  name: z.string().trim().min(2, 'Enter the beneficiary name'),
  accountReference: z.string().trim().min(6, 'Use at least 6 characters for the account reference'),
});

export const transferSchema = z
  .object({
    source: z.string().min(1, 'Choose a source wallet'),
    destination: z.string().min(1, 'Choose a destination'),
    amount: z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,2})?$/, 'Use a positive amount with up to 2 decimals')
      .refine((value) => Number(value) > 0, 'Amount must be greater than ₹0.00'),
    note: z.string().max(80, 'Keep the note under 80 characters').optional(),
  })
  .refine((data) => data.source !== data.destination, {
    path: ['destination'],
    message: 'Source and destination must be different',
  });

export const disputeSchema = z.object({
  transactionId: z.string().min(1, 'Choose a transaction'),
  reason: z.string().min(1, 'Choose a reason'),
  description: z.string().trim().min(20, 'Add at least 20 characters so the team can investigate'),
});

export type BeneficiaryInput = z.infer<typeof beneficiarySchema>;
export type TransferInput = z.infer<typeof transferSchema>;
export type DisputeInput = z.infer<typeof disputeSchema>;
