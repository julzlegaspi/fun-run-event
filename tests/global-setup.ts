import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { TestProject } from "vitest/node";

// Starting PGlite and running every migration takes several seconds, so do it
// once and give each test file a copy of the migrated data directory. The
// snapshot is cached by a hash of ./drizzle, so a new migration rebuilds it.

declare module "vitest" {
  export interface ProvidedContext {
    pgSnapshot: string;
  }
}

function hashDir(dir: string, hash = createHash("sha256")) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) hashDir(path, hash);
    else hash.update(name).update(readFileSync(path));
  }
  return hash;
}

export default async function setup(project: TestProject) {
  const version = JSON.parse(readFileSync("node_modules/@electric-sql/pglite/package.json", "utf8")).version;
  const key = hashDir("drizzle").update(version).digest("hex").slice(0, 16);
  const dir = join("node_modules", ".cache", "pglite");
  const snapshot = join(dir, `${key}.tar`);

  if (!existsSync(snapshot)) {
    const client = new PGlite();
    await migrate(drizzle({ client }), { migrationsFolder: "drizzle" });
    const dump = await client.dumpDataDir("none");
    await client.close();
    mkdirSync(dir, { recursive: true });
    writeFileSync(snapshot, Buffer.from(await dump.arrayBuffer()));
  }
  project.provide("pgSnapshot", snapshot);
}
