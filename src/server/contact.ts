import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { env } from 'cloudflare:workers'
import { site } from '../config/site'
import { enquirySchema } from '../lib/enquiry'

const attempts = new Map<string, { count: number; until: number }>()
const interval = 15 * 60_000
let nextSweep = 0

function admit(peer: string) {
  const now = Date.now()
  if (now >= nextSweep) {
    for (const [key, bucket] of attempts)
      if (bucket.until <= now) attempts.delete(key)
    nextSweep = now + 60_000
  }
  const existing = attempts.get(peer)
  const bucket =
    existing && existing.until > now
      ? existing
      : { count: 0, until: now + interval }
  if (bucket.count >= 4 || (!existing && attempts.size >= 10000)) return false
  bucket.count++
  attempts.set(peer, bucket)
  return true
}

const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ').trim()

export const sendEnquiry = createServerFn({ method: 'POST' })
  .validator(enquirySchema)
  .handler(async ({ data }): Promise<'sent' | 'limited' | 'failed'> => {
    if (data.website) return 'sent'
    // cf-connecting-ip is set by Cloudflare's edge and cannot be spoofed.
    if (!admit(getRequestHeader('cf-connecting-ip') || 'local'))
      return 'limited'
    const text = [
      `${site.contact.name}: ${data.name}`,
      `${site.contact.email}: ${data.email}`,
      `${site.contact.needs} ${data.services.join(', ') || '—'}`,
      `${site.contact.budget}: ${data.budget || site.contact.budgets[0]}`,
      '',
      data.message,
    ].join('\n')
    try {
      await env.EMAIL.send({
        from: { name: site.name, email: env.CONTACT_FROM },
        to: env.CONTACT_TO || site.email,
        replyTo: { name: oneLine(data.name), email: data.email },
        subject: `${site.name} · ${oneLine(data.name)}`,
        text,
      })
      return 'sent'
    } catch (error) {
      console.error(
        'Contact form: email send failed',
        (error as { code?: string }).code ?? '',
        error,
      )
      return 'failed'
    }
  })
