export const MAX_TITLE_LENGTH = 300;
export const MAX_QUESTION_LENGTH = 2000;
export const MAX_CHOICE_LENGTH = 1000;

// Server actions receive whatever the browser sends, so text is checked before it is saved.
export function checkText(label: string, value: unknown, maxLength: number): { success: true; text: string } | { success: false; error: string } {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return { success: false, error: `${label} cannot be empty.` };
  if (text.length > maxLength) return { success: false, error: `${label} must be at most ${maxLength} characters.` };
  return { success: true, text };
}
