/**
 * Whole percents, except that a rate short of 100% (or above 0%) never rounds to 100% (or 0%):
 * 0.995 reads 99.5%, not 100%.
 */
export function rate(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  const whole = Math.round(value * 100);
  if (whole === 100 && value < 1) return `${(Math.floor(value * 1000) / 10).toFixed(1)}%`;
  if (whole === 0 && value > 0) return `${(Math.ceil(value * 1000) / 10).toFixed(1)}%`;
  return `${whole}%`;
}
