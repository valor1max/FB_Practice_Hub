// ============================================================================
// web/next.config.ts — ships WITH the scaffold; keep this one, not the
// generated one. (`rsync --ignore-existing` in the setup steps keeps ours.)
// ============================================================================
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // output: "standalone" makes `next build` emit .next/standalone/server.js
  // plus ONLY the node_modules files the server actually imports. The
  // container image copies that folder and nothing else: roughly a tenth
  // of a full node_modules, which matters on a Pi's storage and pull time.
  output: "standalone",

  // GOTCHA (tested): create-next-app 16.4 generates a config with
  //   cacheComponents: true
  // which rejects `export const dynamic = "force-dynamic"`, used by every
  // console page ("Route segment config 'dynamic' is not compatible with
  // nextConfig.cacheComponents"). Every page here renders per-request data
  // for the practice in the cookie, so component caching would buy nothing.
  // Leaving it unset keeps the pages as they were written.
};

export default nextConfig;
