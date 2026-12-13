/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // Ship the committed JSON projection with the chat function so the retrieval module can
    // read it at runtime on Vercel (ADR-0003).
    outputFileTracingIncludes: {
      "/api/chat": ["./data/onet/*.json", "./data/bls-oews/*.json", "./data/spf/*.json"],
    },
  },
};

export default nextConfig;
