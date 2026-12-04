/**
 * Every help id the UI points at must exist, and every cross-reference inside
 * the help registry (inline links, "See also", further reading) must resolve.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { HELP } from "../src/help/index";
import { REFERENCES } from "../src/help/references";

const SPECIAL = new Set(["index", "reading"]);
const exists = (id: string) => id in HELP || SPECIAL.has(id);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.tsx?$/.test(name) ? [p] : [];
  });
}

describe("help registry", () => {
  it("has a title, area and summary on every topic", () => {
    for (const [id, t] of Object.entries(HELP)) {
      expect(t.title, id).toBeTruthy();
      expect(t.area, id).toBeTruthy();
      expect(t.summary, id).toBeTruthy();
    }
  });

  it("resolves every inline link, related topic and reading id", () => {
    const missing: string[] = [];
    for (const [id, t] of Object.entries(HELP)) {
      const text = [t.summary, ...(t.source ?? []), ...(t.method ?? []), ...(t.read ?? []), ...(t.caveats ?? [])].join("\n");
      for (const m of text.matchAll(/\[\[([\w.-]+)(?:\|[^\]]*)?\]\]/g)) if (!exists(m[1])) missing.push(`${id} → [[${m[1]}]]`);
      for (const r of t.related ?? []) if (!exists(r)) missing.push(`${id} → related ${r}`);
      for (const r of t.reading ?? []) if (!(r in REFERENCES)) missing.push(`${id} → reading ${r}`);
    }
    expect(missing).toEqual([]);
  });

  it("uses only https links in the reading catalogue", () => {
    for (const [id, r] of Object.entries(REFERENCES)) expect(r.url, id).toMatch(/^https:\/\//);
  });

  it("has a topic for every help id used in the UI", () => {
    const missing: string[] = [];
    const ids = new Set<string>();
    for (const file of sources(resolve(__dirname, "../src"))) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/\b(?:help|topic)=(?:"([\w.-]+)"|\{"([\w.-]+)"\})/g)) ids.add(m[1] ?? m[2]);
      for (const m of src.matchAll(/\bopen\("([\w.-]+)"\)/g)) ids.add(m[1]);
      for (const m of src.matchAll(/\bhelp:\s*"([\w.-]+)"/g)) ids.add(m[1]);
    }
    // Ids built from templates.
    for (const stage of ["raw", "split", "features", "model", "calibration", "replay", "decisions", "cost"]) ids.add(`pipeline.${stage}`);
    for (const id of ids) if (!exists(id)) missing.push(id);
    expect(ids.size).toBeGreaterThan(40);
    expect(missing).toEqual([]);
  });
});
