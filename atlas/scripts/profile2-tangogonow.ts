#!/usr/bin/env tsx
import { DatabaseSync } from 'node:sqlite'
const db = new DatabaseSync('atlas/data/tangogonow/tango.sqlite', { readOnly: true })
const q = (sql: string) => db.prepare(sql).all()
console.log('ROLES:', JSON.stringify(q(`SELECT role, COUNT(*) n FROM listing_location GROUP BY role`)))
console.log('LISTINGS WITHOUT based_in LOC:', q(`SELECT COUNT(*) n FROM listing l WHERE NOT EXISTS (SELECT 1 FROM listing_location ll WHERE ll.listing_id = l.id AND ll.role = 'based_in')`))
console.log('based_in NULL country AND NULL city_id:', q(`SELECT COUNT(*) n FROM listing_location WHERE role='based_in' AND country_code IS NULL AND city_id IS NULL`))
console.log('based_in country but no city_id:', q(`SELECT COUNT(*) n FROM listing_location WHERE role='based_in' AND country_code IS NOT NULL AND city_id IS NULL`))
console.log('city rows missing timezone:', q(`SELECT COUNT(*) n FROM city WHERE timezone IS NULL OR TRIM(timezone)=''`))
console.log('US based_in missing state_code:', q(`SELECT COUNT(*) n FROM listing_location WHERE role='based_in' AND country_code='US' AND state_code IS NULL`))
const hosts = q(`
  SELECT CASE WHEN instr(substr(website, instr(website, '//')+2), '/') > 0
              THEN substr(website, instr(website,'//')+2, instr(substr(website, instr(website,'//')+2), '/')-1)
              ELSE substr(website, instr(website,'//')+2) END AS host, COUNT(*) n
  FROM listing WHERE website IS NOT NULL AND TRIM(website) != ''
  GROUP BY host ORDER BY n DESC LIMIT 25`) as any[]
console.log('TOP WEBSITE HOSTS:')
for (const h of hosts) console.log(`  ${String(h.host).padEnd(40)} ${h.n}`)
