#!/usr/bin/env tsx
// Throwaway: sample names the partner-dance filter rejects, from the snapshot.
import { DatabaseSync } from 'node:sqlite'
import { isPartnerDanceBusiness } from '../lib/partner-dance'
const db = new DatabaseSync('atlas/data/tangogonow/tango.sqlite', { readOnly: true })
const rows = db.prepare(`SELECT name, topic FROM listing WHERE website IS NOT NULL`).all() as any[]
const rejected = rows.filter(r => !isPartnerDanceBusiness(r.name))
console.log(`rejected ${rejected.length} of ${rows.length}`)
const byTopic: Record<string, number> = {}
for (const r of rejected) byTopic[r.topic] = (byTopic[r.topic] ?? 0) + 1
console.log('by topic:', JSON.stringify(byTopic))
for (const r of rejected.slice(0, 30)) console.log(`  [${r.topic}] ${r.name}`)
