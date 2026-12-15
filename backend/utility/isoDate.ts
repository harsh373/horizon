const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// True only for a real calendar day written as YYYY-MM-DD. Rejects things like 2026-02-31.
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}