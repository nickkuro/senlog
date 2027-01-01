export interface TowRates { base: number; city: number; recovery: number; cap: number }

/** What a contract tow bills: the base, plus any extras, held at the cap. */
export function lssdBill(rates: TowRates, city: boolean, recovery: boolean): number {
  const total = rates.base + (city ? rates.city : 0) + (recovery ? rates.recovery : 0);
  return rates.cap > 0 ? Math.min(total, rates.cap) : total;
}

export const money = (amount: number): string => `$${Math.round(amount).toLocaleString("en-US")}`;

