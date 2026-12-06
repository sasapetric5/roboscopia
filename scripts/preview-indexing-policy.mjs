/** Host-aware indexing policy for Cloudflare Pages responses. */
const PREVIEW_HOST = "roboscopia-dpw.pages.dev";

export function applyPreviewIndexingPolicy(request, response) {
  const hostname = new URL(request.url).hostname.toLowerCase();
  const isPreview = hostname === PREVIEW_HOST || hostname.endsWith("." + PREVIEW_HOST);
  if (!isPreview) return response;

  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex, nofollow");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}
