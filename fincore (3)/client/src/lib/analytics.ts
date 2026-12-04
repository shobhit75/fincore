export type RiskBand = "low" | "medium" | "high";
export type AlertStatus = "open" | "in_review" | "resolved";

export type Signals = {
  velocity: number;
  amountAnomaly: number;
  beneficiaryRisk: number;
  failureFrequency: number;
  timingAnomaly: number;
};

export type Assessment = {
  id: string;
  transferId: string;
  customer: string;
  amount: string;
  currency: string;
  band: RiskBand;
  score: number;
  signals: Signals;
  reasons: string[];
  ruleVersion: string;
  createdAt: string;
  status: AlertStatus;
};

export type Alert = {
  id: string;
  assessmentId: string;
  transferId: string;
  customer: string;
  severity: RiskBand;
  score: number;
  reasons: string[];
  status: AlertStatus;
  resolvedBy?: string;
  resolutionNote?: string;
  createdAt: string;
};

export const RULE_VERSION = "RV-2026.12";

export const signalMeta: Array<{ key: keyof Signals; label: string; short: string; weight: number; description: string }> = [
  { key: "velocity", label: "Velocity", short: "V", weight: 0.3, description: "10 or more transfers in 2 minutes" },
  { key: "amountAnomaly", label: "Amount anomaly", short: "A", weight: 0.25, description: "At least 5× the customer’s usual amount" },
  { key: "beneficiaryRisk", label: "Beneficiary risk", short: "B", weight: 0.2, description: "Repeated transfers to a newly added beneficiary" },
  { key: "failureFrequency", label: "Failure frequency", short: "F", weight: 0.15, description: "5 or more failed attempts in 10 minutes" },
  { key: "timingAnomaly", label: "Timing anomaly", short: "T", weight: 0.1, description: "Far outside the customer’s usual hours" },
];

const bandForScore = (score: number): RiskBand => score < 0.4 ? "low" : score < 0.7 ? "medium" : "high";

export function scoreRisk(signals: Signals): number {
  return Number((signals.velocity * 0.3 + signals.amountAnomaly * 0.25 + signals.beneficiaryRisk * 0.2 + signals.failureFrequency * 0.15 + signals.timingAnomaly * 0.1).toFixed(4));
}

export function explainSignals(signals: Signals): string[] {
  const descriptions: Record<keyof Signals, (value: number) => string> = {
    velocity: value => value >= 0.7 ? `Velocity is elevated at ${Math.round(value * 100)}% of the rule threshold.` : `Velocity is within the customer’s normal transfer cadence.`,
    amountAnomaly: value => value >= 0.7 ? `Amount is materially above the customer baseline (${Math.round(value * 100)}% signal).` : `Amount anomaly is limited relative to the customer baseline.`,
    beneficiaryRisk: value => value >= 0.7 ? `Beneficiary is newly added with repeated transfer attempts.` : `Beneficiary history does not materially increase the signal.`,
    failureFrequency: value => value >= 0.7 ? `Recent failed attempts are clustered inside the monitoring window.` : `Failure frequency is not a primary driver for this assessment.`,
    timingAnomaly: value => value >= 0.7 ? `Transfer timing sits far outside the customer’s usual active hours.` : `Timing is consistent with the customer’s observed activity window.`,
  };
  return [...signalMeta].sort((a, b) => signals[b.key] * b.weight - signals[a.key] * a.weight).slice(0, 3).map(item => descriptions[item.key](signals[item.key]));
}

export function evaluateRisk(signals: Signals) {
  const score = scoreRisk(signals);
  return { score, band: bandForScore(score), reasons: explainSignals(signals), ruleVersion: RULE_VERSION };
}

function parseDecimal(raw: string): { negative: boolean; digits: bigint; scale: number } {
  const value = raw.trim();
  if (!/^-?\d+(\.\d+)?$/.test(value)) throw new Error("Enter a valid decimal amount.");
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction = ""] = unsigned.split(".");
  return { negative, digits: BigInt(`${whole}${fraction}`), scale: fraction.length };
}

function formatDecimal(negative: boolean, digits: bigint, scale: number): string {
  const sign = negative && digits !== 0n ? "-" : "";
  if (scale === 0) return `${sign}${digits}`;
  const padded = digits.toString().padStart(scale + 1, "0");
  const whole = padded.slice(0, -scale) || "0";
  const fraction = padded.slice(-scale).replace(/0+$/, "");
  return fraction ? `${sign}${whole}.${fraction}` : `${sign}${whole}`;
}

export function multiplyDecimal(a: string, b: string): string {
  const left = parseDecimal(a);
  const right = parseDecimal(b);
  return formatDecimal(left.negative !== right.negative, left.digits * right.digits, left.scale + right.scale);
}

export function addDecimals(a: string, b: string): string {
  const left = parseDecimal(a);
  const right = parseDecimal(b);
  const scale = Math.max(left.scale, right.scale);
  const leftValue = (left.negative ? -left.digits : left.digits) * 10n ** BigInt(scale - left.scale);
  const rightValue = (right.negative ? -right.digits : right.digits) * 10n ** BigInt(scale - right.scale);
  const sum = leftValue + rightValue;
  return formatDecimal(sum < 0n, sum < 0n ? -sum : sum, scale);
}

export function subtractDecimals(a: string, b: string): string {
  return addDecimals(a, b.startsWith("-") ? b.slice(1) : `-${b}`);
}

export function divideDecimal(a: string, b: string, precision = 8): string {
  const left = parseDecimal(a);
  const right = parseDecimal(b);
  if (right.digits === 0n) throw new Error("Cannot divide by zero.");
  const numerator = left.digits * 10n ** BigInt(precision + right.scale);
  const denominator = right.digits * 10n ** BigInt(left.scale);
  const quotient = numerator / denominator;
  return formatDecimal(left.negative !== right.negative, quotient, precision);
}

export function roundHalfUp(value: string, decimals = 2): string {
  const parsed = parseDecimal(value);
  if (parsed.scale <= decimals) return formatDecimal(parsed.negative, parsed.digits * 10n ** BigInt(decimals - parsed.scale), decimals);
  const shift = parsed.scale - decimals;
  const factor = 10n ** BigInt(shift);
  let quotient = parsed.digits / factor;
  if (parsed.digits % factor >= factor / 2n) quotient += 1n;
  return formatDecimal(parsed.negative, quotient, decimals);
}

export function calculateFee(amount: string, rate: string) {
  return roundHalfUp(multiplyDecimal(amount, rate), 2);
}

export function calculateInterest(principal: string, annualRate: string, days: string) {
  return roundHalfUp(divideDecimal(multiplyDecimal(multiplyDecimal(principal, annualRate), days), "365", 8), 2);
}

export function calculateStatement(opening: string, credits: string, debits: string) {
  return addDecimals(subtractDecimals(addDecimals(opening, credits), debits), "0");
}

export function calculateReconciliation(internalAmount: string, providerAmount: string) {
  return subtractDecimals(internalAmount, providerAmount);
}

export const assessmentsSeed: Assessment[] = [
  { id: "RA-20481", transferId: "TR-901882", customer: "Northstar Labs", amount: "18450.00", currency: "USD", band: "high", score: 0.78, signals: { velocity: 0.92, amountAnomaly: 0.76, beneficiaryRisk: 0.9, failureFrequency: 0.4, timingAnomaly: 0.2 }, reasons: ["Velocity is elevated at 92% of the rule threshold.", "Beneficiary is newly added with repeated transfer attempts.", "Amount is materially above the customer baseline (76% signal)."], ruleVersion: RULE_VERSION, createdAt: "2 min ago", status: "open" },
  { id: "RA-20480", transferId: "TR-901876", customer: "Atlas Commerce", amount: "4250.00", currency: "USD", band: "medium", score: 0.52, signals: { velocity: 0.8, amountAnomaly: 0.6, beneficiaryRisk: 0.5, failureFrequency: 0.2, timingAnomaly: 0 }, reasons: ["Velocity is elevated at 80% of the rule threshold.", "Amount anomaly is limited relative to the customer baseline.", "Beneficiary history does not materially increase the signal."], ruleVersion: RULE_VERSION, createdAt: "18 min ago", status: "in_review" },
  { id: "RA-20479", transferId: "TR-901871", customer: "Cedar Health", amount: "890.00", currency: "USD", band: "low", score: 0.18, signals: { velocity: 0.1, amountAnomaly: 0.2, beneficiaryRisk: 0.1, failureFrequency: 0.3, timingAnomaly: 0 }, reasons: ["Amount anomaly is limited relative to the customer baseline.", "Failure frequency is not a primary driver for this assessment.", "Timing is consistent with the customer’s observed activity window."], ruleVersion: RULE_VERSION, createdAt: "33 min ago", status: "resolved" },
  { id: "RA-20478", transferId: "TR-901865", customer: "Kite Mobility", amount: "12900.00", currency: "USD", band: "medium", score: 0.64, signals: { velocity: 0.6, amountAnomaly: 0.8, beneficiaryRisk: 0.6, failureFrequency: 0.3, timingAnomaly: 0.4 }, reasons: ["Amount is materially above the customer baseline (80% signal).", "Velocity is elevated at 60% of the rule threshold.", "Beneficiary history does not materially increase the signal."], ruleVersion: RULE_VERSION, createdAt: "1 hr ago", status: "open" },
  { id: "RA-20477", transferId: "TR-901858", customer: "Mosaic Studio", amount: "1250.75", currency: "USD", band: "low", score: 0.23, signals: { velocity: 0.2, amountAnomaly: 0.15, beneficiaryRisk: 0.2, failureFrequency: 0.4, timingAnomaly: 0.1 }, reasons: ["Failure frequency is not a primary driver for this assessment.", "Beneficiary history does not materially increase the signal.", "Amount anomaly is limited relative to the customer baseline."], ruleVersion: RULE_VERSION, createdAt: "1 hr ago", status: "resolved" },
];

export const alertsSeed: Alert[] = assessmentsSeed.filter(item => item.band !== "low").map((item, index) => ({ id: `AL-${2204 - index}`, assessmentId: item.id, transferId: item.transferId, customer: item.customer, severity: item.band, score: item.score, reasons: item.reasons, status: item.status, createdAt: item.createdAt }));

export const velocitySeries = [
  { label: "Mon", transfers: 182, flagged: 8 }, { label: "Tue", transfers: 204, flagged: 11 }, { label: "Wed", transfers: 196, flagged: 9 }, { label: "Thu", transfers: 228, flagged: 17 }, { label: "Fri", transfers: 256, flagged: 21 }, { label: "Sat", transfers: 148, flagged: 6 }, { label: "Sun", transfers: 121, flagged: 4 },
];

export const volumeSeries = [
  { label: "00:00", volume: 18 }, { label: "04:00", volume: 9 }, { label: "08:00", volume: 54 }, { label: "12:00", volume: 78 }, { label: "16:00", volume: 64 }, { label: "20:00", volume: 42 },
];

export const reconciliationRows = [
  { batch: "B-0921", provider: "ClearBank", internal: "842,610.40", providerAmount: "842,610.40", difference: "0.00", status: "matched", duration: "2.4s" },
  { batch: "B-0920", provider: "ClearBank", internal: "792,485.11", providerAmount: "792,460.11", difference: "25.00", status: "review", duration: "2.2s" },
  { batch: "B-0919", provider: "Northline", internal: "1,204,090.90", providerAmount: "1,204,110.90", difference: "-20.00", status: "exception", duration: "3.1s" },
  { batch: "B-0918", provider: "Northline", internal: "688,023.42", providerAmount: "688,023.42", difference: "0.00", status: "matched", duration: "2.0s" },
];

export const formatMoney = (value: string, currency = "USD") => {
  const numeric = Number(value.replace(/,/g, ""));
  if (!Number.isFinite(numeric)) return `${currency} ${value}`;
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2 }).format(numeric);
};

export const percent = (value: number) => `${Math.round(value * 100)}%`;
