import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@omalingo/domain', '@omalingo/design-tokens', '@omalingo/content'],
  poweredByHeader: false,
};

export default nextConfig;
