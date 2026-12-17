/**
 * Keeps app/data/product-changes.json, each product's last-changed day and its record's fingerprint, in step with
 * product-catalog.json. See app/lib/product-changes.ts for why the days are stored. On main,
 * .github/workflows/product-dates.yml runs `--from-git` whenever the catalog changes there, so nobody needs to run it.
 *
 *   npm run product-dates                 a changed or new product's day becomes today (UTC); removed ones go
 *   npm run product-dates -- --from-git   every day rebuilt from the catalog's history on this branch (needs a full clone)
 *   npm run product-dates -- --check      change nothing; name what is out of date, and exit 1 if anything is
 *
 * Only products the sitemap lists (getAllProducts: not archived, not agent-only) get a day.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getAllProducts } from "@/app/lib/catalog";
import {
  PRODUCT_CHANGES_FILE,
  catalogRecords,
  currentCatalogRecords,
  productRecordFingerprint,
  type ProductChange,
} from "@/app/lib/product-changes";

type Changes = Record<string, ProductChange>;

const root = process.cwd();
const file = path.join(root, PRODUCT_CHANGES_FILE);

const readChanges = (): Changes => (fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Changes) : {});

function writeChanges(changes: Changes): void {
  const sorted = Object.fromEntries(Object.entries(changes).sort(([a], [b]) => (a < b ? -1 : 1)));
  fs.writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
}

const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

/**
 * Each product's last change from git: the catalog at every commit on this branch's own line (first parent, so a
 * merged pull request counts on the day it landed), oldest first. A product's day is the commit day (UTC) where its
 * record last took a fingerprint unlike the one before.
 */
function changesFromGit(): Changes {
  if (git("rev-parse", "--is-shallow-repository").trim() === "true") {
    throw new Error("This clone is shallow, so the catalog's history is cut short. Run `git fetch --unshallow` first.");
  }
  const commits = git("log", "--first-parent", "--reverse", "--format=%H %cI", "HEAD", "--", "product-catalog.json")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha, date] = line.split(" ");
      return { sha, day: new Date(date).toISOString().slice(0, 10) };
    });
  const changes: Changes = {};
  for (const { sha, day } of commits) {
    let catalog: unknown;
    try {
      catalog = JSON.parse(git("show", `${sha}:product-catalog.json`));
    } catch {
      continue; // a commit whose catalog doesn't read as JSON tells nothing
    }
    catalogRecords(catalog).forEach((record, handle) => {
      const fingerprint = productRecordFingerprint(record);
      if (changes[handle]?.fingerprint !== fingerprint) changes[handle] = { day, fingerprint };
    });
  }
  return changes;
}

/** The stored changes brought up to today's catalog: a changed or new product takes `today`; a product no longer listed goes. */
export function updatedChanges(stored: Changes, today: string): { changes: Changes; moved: string[] } {
  const records = currentCatalogRecords();
  const changes: Changes = {};
  const moved: string[] = [];
  for (const { handle } of getAllProducts()) {
    const record = records.get(handle);
    if (!record) continue;
    const fingerprint = productRecordFingerprint(record);
    const kept = stored[handle];
    if (kept?.fingerprint === fingerprint) {
      changes[handle] = kept;
    } else {
      changes[handle] = { day: today, fingerprint };
      moved.push(handle);
    }
  }
  return { changes, moved };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(root, "scripts/product-dates.ts");
if (isMain) {
  const args = process.argv.slice(2);
  const today = new Date().toISOString().slice(0, 10);
  const stored = args.includes("--from-git") ? changesFromGit() : readChanges();
  const { changes, moved } = updatedChanges(stored, today);
  const removed = Object.keys(readChanges()).filter((handle) => !(handle in changes));
  if (args.includes("--check")) {
    const stale = Object.keys(changes).filter((handle) => moved.includes(handle));
    for (const handle of stale) console.log(`${handle}: its record changed, or it has no day yet`);
    for (const handle of removed) console.log(`${handle}: no longer listed`);
    process.exit(stale.length + removed.length > 0 ? 1 : 0);
  }
  writeChanges(changes);
  console.log(`${PRODUCT_CHANGES_FILE}: ${Object.keys(changes).length} products; dated today (${today}): ${moved.join(", ") || "none"}`);
}
