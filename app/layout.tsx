import type { Metadata } from 'next';
import { Fraunces, Inter } from 'next/font/google';
import './globals.css';

const serif = Fraunces({ subsets: ['latin'], variable: '--font-serif', style: ['normal', 'italic'], weight: ['400', '500'] });
const sans = Inter({ subsets: ['latin'], variable: '--font-sans' });

export const metadata: Metadata = {
  title: 'Basil & Brass Headcount',
  description: 'Upload a guest list. We invite, remind, read every reply and hand you a final headcount, with a receipt for every seat.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      <body>
        <div className="shell">
          <header className="nav">
            <a href="/" className="brand" aria-label="Basil & Brass Headcount, home">
              <span className="mark">B</span>
              <span>
                <span className="name">Basil <i>&amp;</i> Brass</span>
                <span className="sub">Headcount</span>
              </span>
            </a>
            <nav className="nav-links">
              <a href="/">New event</a>
              <a href="/demo">Demo</a>
              <a href="/evals">Accuracy</a>
              <a href="/api/health" className="hide-sm">System status</a>
            </nav>
          </header>
          {children}
          <footer className="footer">
            <span>Basil &amp; Brass Events · Pune</span>
            <span>Every seat has a receipt.</span>
          </footer>
        </div>
      </body>
    </html>
  );
}
