/**
 * Vercel Function entry point.
 *
 * Vite builds the static site; Vercel auto-detects this file in `/api` and
 * serves it at POST /api/rag-lead. The shared implementation lives in
 * `server/ragLead.ts` so the local Vite dev server can run the exact same
 * handler (see vite.config.js).
 */

import { handleRagLead } from "../server/ragLead.ts";

export default {
  fetch: handleRagLead,
};
