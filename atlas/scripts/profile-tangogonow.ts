#!/usr/bin/env tsx
/**
 * Throwaway profiler for the downloaded TangoGoNow SQLite snapshot
 * (atlas/data/tangogonow/tango.sqlite). Lists tables, row counts and the
 * columns of the main tables. Not committed as part of the pipeline.
 */
import { DatabaseSync } from 'node:sqlite'

const DB = 'atlas/data/tangogonow/tango.sqlite'
const db = new DatabaseSync(DB, { readOnly: true })

const tables = db
  .prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`)
  .all() as Array<{ name: string }>

console.log('TABLES & ROW COUNTS')
for (const { name } of tables) {
  const count = (db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).all() as Array<{ n: number }>)[0].n
  console.log(`  ${name.padEnd(24)} ${count}`)
}

console.log('\nCOLUMNS (main tables)')
for (const t of ['listing', 'listing_location', 'city', 'country', 'evidence']) {
  const cols = db.prepare(`PRAGMA table_info("${t}")`).all() as Array<{
    name: string
    type: string
    notnull: number
  }>
  console.log(`\n  ${t}:`)
  for (const c of cols) console.log(`    ${c.name.padEnd(18)} ${c.type.padEnd(10)} ${c.notnull ? 'NOT NULL' : ''}`)
}

console.log('\nLISTING TOPICS')
for (const r of db.prepare(`SELECT topic, status, COUNT(*) AS n FROM listing GROUP BY topic, status ORDER BY topic, n DESC`).all() as any[]) {
  console.log(`  ${r.topic.padEnd(12)} ${r.status.padEnd(10)} ${r.n}`)
}

console.log('\nLISTINGS WITH A WEBSITE')
const withSite = (db.prepare(`SELECT COUNT(*) AS n FROM listing WHERE website IS NOT NULL AND TRIM(website) != ''`).all() as any)[0].n
console.log(`  ${withSite}`)

console.log('\nSAMPLE LISTINGS WITH WEBSITES')
for (const r of db.prepare(`SELECT l.id, l.name, l.topic, l.website, ll.country_code, ll.city_label, ll.latitude, ll.longitude, c.timezone FROM listing l JOIN listing_location ll ON ll.listing_id = l.id AND ll.role = 'based_in' LEFT JOIN city c ON c.id = ll.city_id WHERE l.website IS NOT NULL AND TRIM(l.website) != '' LIMIT 8`).all() as any[]) {
  console.log(`  ${r.name} | ${r.topic} | ${r.website} | ${r.country_code} ${r.city_label ?? ''} | tz=${r.timezone ?? '—'}`)
}

console.log('\nTOP COUNTRIES (listings with website, joined via listing_location)')
for (const r of db.prepare(`SELECT ll.country_code, COUNT(DISTINCT l.id) AS n FROM listing l JOIN listing_location ll ON ll.listing_id = l.id WHERE l.website IS NOT NULL AND TRIM(l.website) != '' GROUP BY ll.country_code ORDER BY n DESC LIMIT 15`).all() as any[]) {
  console.log(`  ${r.country_code} ${r.n}`)
}

console.log('\nSAN SALVADOR / EL SALVADOR CHECK')
for (const r of db.prepare(`
  SELECT l.id, l.name, l.topic, l.website, ll.country_code, ll.city_label, c.name AS city_name, c.timezone
  FROM listing l JOIN listing_location ll ON ll.listing_id = l.id
  LEFT JOIN city c ON c.id = ll.city_id
  WHERE (ll.country_code = 'SV' OR (c.name IS NOT NULL AND c.name LIKE '%San Salvador%'))
  LIMIT 20`).all() as any[]) {
  console.log(`  ${r.name} | ${r.website} | ${r.country_code} ${r.city_name ?? r.city_label ?? ''} | tz=${r.timezone ?? '—'}`)
}
const svCount = (db.prepare(`SELECT COUNT(*) AS n FROM listing_location WHERE country_code='SV'`).all() as any)[0].n
console.log(`  listing_location rows with country_code=SV: ${svCount}`)

db.close()
