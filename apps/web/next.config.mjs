/** @type {import("next").NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Workspace packages ship TypeScript source; Next compiles them.
  transpilePackages: ["@storyforge/shared"],
  output: "standalone",
  // Verification builds use a separate folder so they never overwrite a running dev server's .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Fixed-name brand files in public/ (fingerprinted /_next/static files are already immutable).
  async headers() {
    return [
      {
        source:
          "/:file(favicon\\.ico|favicon\\.svg|favicon-16x16\\.png|favicon-32x32\\.png|apple-touch-icon\\.png|icon-192\\.png|icon-512\\.png|icon-maskable-192\\.png|icon-maskable-512\\.png|safari-pinned-tab\\.svg|og-image\\.png|site\\.webmanifest)",
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
        ],
      },
    ];
  },
};

export default nextConfig;
