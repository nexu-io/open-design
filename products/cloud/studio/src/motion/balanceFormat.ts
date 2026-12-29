// Side-effect free so settings pages and Node-environment tests can import it without the account menu's tracking.

const amount = (value: string) => { const number = Number(value); return value.trim() !== '' && Number.isFinite(number) ? number : null; };

// Account credits are US dollars; one fixed format keeps every surface showing the same amount.
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'negative' });

/**
 * Shows an OpenDesign balance string as dollars with two decimals and thousands separators (`75.0000` → `$75.00`,
 * `-1.5` → `-$1.50`). A positive balance under half a cent reads `<$0.01` rather than an empty-looking `$0.00`.
 * Anything that is not a number is shown as given.
 */
export function formatBalance(balance: string) {
  const value = amount(balance);
  if (value === null) return `$${balance}`;
  if (value > 0 && value < 0.005) return `<${dollars.format(0.01)}`;
  return dollars.format(value);
}

