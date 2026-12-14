/** @type {import('next').NextConfig} */
const nextConfig = {
  async rewrites() {
    const backendUrl = (process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
      {
        source: "/bank/api/:path*",
        destination: `${backendUrl}/bank/api/:path*`,
      },
      {
        source: "/vqr/api/:path*",
        destination: `${backendUrl}/vqr/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
