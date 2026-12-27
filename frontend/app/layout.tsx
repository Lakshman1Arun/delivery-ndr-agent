import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Dellivery NDR Rescue',
  description: 'AI-powered delivery failure resolution for D2C brands',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
