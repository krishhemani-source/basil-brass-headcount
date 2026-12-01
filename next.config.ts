import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Node-only libraries: load them at runtime instead of bundling.
  serverExternalPackages: ['exceljs', '@electric-sql/pglite', 'nodemailer', 'imapflow', 'mailparser'],
};

export default nextConfig;
