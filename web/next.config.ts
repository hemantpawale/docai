import type { NextConfig } from "next";

const rawBackendOrigin = process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:8010";
const backendOrigin = rawBackendOrigin.startsWith("http://") || rawBackendOrigin.startsWith("https://")
  ? rawBackendOrigin
  : `http://${rawBackendOrigin}`;

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${backendOrigin}/api/v1/:path*`,
      },
    ];
  },
  webpack: (config) => {
    config.resolve.alias.canvas = false;
    return config;
  },
};

export default nextConfig;
