import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['pg'],
  experimental: {
    // Allow larger mock file uploads through server actions / route handlers
  },
};

export default nextConfig;
