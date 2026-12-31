import type { Paid } from "../api/endpoints";
export const planName = (id: string | null) => ({ free: "Basic", pro: "Intermediate", elite: "Pro" })[id ?? ""] ?? "Tudumm";
/** The amount in the currency it was paid in. */
export function paidText(p: Pick<Paid, "amountMinor" | "currency">): string {
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency: p.currency }).format(p.amountMinor / 100);
  } catch {
    return `${(p.amountMinor / 100).toFixed(2)} ${p.currency}`;
  }
}
