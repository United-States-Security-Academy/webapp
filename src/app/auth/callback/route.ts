import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/supabase/server-client';

const DEFAULT_NEXT_PATH = '/post-sign-in';

// `next` comes from the link, so anyone can write one: only follow it to a page on this site.
// Resolving it the way a browser does also catches forms like "//other.site" and "/\other.site".
function getSafeDestination(next: string | null, origin: string): URL {
  const fallback = new URL(DEFAULT_NEXT_PATH, origin);
  if (!next || !URL.canParse(next, origin)) return fallback;
  const destination = new URL(next, origin);
  return destination.origin === origin ? destination : fallback;
}

// Google (and any future OAuth provider) redirects here after the user approves access, with a
// `code` query param. Route Handlers — unlike Server Components — can write cookies, so this is
// the one place that can actually exchange that code for a session and persist it.
export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get('code');

  if (code) {
    const supabase = await getSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(getSafeDestination(requestUrl.searchParams.get('next'), requestUrl.origin));
    }
  }

  return NextResponse.redirect(new URL('/sign-in?error=oauth', requestUrl.origin));
}
