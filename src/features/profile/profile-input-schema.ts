import { z } from 'zod';
import { governmentIdTypeEnum } from '@/db/schema';

const profileText = (label: string, maxLength: number) =>
  z.string({ message: `${label} must be text.` }).trim().max(maxLength, `${label} must be at most ${maxLength} characters.`).nullish();

export const profileInputSchema = z
  .object({
    legalName: profileText('Full legal name', 200),
    governmentIdType: z.enum(governmentIdTypeEnum.enumValues, { message: 'Choose an ID type from the list.' }).nullish(),
    governmentIdValue: profileText('ID number', 50),
    phoneNumber: profileText('Phone number', 50),
    country: profileText('Country', 100),
    state: profileText('State', 100),
    city: profileText('City', 100),
    residentialAddress: profileText('Residential address', 500),
    // Optional: a cleared field is stored as "no license", not an empty string.
    licenseNumber: profileText('License number', 50).transform((value) => (value === undefined ? undefined : value || null)),
  })
  // A full SSN must never be stored where only its last four digits are expected.
  .refine(({ governmentIdType, governmentIdValue }) => governmentIdType !== 'ssnLastFour' || !governmentIdValue || /^\d{4}$/.test(governmentIdValue), {
    message: 'Enter only the last 4 digits of your SSN.',
  });
