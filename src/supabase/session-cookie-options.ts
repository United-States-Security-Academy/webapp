// Shared by every Supabase client, because each of them can write the session cookie.
// Secure: browsers only send it over HTTPS. Off in local development, which runs on plain HTTP.
// It can't be HttpOnly: signing in, two-factor and signing out run in the browser and read it.
export const SESSION_COOKIE_OPTIONS = { secure: process.env.NODE_ENV === 'production' };
