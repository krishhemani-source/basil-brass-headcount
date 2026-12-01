import { istDateTime, istTime } from './time';
import type { ClarifyAsk } from './types';

export interface Email { subject: string; text: string }

const tag = (eventId: string) => `[${eventId || 'NO-EVENT-ID'}]`;
const hi = (name: string) => `Hi ${name?.trim().split(/\s+/)[0] || 'there'},`;
const SIGN = '\n\nWarmly,\nThe Basil & Brass team';
const by = (closeAt: number) => `${istTime(closeAt)} IST on ${istDateTime(closeAt).split(',')[0]}`;

export function inviteEmail(eventId: string, eventName: string, name: string, closeAt: number): Email {
  return {
    subject: `${tag(eventId)} You're invited: ${eventName}`,
    text: `${hi(name)}

We'd love to have you at ${eventName}.

To save your seat, just hit reply and tell us, in your own words:
- whether you can make it
- if you're bringing anyone, and how many
- any dietary needs (yours and your guests')

Something like "Yes! Coming with my wife, she's vegetarian" is perfect.

Please reply by ${by(closeAt)}. Seats are limited, so an early reply really helps.${SIGN}`,
  };
}

export function reminderEmail(eventId: string, eventName: string, name: string, n: number, closeAt: number): Email {
  return {
    subject: `${tag(eventId)} ${n === 1 ? 'Reminder' : 'Reminder 2'}: please RSVP for ${eventName}`,
    text: `${hi(name)}

${n === 1 ? `Just a gentle nudge: we haven't heard from you about ${eventName} yet, and we'd hate for you to miss out.` : `Last call for ${eventName}! RSVPs close at ${istTime(closeAt)} IST.`}

A one-line reply is all we need:
- are you coming?
- how many people are you bringing, if any?
- any dietary needs?

Please reply by ${by(closeAt)}.${SIGN}`,
  };
}

export function clarifyEmail(eventId: string, eventName: string, name: string, ask: ClarifyAsk, closeAt: number): Email {
  const q =
    ask === 'party_size'
      ? `Thank you, we're so glad you can join us at ${eventName}! One quick thing so we can set the table: how many people are you bringing, not counting yourself?

A number is perfect, for example "2", or "just me".`
      : `Thank you for getting back to us about ${eventName}. We want to be sure we've read your reply correctly, so could you confirm whether you'll be joining us?

A simple "yes" or "no" is perfect.`;
  return {
    subject: `${tag(eventId)} Quick question about your RSVP for ${eventName}`,
    text: `${hi(name)}

${q}

If we don't hear back by ${by(closeAt)}, we'll mark you as not attending so we can offer the seat to someone else.${SIGN}`,
  };
}

export function waitlistEmail(eventId: string, eventName: string, name: string): Email {
  return {
    subject: `${tag(eventId)} You're on the waitlist for ${eventName}`,
    text: `${hi(name)}

Thank you for your reply. ${eventName} filled up faster than we expected, so you're on our waitlist for now.

This means you do NOT have a confirmed seat yet. Please don't travel to the venue unless we write to you to confirm one.

We're truly sorry, and we'll be in touch the moment a seat opens up.${SIGN}`,
  };
}

export function escalationEmail(eventId: string, eventName: string, guestId: string, name: string, email: string, auditUrl: string): Email {
  return {
    subject: `${tag(eventId)} ESCALATION [${guestId}]`,
    text: `VIP guest ${guestId} (${name || 'no name'}, ${email}) did not reply to the RSVP for ${eventName} before the window closed.

They are NOT included in the headcount. Whether to follow up personally or hold a seat is your call.

Audit: ${auditUrl}`,
  };
}

export function reportEmailSubject(eventId: string): string {
  return `${tag(eventId)} Final headcount`;
}

export function rejectionEmail(eventId: string | null, errors: { code: string; sheet: string | null; row: number | null; message: string }[], filename: string): Email {
  const lines = errors.map((e, i) => `${i + 1}. [${e.code}]${e.sheet ? ` sheet "${e.sheet}"` : ''}${e.row ? ` row ${e.row}` : ''}: ${e.message}`);
  return {
    subject: `${tag(eventId ?? '')} Upload rejected`,
    text: `We couldn't accept your guest list (${filename || 'unnamed file'}), so no guests have been emailed yet.

Please fix the ${errors.length === 1 ? 'problem' : `${errors.length} problems`} below and upload the file again:

${lines.join('\n')}${SIGN}`,
  };
}
