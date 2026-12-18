import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@omalingo/domain', '@omalingo/design-tokens'],
  poweredByHeader: false,
};

export default nextConfig;
