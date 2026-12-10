/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,

  /**
   * Dev and production must not share a build directory.
   *
   * Running `next build` (or `just build`) while `next dev` is live otherwise
   * overwrites the chunks the dev server's client manifest points at. The
   * symptom is a runtime `TypeError: Cannot read properties of undefined
   * (reading 'call')` on the next refresh, then an unstyled page because the
   * CSS chunk 404s.
   *
   * `just -f frontend/Justfile dev` sets NEXT_DIST_DIR=.next-dev, so the two
   * can run side by side; production keeps the default `.next`.
   */
  distDir: process.env.NEXT_DIST_DIR || '.next',
};

export default nextConfig;
