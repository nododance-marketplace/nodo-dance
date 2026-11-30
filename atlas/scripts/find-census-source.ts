#!/usr/bin/env tsx
// Throwaway: production diagnostics for the census sources.
import { createPrisma, type AtlasTarget } from '../lib/db'
const prisma = createPrisma((process.argv.includes('--target=production') ? 'production' : 'local') as AtlasTarget)

async function main() {
  const census = await prisma.discoverySource.count({ where: { discoveredVia: 'CENSUS_TANGOGONOW' } })
  console.log('census sources:', census)
  const total = await prisma.discoverySource.count()
  console.log('total sources:', total)
  const needle = process.argv.slice(2).filter(a => !a.startsWith('--'))[0] ?? ''
  const sample = await prisma.discoverySource.findMany({
    where: needle
      ? { discoveredVia: 'CENSUS_TANGOGONOW', url: { contains: needle } }
      : { discoveredVia: 'CENSUS_TANGOGONOW' },
    select: { id: true, url: true, domain: true, city: { select: { slug: true } } },
    take: 10,
  })
  for (const s of sample) console.log(`  ${s.id}  ${s.domain}  ${s.url}  (${s.city?.slug ?? '—'})`)
  await prisma.$disconnect()
}
main()
