// Display copy for plans. Prices / durations / limits are authoritative in the
// `plans` table (the database enforces them) - read them from there at runtime.
export type PlanId = 'free' | 'standard' | 'premium' | 'bureau_service';

export const PLAN_DEFAULTS: Record<PlanId, { pricePkr: number; durationDays: number; dailyInterestLimit: number }> = {
  free: { pricePkr: 0, durationDays: 0, dailyInterestLimit: 0 },
  standard: { pricePkr: 10000, durationDays: 365, dailyInterestLimit: 20 },
  premium: { pricePkr: 100000, durationDays: 365, dailyInterestLimit: 50 },
  bureau_service: { pricePkr: 30000, durationDays: 365, dailyInterestLimit: 0 },
};

export const formatPkr = (amount: number) => `PKR ${amount.toLocaleString('en-PK')}`;
