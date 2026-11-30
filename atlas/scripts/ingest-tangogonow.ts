#!/usr/bin/env tsx
/**
 * Ingest the public TangoGoNow community directory (SQLite snapshot) as a
 * SOURCE OF SOURCES — organizer leads (name + city + website) to seed Atlas
 * discovery. We do NOT copy their events: every listing becomes a
 * DiscoverySource candidate registered through the same canonical-URL dedupe
 * the CLI uses, and nothing is fetched during ingestion (the robots gate
 * happens at crawl time, like every source).
 *
 * The snapshot is distributed openly at https://tangogonow.com/data/
 * (atlas/data/tangogonow/tango.sqlite, gitignored).
 *
 * Resolution strategy:
 *   - The snapshot's own `city` table carries ISO country codes, coordinates
 *     AND IANA timezones, so those win wherever present. The atlas/lib token
 *     maps are the fallback: US states via AREA_TOKENS, world countries via
 *     WORLD_COUNTRY_TOKENS. A listing whose country and timezone cannot be
 *     resolved anywhere is skipped and counted — never guessed.
 *   - US city slugs end in the 2-letter state ('houston-tx'), world city
 *     slugs end in the ISO country code lowercase ('havana-cu'), so slugs
 *     stay globally unique and match DiscoveryCity conventions.
 *
 *   npx tsx atlas/scripts/ingest-tangogonow.ts [--target=production]
 */
import { DatabaseSync } from 'node:sqlite' // Node 22 built-in (ambient types in types/node-sqlite.d.ts)

import { createPrisma, type AtlasTarget } from '../lib/db'
import { Atlas } from '../lib/pipeline'
import { AREA_TOKENS, WORLD_COUNTRY_TOKENS } from '../lib/channels'
import { canonicalUrl } from '../lib/dedupe'
import { isPartnerDanceBusiness } from '../lib/partner-dance'

const DB_FILE = 'atlas/data/tangogonow/tango.sqlite'
const CENSUS_VIA = 'CENSUS_TANGOGONOW'

const target: AtlasTarget = process.argv.includes('--target=production') ? 'production' : 'local'
const prisma = createPrisma(target)
const atlas = new Atlas({ prisma })

/** Hosts that are social profiles, not an organizer's own site — skipped. */
const SOCIAL_HOSTS = new RegExp(
  '(^|\\.)(facebook\\.com|instagram\\.com|twitter\\.com|x\\.com|youtube\\.com|tiktok\\.com|' +
  'whatsapp\\.com|t\\.me|telegram\\.me|meetup\\.com|linktr\\.ee|venmo\\.com|paypal\\.com|' +
  'eventbrite\\.com|maps\\.app\\.goo\\.gl|wa\\.me)$',
  'i'
)

function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

interface LocationRow {
  listing_name: string
  website: string
  country_code: string | null
  city_id: number | null
  city_label: string | null
  state_code: string | null
  city_name: string | null
  city_country: string | null
  city_timezone: string | null
}

const stats = {
  rowsRead: 0,
  withWebsite: 0,
  registered: 0,
  deduped: 0,
  skippedSocial: 0,
  skippedNoLocation: 0,
  skippedNoCity: 0,
  skippedUnknownCountry: 0,
  skippedNotPartnerDance: 0,
  citiesCreated: 0,
}

/** Snapshot country table: ISO code → name (the ISO authority for 130 countries). */
const countryNames = new Map<string, string>()

function isSocialOnly(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return SOCIAL_HOSTS.test(host)
  } catch {
    return true // unparseable URL is not a usable source
  }
}

function resolveCity(row: LocationRow): {
  citySlug: string
  name: string
  state: string
  stateName: string
  country: string
  countryName: string
  timeZone: string
} | { skip: string } {
  const cityName = row.city_name ?? row.city_label
  const countryCode = row.country_code ?? row.city_country
  const usState = row.state_code
  const cityTz = row.city_timezone && row.city_timezone.trim() ? row.city_timezone.trim() : null

  if (countryCode === 'US') {
    const area = usState ? AREA_TOKENS[usState.toLowerCase()] : undefined
    if (!area) return { skip: 'unknownCountry' }
    if (!cityName) return { skip: 'noCity' }
    return {
      citySlug: `${slugify(cityName)}-${area.state.toLowerCase()}`,
      name: cityName,
      state: area.state,
      stateName: area.stateName,
      country: 'US',
      countryName: 'United States',
      // The snapshot's own timezone wins; the state map is the fallback.
      timeZone: cityTz ?? area.timeZone,
    }
  }

  if (!countryCode) return { skip: 'noLocation' }
  // The snapshot's own country table is the ISO authority (252 entries);
  // WORLD_COUNTRY_TOKENS is only the timezone fallback for cities whose
  // snapshot row carries no timezone.
  const countryName = countryNames.get(countryCode)
  if (!countryName) return { skip: 'unknownCountry' }
  if (!cityName) return { skip: 'noCity' }

  const tokenKey = Object.keys(WORLD_COUNTRY_TOKENS).find(k => WORLD_COUNTRY_TOKENS[k].country === countryCode)
  const timeZone = cityTz ?? (tokenKey ? WORLD_COUNTRY_TOKENS[tokenKey].timeZone : undefined)
  if (!timeZone) return { skip: 'unknownCountry' }

  return {
    citySlug: `${slugify(cityName)}-${countryCode.toLowerCase()}`,
    name: cityName,
    state: countryCode,
    stateName: countryName,
    country: countryCode,
    countryName,
    timeZone,
  }
}

async function main() {
  const db = new DatabaseSync(DB_FILE, { readOnly: true })

  // The snapshot's country table is the ISO authority for country names.
  for (const c of db.prepare(`SELECT code, name FROM country WHERE code IS NOT NULL`).all() as any[]) {
    countryNames.set(String(c.code), String(c.name))
  }

  // One location row per listing: its `based_in` home when it has one, else
  // the first location that carries a country (teaches_in / serves_area etc).
  const rows = db
    .prepare(
      `
      SELECT l.name AS listing_name, l.website AS website,
             ll.country_code AS country_code, ll.city_id AS city_id,
             ll.city_label AS city_label, ll.state_code AS state_code,
             c.name AS city_name, c.country_code AS city_country, c.timezone AS city_timezone
      FROM listing l
      LEFT JOIN listing_location ll ON ll.listing_id = l.id
        AND ll.role = (
          SELECT role FROM listing_location ll2
          WHERE ll2.listing_id = l.id
          ORDER BY CASE ll2.role
            WHEN 'based_in' THEN 0 WHEN 'organizes_in' THEN 1 WHEN 'teaches_in' THEN 2
            WHEN 'serves_area' THEN 3 ELSE 4 END,
            ll2.rowid
          LIMIT 1
        )
      LEFT JOIN city c ON c.id = ll.city_id
      ORDER BY l.id
      `
    )
    .all() as unknown as LocationRow[]

  // Preload the registry: skip work we know is a duplicate before any roundtrip.
  const existingUrls = new Set(
    (await prisma.discoverySource.findMany({ select: { url: true } })).map(s => s.url)
  )
  const existingCitySlugs = new Set(
    (await prisma.discoveryCity.findMany({ select: { slug: true } })).map(c => c.slug)
  )

  console.log(`Ingesting TangoGoNow organizer leads → ${target}. ${rows.length} listing(s) with a resolved location join.`)
  stats.rowsRead = rows.length

  const newCitiesByCountry = new Map<string, number>()
  const newSourcesByCountry = new Map<string, number>()

  for (const row of rows) {
    const website = row.website?.trim()
    if (!website) continue
    stats.withWebsite++

    if (isSocialOnly(website)) {
      stats.skippedSocial++
      continue
    }
    if (!row.country_code && !row.city_id) {
      stats.skippedNoLocation++
      continue
    }

    const city = resolveCity(row)
    if ('skip' in city) {
      if (city.skip === 'noCity') stats.skippedNoCity++
      else if (city.skip === 'noLocation') stats.skippedNoLocation++
      else stats.skippedUnknownCountry++
      continue
    }
    if (!isPartnerDanceBusiness(row.listing_name)) {
      stats.skippedNotPartnerDance++
      continue
    }

    // DiscoveryCity upsert — status ACTIVE per the census policy.
    let cityRecord = existingCitySlugs.has(city.citySlug)
      ? await prisma.discoveryCity.findUnique({ where: { slug: city.citySlug } })
      : null
    if (!cityRecord) {
      cityRecord = await prisma.discoveryCity.create({
        data: {
          slug: city.citySlug,
          name: city.name,
          state: city.state,
          stateName: city.stateName,
          country: city.country,
          timeZone: city.timeZone,
          priority: 500, // census cities queue after the curated metros
          status: 'ACTIVE',
          notes: `Census city from the public TangoGoNow community directory (${city.countryName}).`,
        },
      })
      existingCitySlugs.add(city.citySlug)
      stats.citiesCreated++
      newCitiesByCountry.set(city.country, (newCitiesByCountry.get(city.country) ?? 0) + 1)
    }

    const canonical = canonicalUrl(website)
    if (existingUrls.has(canonical)) {
      stats.deduped++
      continue
    }
    await atlas.registerSource({
      url: website,
      organizationName: row.listing_name,
      cityId: cityRecord.id,
      sourceCategory: 'EVENT_ORG',
      sourceType: 'HTML',
      supportedStyles: ['Tango'],
      discoveredVia: CENSUS_VIA,
      notes: 'Organizer lead from the public TangoGoNow community directory.',
    })
    existingUrls.add(canonical)
    stats.registered++
    newSourcesByCountry.set(city.country, (newSourcesByCountry.get(city.country) ?? 0) + 1)
  }

  const top = (m: Map<string, number>) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15)

  console.log('')
  console.log('Rows read                    ', stats.rowsRead)
  console.log('With website                 ', stats.withWebsite)
  console.log('Sources registered           ', stats.registered)
  console.log('Canonical-URL dedupes        ', stats.deduped)
  console.log('Cities created               ', stats.citiesCreated)
  console.log('Skipped: social-only site    ', stats.skippedSocial)
  console.log('Skipped: no location         ', stats.skippedNoLocation)
  console.log('Skipped: no city name        ', stats.skippedNoCity)
  console.log('Skipped: unknown country     ', stats.skippedUnknownCountry)
  console.log('Skipped: not partner dance   ', stats.skippedNotPartnerDance)
  console.log('')
  console.log('NEW CITIES BY COUNTRY (top 15)')
  for (const [cc, n] of top(newCitiesByCountry)) console.log(`  ${cc.padEnd(4)} ${n}`)
  console.log('')
  console.log('NEW SOURCES BY COUNTRY (top 15)')
  for (const [cc, n] of top(newSourcesByCountry)) console.log(`  ${cc.padEnd(4)} ${n}`)

  // San Salvador / El Salvador check — the task explicitly asks for it.
  console.log('')
  console.log('EL SALVADOR (SV) CHECK')
  const svSources = await prisma.discoverySource.findMany({
    where: { city: { country: 'SV' } },
    include: { city: true },
  })
  for (const s of svSources) {
    console.log(`  ✓ ${s.organizationName} — ${s.city?.slug} (${s.city?.timeZone}) ${s.url}`)
  }
  if (svSources.length === 0) console.log('  (no SV sources registered)')

  db.close()
}

main()
  .catch(error => {
    console.error(`\n  ✗ ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
