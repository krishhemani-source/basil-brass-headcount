import type { Metadata } from 'next';
import { Icon } from '../ui/icons';

export const metadata: Metadata = {
  title: 'Demo · Basil & Brass Headcount',
  description: 'A two-minute walkthrough: upload, validation, AI-read replies, reminders, close, waitlist, escalation and the final report.',
};

export default function DemoPage() {
  return (
    <main>
      <section className="event-head" style={{ gridTemplateColumns: '1fr' }}>
        <div>
          <div className="eyebrow">Demo · 2 minutes</div>
          <h1>See it work, end to end</h1>
          <p className="muted" style={{ maxWidth: 680, margin: 0 }}>
            Recorded on this live site: a broken file is caught, a 12-guest event runs on the practice clock (replies, a follow-up question, an opt-out, a
            prompt-injection attempt), the deadline allocates 8 seats, waitlists the rest, escalates a silent VIP and emails the host the final report. Then a real
            Gmail event and the accuracy scores.
          </p>
        </div>
      </section>
      <div className="card" style={{ padding: 10, overflow: 'hidden' }}>
        <video controls playsInline preload="metadata" style={{ width: '100%', display: 'block', borderRadius: 10, background: '#111' }} poster="">
          <source src="/demo/basil-brass-demo.mp4" type="video/mp4" />
          <track kind="captions" src="/demo/basil-brass-demo.vtt" srcLang="en" label="English (full narration)" />
        </video>
      </div>
      <p className="small muted" style={{ marginTop: 12, display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <a href="/demo/basil-brass-demo.mp4" download>{Icon.download(14)} Download the MP4</a>
        <a href="/">{Icon.arrow(14)} Try it yourself</a>
      </p>
    </main>
  );
}
