const MIN_SEED_PASSWORD_LENGTH = 16;

// The password for the seeded admin and instructor accounts. It comes from the environment and is
// never written in the code, because anyone who can read the repository could then sign in as them.
export function readSeedPassword(environment: Record<string, string | undefined>): string {
  const seedPassword = environment.SEED_PASSWORD?.trim();
  if (!seedPassword) {
    throw new Error('Set SEED_PASSWORD before seeding. Nothing was changed.');
  }
  if (seedPassword.length < MIN_SEED_PASSWORD_LENGTH) {
    throw new Error(`SEED_PASSWORD must be at least ${MIN_SEED_PASSWORD_LENGTH} characters. Nothing was changed.`);
  }
  return seedPassword;
}
