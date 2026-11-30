// Minimal ambient declaration for Node 22's built-in sqlite module.
// The repo's @types/node is v20, which predates node:sqlite; the ingest
// scripts only use this tiny surface.
declare module 'node:sqlite' {
  export class DatabaseSync {
    constructor(path: string, options?: { readOnly?: boolean })
    prepare(sql: string): { all(...params: unknown[]): unknown[]; get(...params: unknown[]): unknown }
    close(): void
  }
}
