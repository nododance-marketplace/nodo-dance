#!/usr/bin/env tsx
// Throwaway: list PASS/accepted candidates from the census-derived crawl.
import { createPrisma, type AtlasTarget } from '../lib/db'
const prisma = createPrisma((process.argv.includes('--target=production') ? 'production' : 'local') as AtlasTarget)

async function main() {
  const candidates = await prisma.candidateEvent.findMany({
    where: { source: { url: { contains: 'bostontango' } }, qaStatus: 'PASS' },
    include: { source: true },
    orderBy: { createdAt: 'desc' },
    take: 10,
  })
  console.log(`${candidates.length} PASS candidate(s)`)
  for (const c of candidates) {
    console.log(`  ✓ "${c.title.slice(0, 64)}" — city=${c.city ?? '—'} venue=${c.venueName ?? '—'} date=${c.localDate ?? c.startDateTime?.toISOString().slice(0, 10) ?? '—'} conf=${c.confidence.toFixed(2)} source=${c.source.url}`)
  }
  await prisma.$disconnect()
}
main()
