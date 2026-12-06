import { applyPreviewIndexingPolicy } from "../scripts/preview-indexing-policy.mjs";

/** Apply noindex at the HTTP layer to every Cloudflare Pages Preview hostname. */
export async function onRequest({ request, next }) {
  const response = await next();
  return applyPreviewIndexingPolicy(request, response);
}
