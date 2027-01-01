import { z } from 'zod';
import { courseCategoryEnum } from '@/db/schema';

// Stripe's largest charge in a two-decimal currency (999,999.99).
const MAX_PRICE_AMOUNT_MINOR = 99_999_999;

// Prices are stored in hundredths and shown with Intl.NumberFormat, which throws on a malformed
// code, breaking every page that lists the course. Currencies without cents (e.g. JPY) would be
// charged 100 times too much, so only two-decimal ones are accepted.
function isSupportedCurrency(currency: string): boolean {
  if (!Intl.supportedValuesOf('currency').includes(currency)) return false;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits === 2;
}

export const courseInputSchema = z.object({
  slug: z.string().max(200, 'Slug must be at most 200 characters.'),
  title: z.string().trim().min(1, 'Title cannot be empty.').max(300, 'Title must be at most 300 characters.'),
  summary: z.string().max(10_000, 'Summary must be at most 10,000 characters.'),
  category: z.enum(courseCategoryEnum.enumValues, { message: 'Choose a category from the list.' }),
  priceAmountMinor: z
    .number({ message: 'Price must be a number.' })
    .int('Price can have at most two decimals.')
    .min(0, 'Price cannot be negative.')
    .max(MAX_PRICE_AMOUNT_MINOR, 'Price is too high.'),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .refine(isSupportedCurrency, 'Currency must be a three-letter code with cents, such as USD.'),
});
