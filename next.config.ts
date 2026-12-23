import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['pg'],
  // `NEXT_OUTPUT=standalone` is used by packaging/build-python.sh to produce a self-contained
  // Node server (.next/standalone) that ships inside the PyPI wheel. Regular builds keep `next start`.
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  // The mock does not use next/image; excluding sharp + platform binaries keeps the PyPI wheel small.
  outputFileTracingExcludes: {
    '*': ['./node_modules/sharp/**/*', './node_modules/@img/**/*', './node_modules/@emnapi/**/*'],
  },
};

export default nextConfig;
