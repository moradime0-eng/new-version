export const normalizeDigits = (input: string): string =>
  input.replace(/[۰-۹٠-٩]/g, (digit) => {
    const persian = '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit);
    return String(persian >= 0 ? persian : '٠١٢٣٤٥٦٧٨٩'.indexOf(digit));
  });

/** Canonical database representation is 09xxxxxxxxx; accepts the common Iranian formats. */
export const normalizeIranianMobile = (input: string): string =>
  normalizeDigits(input)
    .trim()
    .replace(/[\s()-]/g, '')
    .replace(/^\+98/, '0')
    .replace(/^0098/, '0');

export const isValidIranianMobile = (phone: string): boolean => /^09\d{9}$/.test(phone);
export const normalizeAuthEmail = (input: string): string => input.trim().toLowerCase();
