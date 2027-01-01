// Content-Security-Policy tells browsers what a page may load, which limits what an injected script
// could do. It is sent as two headers while the longer one is being proven.

// Enforced. Nothing in the app needs what these block: plugins, a changed base address, forms that
// submit to another site, and being shown inside another site's frame.
export const ENFORCED_CSP = ["base-uri 'self'", "object-src 'none'", "form-action 'self'", "frame-ancestors 'self'"].join('; ');

// Report-only: browsers list what it would block in the developer console, and block nothing. Once
// video upload, PDFs, read-aloud, sign-in and checkout have all been used on the live site with no
// reports, send this as 'Content-Security-Policy' in place of the one above.
export function buildReportOnlyCsp({ supabaseUrl, isDevelopment }: { supabaseUrl: string | undefined; isDevelopment: boolean }): string {
  const supabaseOrigin = supabaseUrl ? new URL(supabaseUrl).origin : 'https://*.supabase.co';
  return [
    "default-src 'self'",
    ENFORCED_CSP,
    // 'unsafe-inline': Next.js puts inline scripts in every page, and allowing them one by one
    // (nonces) would stop the marketing pages being served as static files.
    // 'wasm-unsafe-eval': Tesseract (reading scanned PDFs) is WebAssembly.
    `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${isDevelopment ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${supabaseOrigin}`,
    "font-src 'self' data:",
    // Supabase: sign-in, uploads and PDFs. The Cloudflare hosts receive lesson video uploads.
    `connect-src 'self' data: blob: ${supabaseOrigin} ${supabaseOrigin.replace(/^http/, 'ws')} https://upload.videodelivery.net https://upload.cloudflarestream.com`,
    "worker-src 'self' blob:",
    "frame-src 'none'",
  ].join('; ');
}
