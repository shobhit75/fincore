export type TransferStatus = 'COMPLETED' | 'PROCESSING' | 'FAILED' | 'CANCELLED' | 'PENDING_CONFIRMATION' | 'REVERSAL_PENDING' | 'REVERSED';

export const customer = {
  name: 'Aarav Mehta',
  initials: 'AM',
  email: 'aarav.mehta@example.com',
  customerId: 'CUS-10382',
};

export const wallets = [
  { id: 'wallet-main', name: 'Main wallet', type: 'Personal · INR', balance: '24680.45', held: '1240.00', available: '23440.45', status: 'ACTIVE', accent: 'lime' },
  { id: 'wallet-travel', name: 'Travel wallet', type: 'Savings · INR', balance: '8750.00', held: '0.00', available: '8750.00', status: 'ACTIVE', accent: 'blue' },
  { id: 'wallet-vault', name: 'Vault', type: 'Goal wallet · INR', balance: '35000.00', held: '0.00', available: '35000.00', status: 'ACTIVE', accent: 'coral' },
];

export const transactions = [
  { id: 'TXN-90218', merchant: 'Maya Foods & Co.', type: 'Card payment', date: '2026-12-03T14:18:00+05:30', amount: '-842.50', status: 'COMPLETED' as TransferStatus, category: 'Food & dining', method: 'Card ···· 0891' },
  { id: 'TXN-90217', merchant: 'Riya Sharma', type: 'Transfer received', date: '2026-12-02T18:44:00+05:30', amount: '2500.00', status: 'COMPLETED' as TransferStatus, category: 'Transfer', method: 'Main wallet' },
  { id: 'TXN-90216', merchant: 'Metro Mobility', type: 'Card payment', date: '2026-12-02T08:11:00+05:30', amount: '-120.00', status: 'COMPLETED' as TransferStatus, category: 'Transport', method: 'Card ···· 0891' },
  { id: 'TXN-90215', merchant: 'Cloudnine Internet', type: 'Bill payment', date: '2026-12-01T12:05:00+05:30', amount: '-1299.00', status: 'PROCESSING' as TransferStatus, category: 'Utilities', method: 'Main wallet' },
  { id: 'TXN-90214', merchant: 'Nila Coffee House', type: 'Card payment', date: '2026-11-29T10:09:00+05:30', amount: '-340.00', status: 'FAILED' as TransferStatus, category: 'Food & dining', method: 'Card ···· 0891' },
  { id: 'TXN-90213', merchant: 'Salary · Finch Labs', type: 'Transfer received', date: '2026-11-28T09:00:00+05:30', amount: '68000.00', status: 'COMPLETED' as TransferStatus, category: 'Income', method: 'Main wallet' },
];

export const transfers = [
  { id: 'TRF-0182', recipient: 'Riya Sharma', reference: 'riya@upi', date: '2026-12-02T18:44:00+05:30', amount: '2500.00', status: 'COMPLETED' as TransferStatus },
  { id: 'TRF-0181', recipient: 'Cloudnine Internet', reference: 'cloudnine.in', date: '2026-12-01T12:05:00+05:30', amount: '1299.00', status: 'PROCESSING' as TransferStatus },
  { id: 'TRF-0180', recipient: 'Northstar Studio', reference: 'northstar@upi', date: '2026-11-29T15:42:00+05:30', amount: '8400.00', status: 'FAILED' as TransferStatus },
  { id: 'TRF-0179', recipient: 'Riya Sharma', reference: 'riya@upi', date: '2026-11-21T11:18:00+05:30', amount: '1800.00', status: 'CANCELLED' as TransferStatus },
];

export const beneficiaries = [
  { id: 'ben-01', name: 'Riya Sharma', reference: 'riya@upi', kind: 'UPI', lastUsed: '02 Dec 2026', verified: true },
  { id: 'ben-02', name: 'Northstar Studio', reference: 'northstar@upi', kind: 'UPI', lastUsed: '29 Nov 2026', verified: true },
  { id: 'ben-03', name: 'Cloudnine Internet', reference: 'cloudnine.in', kind: 'Bank account', lastUsed: '01 Dec 2026', verified: false },
];

export const riskAlerts = [
  { id: 'RISK-227', severity: 'HIGH', title: 'Velocity threshold reached', subject: 'TXN-90218', reason: '4 card payments from a new device within 18 minutes', owner: 'Unassigned', age: '14m ago' },
  { id: 'RISK-226', severity: 'MEDIUM', title: 'Beneficiary changed before transfer', subject: 'TRF-0180', reason: 'Destination was added 6 minutes before the transfer attempt', owner: 'N. Kapoor', age: '2h ago' },
  { id: 'RISK-225', severity: 'LOW', title: 'Unusual login geography', subject: 'CUS-10382', reason: 'New Delhi sign-in followed by a Mumbai IP in 9 minutes', owner: 'S. Iyer', age: 'Yesterday' },
];

export const operationsDisputes = [
  { id: 'DSP-0841', customer: 'Aarav Mehta', transaction: 'TXN-90218', amount: '842.50', reason: 'Card payment not recognized', status: 'UNDER_REVIEW', submitted: '03 Dec 2026', assignee: 'M. Dutta' },
  { id: 'DSP-0840', customer: 'Kavya Nair', transaction: 'TXN-90183', amount: '1299.00', reason: 'Duplicate charge', status: 'EVIDENCE_REQUESTED', submitted: '02 Dec 2026', assignee: 'Unassigned' },
  { id: 'DSP-0838', customer: 'Ishaan Rao', transaction: 'TXN-90012', amount: '5000.00', reason: 'Transfer not received', status: 'RESOLVED', submitted: '28 Nov 2026', assignee: 'R. Sen' },
];

export const timeline = [
  { time: '14:19:06', label: 'Risk rule evaluated', detail: 'Velocity threshold flagged for review', tone: 'amber' },
  { time: '14:18:58', label: 'Authorization created', detail: 'Provider response: approved', tone: 'jade' },
  { time: '14:18:51', label: 'Payment initiated', detail: 'Card ···· 0891 · New Delhi', tone: 'blue' },
  { time: '14:18:44', label: 'Customer authenticated', detail: '3DS challenge completed', tone: 'blue' },
];

export const auditLogs = [
  { id: 'AUD-43102', action: 'Risk alert assigned', actor: 'N. Kapoor', target: 'RISK-226', at: '04 Dec 2026 · 10:12', result: 'Success' },
  { id: 'AUD-43101', action: 'Dispute evidence requested', actor: 'M. Dutta', target: 'DSP-0840', at: '04 Dec 2026 · 09:48', result: 'Success' },
  { id: 'AUD-43100', action: 'Reconciliation run started', actor: 'System', target: 'RUN-991', at: '04 Dec 2026 · 09:30', result: 'Started' },
  { id: 'AUD-43099', action: 'Settlement report exported', actor: 'R. Sen', target: 'SET-443', at: '03 Dec 2026 · 18:22', result: 'Success' },
];
