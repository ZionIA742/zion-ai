// Presentation only: preserve the calendar day, including UTC dates.
// Do not parse into Date or change API keys, input values or stored dates.
export function formatCostDisplayDate(value: string): string {
  const match = /^(\d{4})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?$/.exec(value);
  if (!match) return value;
  const [, year, month, day] = match;
  return day ? `${day}/${month}/${year}` : `${month}/${year}`;
}
