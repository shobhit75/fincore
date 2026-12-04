export type CustomerSession = {
  id: string;
  displayName: string;
  email: string | null;
  role: "customer";
};

export type CustomerAuthSession = {
  sessionId: string;
  issuedAt: string;
  expiresAt: string;
  isCurrent: boolean;
};

export type CustomerWallet = {
  walletId: string;
  status: string;
  ledger: string;
  held: string;
  available: string;
  currency: string;
};

export type CustomerWalletBalance = {
  walletId: string;
  ledger: string;
  held: string;
  available: string;
  currency: string;
};

export type CustomerStatement = {
  walletId: string;
  currency: string;
  openingBalance: string;
  closingBalance: string;
  availableBalance: string;
  lines: Array<{
    reference: string;
    amount: string;
    createdAt: string;
  }>;
};

export type CustomerTransfer = {
  id: string;
  reference: string;
  direction: "OUTGOING" | "INCOMING";
  walletId: string;
  amount: string;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "CANCELLED" | "REVERSED" | "REVERSAL_PENDING";
  createdAt: string;
};

export type CustomerBeneficiary = {
  walletId: string;
  alias: string;
  currency: string;
  status: "PENDING" | "ACTIVE" | "REJECTED";
  createdAt: string;
  verifiedAt: string | null;
};

export type CustomerBeneficiaryRequest = {
  requestId: string;
  walletId: string;
  alias: string;
  currency: string;
  requesterName: string;
  createdAt: string;
};

export type CustomerOwnershipRecoveryRequest = {
  requestId: string;
  walletId: string;
  previousOwnerUserId: number | null;
  previousOwnerName: string;
  requestedByAdminName: string;
  reason: string;
  createdAt: string;
  approvedAt: string | null;
};

export type CustomerOwnershipEvent = {
  eventId: string;
  walletId: string;
  previousOwnerUserId: number | null;
  newOwnerUserId: number | null;
  eventType: string;
  reason: string;
  createdAt: string;
};

export type CustomerPaymentIntent = {
  reference: string;
  walletId: string;
  provider: "sandbox";
  providerPaymentId: string;
  checkoutReference: string;
  amount: string;
  currency: string;
  status: "CREATED" | "SUCCEEDED" | "FAILED";
  createdAt: string;
  completedAt: string | null;
};

export type CustomerRefund = {
  reference: string;
  amount: string;
  reason: string;
  status: "SUCCEEDED" | "FAILED";
  errorCode: string | null;
  createdAt: string;
  completedAt: string | null;
};

export type CustomerDispute = {
  reference: string;
  paymentReference: string;
  reason: string;
  status: "OPEN" | "UNDER_REVIEW" | "RESOLVED" | "REJECTED";
  openedAt: string;
  updatedAt: string;
  closedAt: string | null;
};

export type CustomerNotification = {
  id: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
};

type ApiEnvelope<T> = { data: T };
type ApiErrorEnvelope = {
  error?: { code?: string; message?: string };
};

export class FinCoreApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "FinCoreApiError";
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: "same-origin",
    cache: "no-store",
  });

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new FinCoreApiError(response.status, "INVALID_RESPONSE", "The API returned an invalid response");
  }

  if (!response.ok) {
    const error = body as ApiErrorEnvelope;
    throw new FinCoreApiError(
      response.status,
      error.error?.code ?? "REQUEST_FAILED",
      error.error?.message ?? "The request could not be completed",
    );
  }

  if (!body || typeof body !== "object" || !("data" in body)) {
    throw new FinCoreApiError(response.status, "INVALID_RESPONSE", "The API response is missing its data envelope");
  }

  return (body as ApiEnvelope<T>).data;
}

export function signOutCustomer() {
  return request<{ signedOut: boolean }>("/api/v1/customer/logout", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function getCustomerSession() {
  return request<CustomerSession>("/api/v1/customer/me");
}

export function getCustomerAuthSessions() {
  return request<CustomerAuthSession[]>("/api/v1/customer/sessions");
}

export function revokeCustomerAuthSession(sessionId: string) {
  return request<{ sessionId: string; revoked: boolean }>(
    `/api/v1/customer/sessions/${encodeURIComponent(sessionId)}/revoke`,
    { method: "POST", body: JSON.stringify({}) },
  );
}

export function revokeOtherCustomerAuthSessions() {
  return request<{ revokedCount: number }>("/api/v1/customer/sessions/revoke-others", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function getCustomerWallets() {
  return request<CustomerWallet[]>("/api/v1/customer/wallets");
}

export function getCustomerWalletBalance(walletId: string) {
  return request<CustomerWalletBalance>(
    `/api/v1/customer/wallets/${encodeURIComponent(walletId)}/balance`,
  );
}

export function getCustomerStatement(walletId: string) {
  return request<CustomerStatement>(
    `/api/v1/customer/wallets/${encodeURIComponent(walletId)}/statement`,
  );
}

export function getCustomerTransfers() {
  return request<CustomerTransfer[]>("/api/v1/customer/transfers");
}

export function getCustomerBeneficiaries() {
  return request<CustomerBeneficiary[]>("/api/v1/customer/beneficiaries");
}

export function addCustomerBeneficiary(input: { walletId: string; alias: string }) {
  return request<{
    walletId: string;
    alias: string;
    status: "PENDING" | "ACTIVE";
    alreadyAdded: boolean;
    alreadyPending: boolean;
  }>(
    "/api/v1/customer/beneficiaries",
    { method: "POST", body: JSON.stringify(input) },
  );
}

export function getCustomerBeneficiaryRequests() {
  return request<CustomerBeneficiaryRequest[]>("/api/v1/customer/beneficiary-requests");
}

export function approveCustomerBeneficiaryRequest(requestId: string) {
  return request<{ requestId: string; walletId: string; status: "ACTIVE"; alreadyProcessed: boolean }>(
    `/api/v1/customer/beneficiary-requests/${encodeURIComponent(requestId)}/approve`,
    { method: "POST", body: JSON.stringify({}) },
  );
}

export function rejectCustomerBeneficiaryRequest(requestId: string) {
  return request<{ requestId: string; walletId: string; status: "REJECTED"; alreadyProcessed: boolean }>(
    `/api/v1/customer/beneficiary-requests/${encodeURIComponent(requestId)}/reject`,
    { method: "POST", body: JSON.stringify({}) },
  );
}

export function getCustomerOwnershipRecoveryRequests() {
  return request<CustomerOwnershipRecoveryRequest[]>("/api/v1/customer/wallet-ownership/recovery-requests");
}

export function getCustomerOwnershipHistory() {
  return request<CustomerOwnershipEvent[]>("/api/v1/customer/wallet-ownership/history");
}

export function confirmCustomerOwnershipRecovery(requestId: string) {
  return request<{ requestId: string; walletId: string; userId: number; completed: boolean }>(
    `/api/v1/customer/wallet-ownership/recovery-requests/${encodeURIComponent(requestId)}/confirm`,
    { method: "POST", body: JSON.stringify({}) },
  );
}

export function declineCustomerOwnershipRecovery(requestId: string, reason: string) {
  return request<{ requestId: string; walletId: string; status: "REJECTED" }>(
    `/api/v1/customer/wallet-ownership/recovery-requests/${encodeURIComponent(requestId)}/decline`,
    { method: "POST", body: JSON.stringify({ reason }) },
  );
}

export function releaseCustomerWalletOwnership(walletId: string, reason: string) {
  return request<{ walletId: string; released: boolean; previousOwnerUserId: number }>(
    `/api/v1/customer/wallets/${encodeURIComponent(walletId)}/release`,
    { method: "POST", body: JSON.stringify({ reason }) },
  );
}

export function createCustomerTransfer(
  input: { sourceWalletId: string; destinationWalletId: string; amount: string; reason?: string },
  idempotencyKey: string,
) {
  return request<{ id: string; reference: string; amount: string; status: string }>(
    "/api/v1/customer/transfers",
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(input),
    },
  );
}


export function getCustomerPaymentIntents(walletId: string) {
  return request<CustomerPaymentIntent[]>(
    `/api/v1/customer/wallets/${encodeURIComponent(walletId)}/payment-intents`,
  );
}

export function createCustomerPaymentIntent(walletId: string, amount: string, idempotencyKey: string) {
  return request<CustomerPaymentIntent>(
    `/api/v1/customer/wallets/${encodeURIComponent(walletId)}/payment-intents`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ amount }),
    },
  );
}

export function requestCustomerRefund(
  paymentReference: string,
  amount: string,
  reason: string,
  idempotencyKey: string,
) {
  return request<CustomerRefund>(
    `/api/v1/customer/payment-intents/${encodeURIComponent(paymentReference)}/refunds`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ amount, reason }),
    },
  );
}

export function getCustomerRefunds() {
  return request<CustomerRefund[]>("/api/v1/customer/refunds");
}

export function createCustomerDispute(paymentReference: string, reason: string) {
  return request<CustomerDispute>(
    `/api/v1/customer/payment-intents/${encodeURIComponent(paymentReference)}/disputes`,
    { method: "POST", body: JSON.stringify({ reason }) },
  );
}

export function getCustomerDisputes() {
  return request<CustomerDispute[]>("/api/v1/customer/disputes");
}

export function getCustomerNotifications() {
  return request<CustomerNotification[]>("/api/v1/customer/notifications");
}

export function markCustomerNotificationRead(notificationId: string) {
  return request<{ id: string; read: boolean }>(
    `/api/v1/customer/notifications/${encodeURIComponent(notificationId)}/read`,
    { method: "POST", body: JSON.stringify({}) },
  );
}
