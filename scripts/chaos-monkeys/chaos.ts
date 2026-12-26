/**
 * A-OK Chaos Monkeys: the daily drop, made on this Mac with the Claude and ChatGPT logins it already has.
 * No API keys, no CI. See README.md.
 *
 *   chaos draft [--count 6] [--date RUN] [--force] [--zingers]  brief, illustrate, compose, judge, contact sheet (~10 min)
 *               [--redo RUN-N,…] [--styles stencil,…]       redo drafts with the owner's notes first, then use these styles
 *               [--theme "machine payments, sharding, …"]   take every new draft's idea from this theme
 *   chaos status [--date RUN]                                the latest drafts, their scores, and what shipped
 *   chaos judge [--date RUN]                                 re-score a run's drafts and rebuild its contact sheet
 *   chaos review [--date RUN[,RUN…]] --out DIR               export runs for the feedback page (index.html, drafts.json, img/)
 *   chaos feedback FILE.json [--date RUN]                    import keep/reject verdicts and notes; future briefs learn from them
 *   chaos print [3 5:tee 6:hoodie] [--date RUN] [--force] [--drop Blue,Navy]  print files, mockups, copy for drafts ticked Print
 *   chaos sell RUN-N[:tee|:hoodie] … [--dry-run] [--no-stripe] [--no-push] [--force]  put printed drafts on Stripe and the shop
 *   chaos archive --all | RUN … | RUN-N …                    copy concepts and print files to the private archive
 *   chaos stripe [--dry-run]                                 give every catalog product missing from Stripe its product and prices
 *   chaos taste [--show]                                     re-distill (or show) TASTE.md, the rules every review adds up to
 *   chaos ship 1 3 5 [--date RUN] [--branch main] [--no-push]  publish drafts: lint, build, commit, push
 *   chaos unpublish 0007 [--branch main] [--no-push]         take a published monkey down
 *   chaos pause | resume                                     stop or restart the daily job
 *   chaos install | uninstall                                the daily job (9:07 and at login) and the /chaos-monkeys skill
 *
 * RUN is a date (2026-10-01), or a date with a label for an extra batch that leaves the daily run alone
 * (2026-10-01-apparel). Without --date, commands use the latest run. --zingers adds a draft that riffs on the day's
 * Zingers story; it is off by default.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ASTRA_JOBS,
  IMAGE_SIZE,
  CATALOG_PATH,
  IMAGE_DIR,
  LOGS_DIR,
  MANIFEST_PATH,
  MERCH_DIR,
  PAUSE_FILE,
  PRODUCT_IMAGE_DIR,
  REFERENCE_IMAGES,
  RUNS_DIR,
  SITE_DIR,
  STATE_DIR,
  TASTE_FILE,
  TOOL_DIR,
  log,
  notify,
  pngInfo,
  pool,
  run,
  runOrThrow,
  setLogFile,
  today,
  readStyles,
  type Brief,
  type Draft,
  type Engine,
  type Feedback,
  type ManifestEntry,
  type Run,
} from "./lib/config.ts";
import { distillTaste, judgeDrafts, judgeKeying, judgeLightInk, judgeMockups, writeBriefs, writeProductCopy, type FeedbackLine, type Redo, type StyleScores } from "./lib/claude.ts";
import { AstraUnavailable, allOverMockup, illustrate, lightInk, mockup } from "./lib/astra.ts";
import { AI_GENERATED, markPhoto } from "./lib/ai-photo.ts";
import { allMerch, printfulDesign, syncToArchive, type ArchiveWork } from "./lib/printfiles.ts";
import { upscale } from "./lib/upscale.ts";
import {
  ALL_OVER_BLANKS,
  ALL_OVER_COLOR,
  BLANKS,
  GARMENT_KINDS,
  TILE,
  printfulAllOver,
  type AllOverProduct,
  PRINT_DPI,
  SHOP_COLORS,
  addToStripe,
  catalogNode,
  idAllocator,
  loadMerch,
  merchDir,
  MAX_HARD_TO_SEE,
  matchesGround,
  dropForeignStripeIds,
  missingFromStripe,
  stripeMode,
  printfulNotes,
  prefersLightInk,
  printfulCatalog,
  saveMerch,
  type Catalog,
  type CatalogNode,
  type GarmentKind,
  type Merch,
  type MerchProduct,
  type Mockup,
  type ShopColor,
} from "./lib/merch.ts";
import { putOnSale } from "./lib/on-sale.ts";
import { printWidth } from "./lib/print-canvas.ts";
import { ensureFonts, openRenderer, type Renderer } from "./lib/renderer.ts";
import { fetchTopic } from "./lib/zingers.ts";
import {
  commitAndPush,
  discardChanges,
  imagePath,
  listTeeFiles,
  publishedOn,
  readManifest,
  syncSite,
  makePhoneCopies,
  verifySite,
  waitForDeploy,
  writeManifest,
} from "./lib/publish.ts";

/** The checkout this copy of the tool lives in; reference art is read from its public/ folder. */
const CHECKOUT = path.resolve(TOOL_DIR, "..", "..");
const BADGE = "images/a-ok-suprised.jpg";
/** Each product's sitemap date, as `npm run product-dates` writes it (PRODUCT_CHANGES_FILE in app/lib/product-changes.ts). */
const PRODUCT_DATES_PATH = "app/data/product-changes.json";
const LAUNCHD_LABEL = "shop.a-ok.chaos-monkeys";
const PLIST = path.join(os.homedir(), "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
const SKILL_TARGET = path.join(os.homedir(), ".claude", "skills", "chaos-monkeys", "SKILL.md");

const CREDITS: Record<Engine, string> = {
  hybrid: "Illustrated by GPT-6-Astra, art-directed by Claude",
  astra: "Illustrated by GPT-6-Astra from a brief by Claude",
  code: "Composed in code by Claude around the A-OK badge",
};

/* ------------------------------------------------------------------ small helpers */

type Options = { positional: string[]; flags: Map<string, string | true> };

function parseArgs(argv: string[]): Options {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) positional.push(arg);
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--") && ["--count", "--date", "--branch", "--out", "--redo", "--styles", "--drop", "--theme"].includes(arg)) flags.set(arg, argv[++i]);
    else flags.set(arg, true);
  }
  return { positional, flags };
}

const flag = (options: Options, name: string): string | undefined => {
  const value = options.flags.get(name);
  return typeof value === "string" ? value : undefined;
};

/** "2026-09-29" → "SEP 29, 2026" */
function dateLabel(date: string): string {
  return new Date(`${date}T12:00:00Z`)
    .toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    .toUpperCase();
}

const RUN_ID = /^(\d{4}-\d{2}-\d{2})(?:-[a-z0-9][a-z0-9-]{0,40})?$/;

/** A run's folder: its date, or its date and a label (2026-10-01-apparel). */
function runDirFor(id: string): string {
  if (!RUN_ID.test(id)) throw new Error(`not a run: ${id} (expected YYYY-MM-DD or YYYY-MM-DD-label)`);
  return path.join(RUNS_DIR, id);
}

function dateOf(id: string): string {
  const match = id.match(RUN_ID);
  if (!match) throw new Error(`not a run: ${id}`);
  return match[1];
}

/** Fills in what runs from before the apparel briefs did not record. */
function upgradeBrief(brief: Brief): void {
  const old = brief as Partial<Brief>;
  old.style ??= brief.template ?? "poster";
  old.garment ??= "tee";
  old.garmentColor ??= "bone";
  old.placement ??= "front";
  old.printText ??= [brief.title, brief.slogan];
  old.productCopy ??= "";
  old.marketingCopy ??= "";
}

function loadRun(id: string): Run {
  const file = path.join(runDirFor(id), "run.json");
  if (!fs.existsSync(file)) throw new Error(`no drafts for ${id}; run: chaos draft`);
  const record = JSON.parse(fs.readFileSync(file, "utf8")) as Run;
  record.id = id;
  for (const d of record.drafts) upgradeBrief(d.brief);
  return record;
}

function saveRun(record: Run): void {
  fs.writeFileSync(path.join(runDirFor(record.id ?? record.date), "run.json"), `${JSON.stringify(record, null, 2)}\n`);
}

function runDates(): string[] {
  if (!fs.existsSync(RUNS_DIR)) return [];
  return fs
    .readdirSync(RUNS_DIR)
    .filter((name) => fs.existsSync(path.join(RUNS_DIR, name, "run.json")))
    .sort();
}

function latestRunId(): string {
  const dates = runDates();
  if (!dates.length) throw new Error("no drafts yet; run: chaos draft");
  return dates[dates.length - 1];
}

/** Titles drafted in the last two weeks but never shipped, so Claude does not pitch them again. */
function recentlyDrafted(id: string): string[] {
  const cutoff = Date.parse(`${dateOf(id)}T00:00:00Z`) - 14 * 86_400_000;
  return runDates()
    .filter((d) => d !== id && Date.parse(`${dateOf(d)}T00:00:00Z`) >= cutoff)
    .flatMap((d) => {
      const record = loadRun(d);
      const shipped = new Set(record.shipped.map((s) => s.draft));
      return record.drafts.filter((draft) => !shipped.has(draft.n)).map((draft) => `${draft.brief.title}: ${draft.brief.slogan}`);
    });
}

/**
 * Everything the person who picks has said, newest first: shipped drafts, keep/reject verdicts with notes, and notes
 * on whole batches. Feeds the next briefs (the last 45 days) and the style weights (all time).
 */
const readTaste = (): string | null => (fs.existsSync(TASTE_FILE) ? fs.readFileSync(TASTE_FILE, "utf8").trim() || null : null);

/** The shop's catalog entry for a handle, from the publish clone (for sold products' Printful variant ids). */
function catalogNodeFor(handle: string): CatalogNode | undefined {
  const file = path.join(SITE_DIR, CATALOG_PATH);
  if (!fs.existsSync(file)) return undefined;
  return (JSON.parse(fs.readFileSync(file, "utf8")) as Catalog).products.edges.map((e) => e.node).find((n) => n.handle === handle);
}

/** Copies work into the private archive. The work itself is done either way, so a failure is reported, not thrown. */
async function toArchive(work: ArchiveWork): Promise<void> {
  await syncToArchive({ nodeFor: catalogNodeFor, ...work }).catch((error: Error) =>
    log(`could not update the archive (${error.message.split("\n")[0]}); catch up with: chaos archive --all`),
  );
}

/** Styles drafted in the three days before run `id`, with how often. */
function recentStyles(id: string): Map<string, number> {
  const end = Date.parse(`${dateOf(id)}T12:00:00Z`);
  const counts = new Map<string, number>();
  for (const d of runDates()) {
    if (d === id) continue;
    const age = end - Date.parse(`${dateOf(d)}T12:00:00Z`);
    if (age < 0 || age > 3 * 86_400_000) continue;
    for (const draft of loadRun(d).drafts) counts.set(draft.brief.style, (counts.get(draft.brief.style) ?? 0) + 1);
  }
  return counts;
}

/** Every verdict with a note or a decision, newest first, for distilling TASTE.md. */
function allVerdicts(): { lines: FeedbackLine[]; notes: string[] } {
  const lines: FeedbackLine[] = [];
  const notes: string[] = [];
  for (const id of runDates().reverse()) {
    const record = loadRun(id);
    if (record.feedbackNote) notes.push(record.feedbackNote);
    const shipped = new Set(record.shipped.map((s) => s.draft));
    for (const d of record.drafts) {
      const verdict = shipped.has(d.n) ? "shipped" : d.feedback?.verdict;
      if (verdict) lines.push({ verdict, style: d.brief.style, title: d.brief.title, printText: d.brief.printText, note: d.feedback?.note ?? "" });
    }
  }
  return { lines, notes };
}

function pastFeedback(): { lines: FeedbackLine[]; notes: string[]; scores: StyleScores } {
  const lines: FeedbackLine[] = [];
  const notes: string[] = [];
  const scores: StyleScores = new Map();
  const cutoff = Date.now() - 45 * 86_400_000;
  for (const id of runDates().reverse()) {
    const record = loadRun(id);
    const recent = Date.parse(`${record.date}T12:00:00Z`) >= cutoff;
    if (recent && record.feedbackNote) notes.push(record.feedbackNote);
    const shipped = new Set(record.shipped.map((s) => s.draft));
    for (const d of record.drafts) {
      const verdict = shipped.has(d.n) ? "shipped" : d.feedback?.verdict;
      if (!verdict && !d.feedback?.note) continue;
      const score = scores.get(d.brief.style) ?? { keep: 0, reject: 0 };
      if (verdict === "shipped" || verdict === "keep") score.keep++;
      if (verdict === "reject") score.reject++;
      scores.set(d.brief.style, score);
      if (recent && verdict) {
        lines.push({ verdict, style: d.brief.style, title: d.brief.title, printText: d.brief.printText, note: d.feedback?.note ?? "" });
      }
    }
  }
  return { lines: lines.slice(0, 60), notes: notes.slice(0, 8), scores };
}

/** Holds a lock so the 9:07 run and a login run never overlap. */
function acquireLock(): () => void {
  const file = path.join(STATE_DIR, "draft.lock");
  fs.mkdirSync(STATE_DIR, { recursive: true });
  try {
    fs.writeFileSync(file, String(process.pid), { flag: "wx" });
  } catch {
    const pid = Number(fs.readFileSync(file, "utf8"));
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {
      alive = false;
    }
    if (alive) throw new Error(`another draft is already running (pid ${pid})`);
    fs.writeFileSync(file, String(process.pid));
  }
  return () => fs.rmSync(file, { force: true });
}

async function preflight(): Promise<void> {
  const codex = await run("codex", ["login", "status"]).catch(() => null);
  if (!codex || !/chatgpt/i.test(codex.stdout + codex.stderr)) throw new Error("Codex is not logged in with ChatGPT; run: codex login");
  const claude = await run("claude", ["--version"]).catch(() => null);
  if (!claude || claude.code !== 0) throw new Error("Claude Code is not on PATH");
}

/** What a draft becomes on the page: a house template (hybrid or badge fallback) or Astra's own poster. */
function compositionSpec(draft: Draft, label: string, date: string, format: "png" | "webp"): object {
  if (draft.engine === "astra") return { kind: "image", size: IMAGE_SIZE, format, quality: 0.88, image: `/run/${draft.image}` };
  const { brief } = draft;
  const badge = draft.engine === "code";
  return {
    kind: brief.template ?? "specimen",
    size: IMAGE_SIZE,
    format,
    quality: 0.88,
    title: brief.title,
    slogan: brief.slogan,
    label,
    date: dateLabel(date),
    colorway: brief.colorway,
    form: brief.form,
    art: badge ? `/site/${BADGE}` : `/run/${draft.cutout}`,
    artIsBadge: badge,
  };
}

/** Scores a run's drafts with Claude and renders its contact sheet. */
async function judgeAndSheet(record: Run, runDir: string, renderer: Renderer): Promise<void> {
  const date = record.date;
  const styleNames = new Map(readStyles().map((style) => [style.id, style.name]));
  const ready = record.drafts.filter((d) => d.image && !d.error);
  if (ready.length) {
    log(`judging ${ready.length} drafts…`);
    try {
      // The judge can only read files in the run directory, so the references go there, the badge first.
      const references = REFERENCE_IMAGES.map((ref, i) => {
        const name = `reference-${i + 1}${path.extname(ref)}`;
        fs.copyFileSync(path.join(CHECKOUT, ref), path.join(runDir, name));
        return name;
      });
      const results = await judgeDrafts(runDir, ready, dateLabel(date), references, readTaste());
      for (const result of results) {
        const d = record.drafts.find((x) => x.n === result.draft);
        if (d) d.judgment = result;
      }
    } catch (error) {
      log(`judging failed, drafts stay unscored: ${(error as Error).message.split("\n")[0]}`);
    }
  }
  const sheet = await renderer.render({
    kind: "sheet",
    date: record.id && record.id !== date ? `${dateLabel(date)} · ${record.id.slice(11).toUpperCase()}` : dateLabel(date),
    topic: record.topic?.headline ?? null,
    items: record.drafts.map((d) => ({
      n: d.n,
      image: d.image && !d.error ? `/run/${d.image}` : null,
      title: d.brief.title,
      engine: (styleNames.get(d.brief.style) ?? d.brief.style).toLowerCase(),
      score: d.judgment?.score ?? null,
      note: d.error ?? d.judgment?.note ?? "",
      flags: d.judgment
        ? [!d.judgment.textOk && "TEXT", !d.judgment.onModel && "OFF-MODEL", !d.judgment.rulesOk && "RULES", !d.judgment.jokeLands && "JOKE?"].filter(
            (x): x is string => Boolean(x),
          )
        : [],
      topical: d.brief.inspiration !== null,
    })),
  });
  fs.writeFileSync(path.join(runDir, "sheet.png"), sheet);
}

/* ------------------------------------------------------------------ draft */

async function draft(options: Options): Promise<void> {
  const id = flag(options, "--date") ?? today();
  const date = dateOf(id);
  const count = Math.max(2, Math.min(30, Number(flag(options, "--count") ?? 6) || 6));
  const force = options.flags.has("--force");
  const runDir = runDirFor(id);
  if (fs.existsSync(PAUSE_FILE) && !force) return log("paused; run `chaos resume` to restart the daily drafts");
  if (fs.existsSync(path.join(runDir, "run.json")) && !force) return log(`drafts for ${id} already exist: ${path.join(runDir, "sheet.png")}`);

  const release = acquireLock();
  fs.mkdirSync(runDir, { recursive: true });
  setLogFile(path.join(runDir, "log.txt"));
  try {
    await preflight();
    const published = await publishedOn("main");
    const topic = options.flags.has("--zingers") ? await fetchTopic(date) : null;
    const feedback = pastFeedback();
    // Redos: RUN-N references to drafts the owner asked to see again, with their notes.
    const redos: Redo[] = (flag(options, "--redo") ?? "")
      .split(",")
      .map((ref) => ref.trim())
      .filter(Boolean)
      .map((ref) => {
        const match = ref.match(/^(.+)-(\d+)$/);
        const source = match ? loadRun(match[1]).drafts.find((x) => x.n === Number(match[2])) : undefined;
        if (!match || !source) throw new Error(`no draft ${ref} to redo (expected RUN-N, e.g. 2026-10-09-2)`);
        return { ref, brief: source.brief, note: source.feedback?.note ?? "", judgeNote: source.judgment?.note ?? "" };
      });
    const fixedStyles = (flag(options, "--styles") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const theme = flag(options, "--theme")?.trim() || null;
    if (theme) log(`theme: ${theme}`);
    if (redos.length) log(`redoing ${redos.map((r) => `${r.brief.title} (${r.ref})`).join(", ")}`);
    log(`briefing ${count} drafts for ${id}${topic ? `; topical story: ${topic.headline}` : ""}${feedback.lines.length ? `; learning from ${feedback.lines.length} past verdicts` : ""}`);
    const briefs = await writeBriefs({
      count,
      cwd: runDir,
      published: published.map(({ id, title, slogan }) => ({ id, title, slogan })).slice(-80),
      recentlyDrafted: recentlyDrafted(id),
      topic,
      feedback: feedback.lines,
      feedbackNotes: feedback.notes,
      styleScores: feedback.scores,
      taste: readTaste(),
      recentStyles: recentStyles(id),
      redos,
      styles: fixedStyles,
      theme,
    });
    const record: Run = {
      id,
      date,
      createdAt: new Date().toISOString(),
      topic,
      drafts: briefs.map((brief, i) => ({ n: i + 1, brief, engine: brief.engine, image: null, cutout: null, error: null, seconds: 0, judgment: null })),
      shipped: [],
    };
    saveRun(record);

    // Astra illustrates, ASTRA_JOBS at a time. A usage limit stops the rest; those drafts fall back to the badge.
    const refs = REFERENCE_IMAGES.map((ref) => path.join(CHECKOUT, ref));
    let astraDown = false;
    for (const dir of ["drafts", "cutouts"]) fs.mkdirSync(path.join(runDir, dir), { recursive: true });
    log(`illustrating ${record.drafts.length} drafts, ${ASTRA_JOBS} at a time`);
    await pool(record.drafts, ASTRA_JOBS, async (d) => {
      const started = Date.now();
      if (astraDown) {
        d.engine = "code";
      } else {
        try {
          const mode = d.brief.engine === "hybrid" ? "cutout" : "print";
          const out = await illustrate(d.brief, path.join(runDir, "jobs", String(d.n)), refs, mode);
          const target = mode === "cutout" ? `cutouts/${d.n}.png` : `drafts/${d.n}.png`;
          fs.copyFileSync(out, path.join(runDir, target));
          if (mode === "cutout") d.cutout = target;
          else d.image = target;
        } catch (error) {
          if (error instanceof AstraUnavailable) {
            astraDown = true;
            d.engine = "code";
          } else d.error = (error as Error).message.split("\n")[0].slice(0, 200);
        }
      }
      d.seconds = Math.round((Date.now() - started) / 1000);
      log(`draft ${d.n} ${d.brief.title}: ${d.error ? `failed (${d.error})` : d.engine === "code" ? "badge fallback" : `illustrated in ${d.seconds}s`}`);
      saveRun(record);
    });
    if (astraDown) log("Astra hit a usage limit; the remaining drafts use the A-OK badge");

    const renderer = await openRenderer({ run: runDir, site: path.join(CHECKOUT, "public") });
    try {
      for (const d of record.drafts) {
        if (d.error || d.engine === "astra") continue;
        const png = await renderer.render(compositionSpec(d, `DRAFT ${d.n}`, date, "png"));
        d.image = `drafts/${d.n}.png`;
        fs.writeFileSync(path.join(runDir, d.image), png);
      }
      await judgeAndSheet(record, runDir, renderer);
    } finally {
      await renderer.close();
    }
    saveRun(record);

    const ok = record.drafts.filter((d) => d.image && !d.error);
    const best = [...ok].sort((a, b) => (b.judgment?.score ?? 0) - (a.judgment?.score ?? 0))[0];
    log(`contact sheet: ${path.join(runDir, "sheet.png")}`);
    await toArchive({ runs: [record], message: `Concepts for ${id}` });
    await notify(`${ok.length} drafts ready${best ? `; top pick: ${best.brief.title} (${best.judgment?.score ?? "?"}/10)` : ""}. Run /chaos-monkeys to choose.`);
  } catch (error) {
    log(`draft failed: ${(error as Error).message}`);
    await notify(`Draft failed: ${(error as Error).message.split("\n")[0].slice(0, 120)}`);
    throw error;
  } finally {
    release();
    setLogFile(null);
  }
}

/** Re-scores a day's drafts and rebuilds its sheet, e.g. after editing BRAND.md or the checker. */
async function judge(options: Options): Promise<void> {
  const id = flag(options, "--date") ?? latestRunId();
  const record = loadRun(id);
  const runDir = runDirFor(id);
  if (record.topic === undefined) record.topic = await fetchTopic(record.date);
  const renderer = await openRenderer({ run: runDir, site: path.join(CHECKOUT, "public") });
  try {
    await judgeAndSheet(record, runDir, renderer);
  } finally {
    await renderer.close();
  }
  saveRun(record);
  log(`contact sheet: ${path.join(runDir, "sheet.png")}`);
  await toArchive({ runs: [record], message: `Re-judged ${id}` });
}

/* ------------------------------------------------------------------ status */

async function status(options: Options): Promise<void> {
  const paused = fs.existsSync(PAUSE_FILE);
  const loaded = (await run("launchctl", ["print", `gui/${os.userInfo().uid}/${LAUNCHD_LABEL}`])).code === 0;
  console.log(`daily job: ${loaded ? "installed" : "not installed"}${paused ? ", PAUSED" : ""}`);
  const dates = runDates();
  if (!dates.length) return console.log("no drafts yet");
  const id = flag(options, "--date") ?? dates[dates.length - 1];
  const record = loadRun(id);
  const shipped = new Map(record.shipped.map((s) => [s.draft, s.id]));
  console.log(`drafts for ${id}: ${path.join(runDirFor(id), "sheet.png")}`);
  for (const d of record.drafts) {
    const score = d.judgment ? `${d.judgment.score}/10` : "--";
    const printOn = GARMENT_KINDS.filter((kind) => d.feedback?.print?.[kind]);
    const verdict = d.feedback?.verdict || printOn.length ? `[${[d.feedback?.verdict, printOn.length ? `print ${printOn.join("+")}` : ""].filter(Boolean).join(", ")}] ` : "";
    const state = shipped.has(d.n) ? `shipped as Nº ${shipped.get(d.n)}` : d.error ? `failed: ${d.error}` : `${verdict}${d.judgment?.note ?? ""}`;
    const tags = [d.brief.style, d.engine === "code" ? "badge" : "", d.brief.inspiration ? "zingers" : ""].filter(Boolean).join(", ");
    console.log(`  ${String(d.n).padStart(2)}. ${d.brief.title.padEnd(24)} ${score.padStart(5)}  ${tags.padEnd(24)} ${state}`);
  }
}

/* ------------------------------------------------------------------ ship and unpublish */

async function ship(options: Options): Promise<void> {
  const picks = options.positional.map(Number);
  if (!picks.length || picks.some((n) => !Number.isInteger(n) || n < 1)) throw new Error("usage: chaos ship 1 3 5");
  const id = flag(options, "--date") ?? latestRunId();
  const branch = flag(options, "--branch") ?? "main";
  const push = !options.flags.has("--no-push");
  const record = loadRun(id);
  const date = record.date;
  const runDir = runDirFor(id);
  for (const n of picks) {
    const d = record.drafts[n - 1];
    if (!d || !d.image || d.error) throw new Error(`draft ${n} of ${id} has no image to ship`);
    if (record.shipped.some((s) => s.draft === n)) throw new Error(`draft ${n} of ${id} already shipped`);
  }

  await syncSite(branch);
  const manifest = readManifest();
  let next = manifest.reduce((max, entry) => Math.max(max, Number(entry.id)), 0) + 1;
  const added: ManifestEntry[] = [];
  const renderer = await openRenderer({ run: runDir, site: path.join(CHECKOUT, "public") });
  try {
    for (const n of picks) {
      const d = record.drafts[n - 1];
      const number = String(next++).padStart(4, "0");
      const webp = await renderer.render(compositionSpec(d, `Nº ${number}`, date, "webp"));
      const target = imagePath(number);
      fs.mkdirSync(path.dirname(target.file), { recursive: true });
      fs.writeFileSync(target.file, webp);
      added.push({
        id: number,
        date,
        title: d.brief.title,
        slogan: d.brief.slogan,
        joke: d.brief.joke,
        alt: d.brief.alt,
        image: target.url,
        width: IMAGE_SIZE,
        height: IMAGE_SIZE,
        engine: d.engine,
        credit: CREDITS[d.engine],
        parents: d.brief.parents,
        ...(d.brief.inspiration ? { inspiration: d.brief.inspiration } : {}),
        style: d.brief.style,
        ...(d.brief.productCopy && d.brief.marketingCopy ? { copy: { product: d.brief.productCopy, marketing: d.brief.marketingCopy } } : {}),
      });
      log(`Nº ${number} ${d.brief.title} from draft ${n} (${Math.round(webp.length / 1024)} KB)`);
    }
  } finally {
    await renderer.close();
  }

  writeManifest([...manifest, ...added]);
  try {
    await verifySite();
  } catch (error) {
    await discardChanges();
    throw error;
  }
  const range = added.length === 1 ? `Nº ${added[0].id}` : `Nº ${added[0].id}–${added[added.length - 1].id}`;
  const message = [
    `Add Chaos Monkeys ${range}`,
    "",
    ...added.map((a) => `- Nº ${a.id} ${a.title}: ${a.slogan}`),
    "",
    `Picked by hand from the ${id} drafts. Briefs, layout, and checks by Claude; illustration by GPT-6-Astra.`,
  ].join("\n");
  const sha = await commitAndPush([MANIFEST_PATH, ...added.map((a) => imagePath(a.id).relative)], message, branch, push);
  record.shipped.push(...added.map((a, i) => ({ draft: picks[i], id: a.id, sha: push ? sha : null })));
  saveRun(record);
  await toArchive({ runs: [record], message: `Shipped ${added.map((a) => `Nº ${a.id}`).join(", ")} from ${id}` });

  if (push && branch === "main") {
    log("waiting for Vercel to deploy…");
    const url = await waitForDeploy(sha).catch((error: Error) => {
      log(error.message);
      return null;
    });
    log(url ? `deployed: ${url}` : "could not confirm the deployment; check Vercel");
  }
}

async function unpublish(options: Options): Promise<void> {
  const id = options.positional[0];
  if (!id || !/^\d{4}$/.test(id)) throw new Error("usage: chaos unpublish 0007");
  const branch = flag(options, "--branch") ?? "main";
  await syncSite(branch);
  const manifest = readManifest();
  const entry = manifest.find((m) => m.id === id);
  if (!entry) throw new Error(`Nº ${id} is not published on ${branch}`);
  writeManifest(manifest.filter((m) => m.id !== id));
  fs.rmSync(imagePath(id).file, { force: true });
  try {
    await verifySite();
  } catch (error) {
    await discardChanges();
    throw error;
  }
  await commitAndPush([MANIFEST_PATH, imagePath(id).relative], `Remove Chaos Monkey Nº ${id} ${entry.title}`, branch, !options.flags.has("--no-push"));
}

/* ------------------------------------------------------------------ review and feedback */

/**
 * Exports one or more runs for the feedback page: the page itself, drafts.json, and a WebP of each draft in img/.
 * Publish the folder as an Artifact (index.html with the rest as files); the page stores verdicts in the Artifact's
 * database, one document per draft, keyed by run and number.
 */
async function review(options: Options): Promise<void> {
  const ids = (flag(options, "--date") ?? latestRunId()).split(",").map((id) => id.trim()).filter(Boolean);
  const out = flag(options, "--out");
  if (!out) throw new Error("usage: chaos review [--date RUN[,RUN…]] --out DIR");
  const records = ids.map((id) => loadRun(id));
  const styles = new Map(readStyles().map((style) => [style.id, style.name]));
  fs.rmSync(path.join(out, "img"), { recursive: true, force: true });
  fs.mkdirSync(path.join(out, "img"), { recursive: true });
  fs.copyFileSync(path.join(TOOL_DIR, "review", "index.html"), path.join(out, "index.html"));

  const drafts = [];
  const renderer = await openRenderer({ runs: RUNS_DIR });
  try {
    for (const [i, record] of records.entries()) {
      const id = ids[i];
      const shipped = new Map(record.shipped.map((s) => [s.draft, s.id]));
      for (const d of record.drafts) {
        if (!d.image || d.error) continue;
        const image = `img/${id}-${d.n}.webp`;
        fs.writeFileSync(path.join(out, image), await renderer.render({ kind: "image", size: 900, format: "webp", quality: 0.84, image: `/runs/${id}/${d.image}` }));
        const { brief } = d;
        drafts.push({
          run: id,
          n: d.n,
          image,
          title: brief.title,
          style: styles.get(brief.style) ?? brief.style,
          garment: `${brief.garmentColor} ${brief.garment}, ${brief.placement}`,
          printText: brief.printText,
          slogan: brief.slogan,
          productCopy: brief.productCopy,
          marketingCopy: brief.marketingCopy,
          joke: brief.joke,
          topical: brief.inspiration !== null,
          score: d.judgment?.score ?? null,
          judgeNote: d.judgment?.note ?? "",
          shipped: shipped.get(d.n) ?? null,
        });
      }
    }
  } finally {
    await renderer.close();
  }
  const runs = records.map((record, i) => ({ run: ids[i], date: record.date, label: dateLabel(record.date), topic: record.topic?.headline ?? null }));
  fs.writeFileSync(path.join(out, "drafts.json"), `${JSON.stringify({ runs, drafts }, null, 2)}\n`);
  log(`review page for ${ids.join(", ")}: ${path.join(out, "index.html")} (${drafts.length} drafts)`);
}

type FeedbackFile = {
  run?: string;
  note?: string;
  items?: Array<{ run?: string; n: number; verdict?: string | null; note?: string; print?: { tee?: boolean; hoodie?: boolean } }>;
  notes?: Array<{ run: string; note: string }>;
};

/** Imports verdicts and notes from the feedback page (or a hand-written file) into each run's run.json. */
async function feedback(options: Options): Promise<void> {
  const file = options.positional[0];
  if (!file) throw new Error("usage: chaos feedback FILE.json [--date RUN]");
  const input = JSON.parse(fs.readFileSync(file, "utf8")) as FeedbackFile;
  const fallback = flag(options, "--date") ?? input.run ?? latestRunId();
  const at = new Date().toISOString();
  const records = new Map<string, Run>();
  const recordFor = (id: string) => {
    if (!records.has(id)) records.set(id, loadRun(id));
    return records.get(id) as Run;
  };
  let verdicts = 0;
  for (const item of input.items ?? []) {
    const record = recordFor(item.run ?? fallback);
    const d = record.drafts.find((x) => x.n === Number(item.n));
    if (!d) throw new Error(`run ${record.id} has no draft ${item.n}`);
    const verdict: Feedback["verdict"] = item.verdict === "keep" || item.verdict === "reject" ? item.verdict : null;
    const note = String(item.note ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
    const print = { tee: item.print?.tee === true, hoodie: item.print?.hoodie === true };
    d.feedback = verdict || note || print.tee || print.hoodie ? { verdict, note, at, ...(print.tee || print.hoodie ? { print } : {}) } : null;
    if (verdict) verdicts++;
  }
  const notes = [...(input.notes ?? []), ...(input.note ? [{ run: fallback, note: input.note }] : [])];
  for (const { run: id, note } of notes) {
    const clean = String(note ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
    if (clean) recordFor(id).feedbackNote = clean;
  }
  for (const record of records.values()) saveRun(record);
  const reviewed = [...records.values()];
  const scores = pastFeedback().scores;
  const ranked = [...scores.entries()].sort((a, b) => b[1].keep - b[1].reject - (a[1].keep - a[1].reject));
  log(`imported ${verdicts} verdicts and ${notes.length} batch notes into ${[...records.keys()].join(", ")}`);
  if (ranked.length) log(`style record (kept/rejected): ${ranked.map(([style, s]) => `${style} ${s.keep}/${s.reject}`).join(", ")}`);
  await updateTaste();
  await toArchive({ runs: reviewed, message: `Verdicts for ${reviewed.map((r) => r.id).join(", ")}` });
}

/** Re-distills TASTE.md from every verdict so far and prints it. */
async function updateTaste(): Promise<void> {
  const { lines, notes } = allVerdicts();
  if (!lines.length) return log("no verdicts yet, so no rules");
  log(`distilling the owner's rules from ${lines.length} verdicts…`);
  const taste = await distillTaste(RUNS_DIR, lines, notes);
  fs.writeFileSync(TASTE_FILE, `${taste}\n`);
  console.log(`\n${taste}\n`);
  log(`rules: ${TASTE_FILE}`);
}

/* ------------------------------------------------------------------ print and sell */

/** The product photo size, matching the shop's other garment photos (4:5). */
const PHOTO = { width: 1122, height: 1402 };

/** "3" (tee and hoodie), "3:tee" or "3:hoodie" on the command line; otherwise every draft ticked Print. */
function printPicks(options: Options, record: Run): Array<{ d: Draft; garments: GarmentKind[] }> {
  if (!options.positional.length) {
    return record.drafts
      .map((d) => ({ d, garments: GARMENT_KINDS.filter((kind) => d.feedback?.print?.[kind]) }))
      .filter((pick) => pick.garments.length > 0);
  }
  return options.positional.map((arg) => {
    const [n, kind] = arg.split(":");
    const d = record.drafts.find((x) => x.n === Number(n));
    if (!d) throw new Error(`run ${record.id} has no draft ${n}`);
    if (kind && !GARMENT_KINDS.includes(kind as GarmentKind)) throw new Error(`not a garment: ${kind} (tee or hoodie)`);
    return { d, garments: kind ? [kind as GarmentKind] : [...GARMENT_KINDS] };
  });
}


/**
 * All-over prints, for drafts whose placement is all-over: the draft's whole motifs relaid as a seamless half-drop
 * repeat (an 18-inch tile at 150 DPI, drawn from the 4× master) and that tile pre-repeated into a fabric swatch;
 * front and back photos of the garment on its own, checked against the tile, with one retry; product copy; a sheet.
 */
async function printAllOver(record: Run, pick: { d: Draft; garments: GarmentKind[] }, force: boolean): Promise<Merch> {
  const id = record.id ?? record.date;
  const { d, garments } = pick;
  const merchId = `${id}-${d.n}`;
  const dir = merchDir(merchId);
  for (const sub of ["mockups", "web", "jobs"]) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const merch: Merch =
    fs.existsSync(path.join(dir, "merch.json")) && !force ? loadMerch(merchId) : { id: merchId, run: id, n: d.n, title: d.brief.title, art: "art.png", artWidth: 0, products: [] };
  const allOver = (merch.allOver ??= []);
  let renderer = await openRenderer({ run: runDirFor(id), merch: MERCH_DIR });
  try {
    const ground = await renderer.dominant(`/run/${d.image}`);
    fs.writeFileSync(path.join(dir, "art.png"), await renderer.render({ kind: "keyed", image: `/run/${d.image}`, background: ground }));
    merch.artWidth = pngInfo(path.join(dir, "art.png"))?.width ?? 0;
    const master = (await upscale(path.join(dir, "art.png"), path.join(dir, "art-print.png"))) ? "art-print.png" : "art.png";
    fs.writeFileSync(
      path.join(dir, "tile.png"),
      await renderer.render({ kind: "repeat", art: `/merch/${merchId}/art.png`, master: `/merch/${merchId}/${master}`, ground, size: TILE.inches * TILE.dpi, cells: TILE.cells }),
    );
    fs.writeFileSync(
      path.join(dir, "fabric.jpg"),
      await renderer.render({ kind: "fabric", image: `/merch/${merchId}/tile.png`, width: TILE.fabric.width * TILE.dpi, height: TILE.fabric.height * TILE.dpi, format: "jpeg", quality: 0.9 }),
    );
    log(`${merchId}: all-over repeat, ${TILE.inches} in tile at ${TILE.dpi} DPI on ${ground}${master === "art.png" ? "" : ", from the 4× master"}`);
    for (const garment of garments) {
      if (allOver.some((p) => p.garment === garment)) continue;
      allOver.push({
        garment,
        tile: "tile.png",
        fabric: "fabric.jpg",
        ground,
        photos: (["front", "back"] as const).map((view) => ({ view, image: null, web: null, score: null, note: "" })),
        copy: null,
        sold: null,
      });
    }
    saveMerch(merch);
  } finally {
    await renderer.close();
  }

  // Photos: the garment on its own, front and back, checked against the tile; failures get one more try.
  const shots = allOver.filter((p) => garments.includes(p.garment) && !p.sold).flatMap((p) => p.photos.map((photo) => ({ p, photo })));
  // A photo from before garments were photographed on their own is taken again.
  for (const { photo } of shots) if (!photo.alone) Object.assign(photo, { image: null, web: null, score: null, note: "" });
  for (let attempt = 1; attempt <= 2; attempt++) {
    const todo = shots.filter(({ photo }) => !photo.image || (photo.score !== null && photo.score < 7));
    if (!todo.length) break;
    log(`${merchId}: photographing ${todo.length} all-over mockups${attempt > 1 ? " again (they failed the check)" : ""}…`);
    await pool(todo, ASTRA_JOBS, async ({ p, photo }) => {
      const blank = ALL_OVER_BLANKS[p.garment];
      try {
        const out = await allOverMockup(
          { tile: path.join(dir, p.tile), garment: p.garment, blank: blank.name, panels: blank.panels, view: photo.view },
          path.join(dir, "jobs", `allover-${p.garment}-${photo.view}-${attempt}`),
        );
        photo.image = `mockups/allover-${p.garment}-${photo.view}.png`;
        fs.copyFileSync(out, path.join(dir, photo.image));
        Object.assign(photo, { score: null, note: "", alone: true });
      } catch (error) {
        photo.note = `failed: ${(error as Error).message.split("\n")[0].slice(0, 160)}`;
        log(`${merchId} all-over ${p.garment} ${photo.view}: ${photo.note}`);
      }
      saveMerch(merch);
    });
    const unchecked = shots.filter(({ photo }) => photo.image && photo.score === null);
    if (unchecked.length) {
      try {
        const checks = await judgeMockups(
          dir,
          unchecked.map(({ p, photo }) => ({ file: photo.image as string, garment: `${p.garment}, all-over print, seen from the ${photo.view}`, color: "all-over", art: p.tile })),
        );
        for (const check of checks) {
          const shot = unchecked.find(({ photo }) => photo.image === check.file);
          if (shot) Object.assign(shot.photo, { score: check.printMatches ? check.score : Math.min(check.score, 4), note: check.note });
        }
      } catch (error) {
        log(`checking ${merchId} failed, its photos stay unscored: ${(error as Error).message.split("\n")[0]}`);
      }
      saveMerch(merch);
    }
  }

  // Shop-sized photos, copy, notes, and a sheet.
  renderer = await openRenderer({ merch: MERCH_DIR });
  try {
    for (const { p, photo } of shots) {
      if (!photo.image) continue;
      photo.web = `web/allover-${p.garment}-${photo.view}.webp`;
      // Drawn by GPT-6-Astra, so marked as made by an image model, as Google Merchant Center asks (lib/ai-photo.ts).
      fs.writeFileSync(path.join(dir, photo.web), markPhoto(await renderer.render({ kind: "cover", image: `/merch/${merchId}/${photo.image}`, ...PHOTO, format: "webp", quality: 0.9, focusY: 0.35 }), AI_GENERATED));
    }
    const needCopy = allOver.filter((p) => !p.copy && !p.sold);
    if (needCopy.length) {
      const catalog = JSON.parse(fs.readFileSync(path.join(CHECKOUT, CATALOG_PATH), "utf8")) as Catalog;
      const example = catalog.products.edges.map((e) => e.node).find((n) => n.handle === "a-ok-all-angles-tee") ?? catalog.products.edges[0].node;
      const taken = new Set([...catalog.products.edges.map((e) => e.node.handle), ...allMerch().flatMap((m) => [...m.products, ...(m.allOver ?? [])].map((p) => p.copy?.handle ?? ""))]);
      const copies = await writeProductCopy(
        dir,
        needCopy.map((p) => ({ key: p.garment, garment: p.garment, blank: ALL_OVER_BLANKS[p.garment].name, colors: [ALL_OVER_COLOR], inches: TILE.inches, lightInk: [], allOver: true, brief: d.brief, art: "tile.png", note: d.feedback?.note })),
        { title: example.title, descriptionHtml: example.descriptionHtml, tags: example.tags },
        [...taken],
      );
      for (const copy of copies) {
        const product = needCopy.find((p) => p.garment === copy.key);
        if (!product) continue;
        let handle = copy.handle;
        for (let i = 2; taken.has(handle); i++) handle = `${copy.handle}-${i}`;
        taken.add(handle);
        product.copy = { title: copy.title, handle, description: copy.description, descriptionHtml: copy.descriptionHtml, tags: copy.tags, seo: { title: copy.seoTitle, description: copy.seoDescription } };
      }
    }
    saveMerch(merch);
    fs.writeFileSync(path.join(dir, "PRINTFUL.md"), printfulNotes(merch));
    const items = allOver.flatMap((p) =>
      p.photos.map((photo, i) => ({
        n: i + 1,
        image: photo.image ? `/merch/${merchId}/${photo.image}` : null,
        title: `ALL-OVER ${p.garment} ${photo.view}`.toUpperCase(),
        engine: p.copy?.title ?? p.garment,
        score: photo.score,
        note: photo.note,
        flags: photo.score !== null && photo.score < 7 ? ["PRINT?"] : [],
        topical: false,
      })),
    );
    items.unshift({ n: 0, image: `/merch/${merchId}/tile.png`, title: "THE REPEAT", engine: `${TILE.inches} in tile`, score: null, note: "One repeat of the all-over print.", flags: [], topical: false });
    fs.writeFileSync(
      path.join(dir, "sheet.png"),
      await renderer.render({ kind: "sheet", date: merch.title, heading: `CHAOS MONKEYS · ALL-OVER · ${merch.title}`, hint: `sell: chaos sell ${merch.id}`, topic: null, items }),
    );
    const weak = shots.filter(({ photo }) => (photo.score ?? 0) < 7).map(({ p, photo }) => `${p.garment} ${photo.view}`);
    log(`${merchId}: ${allOver.map((p) => p.copy?.title ?? p.garment).join(", ")}`);
    log(`  sheet: ${path.join(dir, "sheet.png")}${weak.length ? `; check: ${weak.join(", ")}` : ""}`);
  } finally {
    await renderer.close();
  }
  return merch;
}

/**
 * Turns drafts into products: the print artwork (the draft with its background removed), a Printful print file per
 * garment, a photo on its own in each of the seven colours (checked against the art, with one retry), and product copy.
 * Everything lands in ~/.a-ok-chaos/merch/<run>-<n>/ with a contact sheet; `chaos sell` publishes it.
 */
async function printMerch(options: Options): Promise<void> {
  const id = flag(options, "--date") ?? latestRunId();
  const force = options.flags.has("--force");
  // Colours the owner wants left out, e.g. --drop Blue,Navy when their photos keep failing.
  const dropFlag = (flag(options, "--drop") ?? "")
    .split(",")
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean)
    .map((c) => {
      const color = SHOP_COLORS.find((s) => s.toLowerCase() === c);
      if (!color) throw new Error(`not a shop colour: ${c} (${SHOP_COLORS.join(", ")})`);
      return color;
    });
  const record = loadRun(id);
  const runDir = runDirFor(id);
  const allPicks = printPicks(options, record);
  if (!allPicks.length) throw new Error(`nothing to print in ${id}: tick Print on the review page and import it, or name drafts (chaos print 3 5:tee)`);
  for (const { d } of allPicks) if (!d.image || d.error) throw new Error(`draft ${d.n} of ${id} has no image`);
  // Patterns become all-over prints; everything else prints on the chest.
  const allOverPicks = allPicks.filter((pick) => pick.d.brief.placement === "all-over");
  const picks = allPicks.filter((pick) => pick.d.brief.placement !== "all-over");
  await preflight();
  const kinds = [...new Set(picks.flatMap((pick) => pick.garments))];
  const printful = new Map(await Promise.all(kinds.map(async (kind) => [kind, await printfulCatalog(BLANKS[kind])] as const)));

  // Art, its light-ink version for dark garments, and print files.
  const merches: Merch[] = [];
  let astraDown = false;
  let renderer = await openRenderer({ run: runDir, merch: MERCH_DIR, site: path.join(CHECKOUT, "public") });
  try {
    for (const { d, garments } of picks) {
      const merchId = `${id}-${d.n}`;
      const dir = merchDir(merchId);
      for (const sub of ["mockups", "web", "jobs"]) fs.mkdirSync(path.join(dir, sub), { recursive: true });
      const existing = fs.existsSync(path.join(dir, "merch.json")) && !force ? loadMerch(merchId) : null;
      // A house poster's draft carries a "DRAFT 3" label; the shirt gets the poster redrawn with the brand's name there.
      // Its ground is a known colour, so it comes off even where the slogan bar meets the edge.
      let source = `/run/${d.image}`;
      let background: string | undefined;
      if (d.engine !== "astra") {
        fs.writeFileSync(path.join(dir, "source.png"), await renderer.render(compositionSpec(d, "A-OK", record.date, "png")));
        source = `/merch/${merchId}/source.png`;
        background = d.brief.template === "form" ? "#F4EDDD" : { cream: "#F1E8D6", red: "#C8161D", ink: "#141315" }[d.brief.colorway];
      }
      fs.writeFileSync(path.join(dir, "art.png"), await renderer.render({ kind: "keyed", image: source, background }));
      const art = pngInfo(path.join(dir, "art.png"));
      if (!art) throw new Error(`could not read ${merchId}/art.png`);
      const merch: Merch = existing ?? { id: merchId, run: id, n: d.n, title: d.brief.title, art: "art.png", artWidth: art.width, products: [] };
      merch.artWidth = art.width;

      // Cutting a flat ground away also takes anything drawn in its colour where the two meet with no outline between
      // (black fur on a black ground), and with no outline there is nothing to find it by. So when a ground was cut,
      // Claude compares the print with the draft, again whenever the art changes; if part of the drawing went, the
      // print is only offered on fabric close to the ground, where it comes out as drawn.
      let ground = background;
      const cut = d.engine === "astra" ? await renderer.ground(`/run/${d.image}`) : null;
      if (cut) {
        const artHash = createHash("sha256").update(fs.readFileSync(path.join(dir, "art.png"))).digest("hex").slice(0, 16);
        if (merch.keyCheck?.art !== artHash) {
          const job = path.join(dir, "jobs", "key-check");
          fs.mkdirSync(job, { recursive: true });
          fs.copyFileSync(path.join(runDir, d.image as string), path.join(job, "draft.png"));
          fs.writeFileSync(path.join(job, "print.png"), await renderer.render({ kind: "onfabric", image: `/merch/${merchId}/art.png`, color: "#FF00FF", size: 1000 }));
          try {
            merch.keyCheck = { ...(await judgeKeying(job, "draft.png", "print.png")), ground: cut, art: artHash };
            log(`${merchId}: cutting out the art ${merch.keyCheck.lost ? "lost part of the drawing" : "kept the whole drawing"}: ${merch.keyCheck.note}`);
          } catch (error) {
            // Unchecked art is treated as damaged for this run, and checked again on the next.
            merch.keyCheck = { lost: true, note: "not checked", ground: cut, art: "" };
            log(`${merchId}: checking the cut-out art failed, so it is offered only near its ground colour; rerun chaos print to check again: ${(error as Error).message.split("\n")[0].slice(0, 160)}`);
          }
          saveMerch(merch);
        }
        if (merch.keyCheck?.lost) ground = merch.keyCheck.ground;
      } else if (d.engine === "astra") {
        merch.keyCheck = null;
      }

      // Art that only prints true near its ground colour (a house poster, or a draft that lost part of the drawing)
      // prints as drawn, so only the rest of the art Astra drew whole is re-inked.
      if (ground) merch.artLight = null;
      for (let attempt = 1; d.engine === "astra" && !ground && !astraDown && attempt <= 2 && !(merch.artLight && (merch.artLightCheck?.score ?? 0) >= 7); attempt++) {
        try {
          const out = await lightInk(path.join(dir, merch.art), path.join(dir, "jobs", `light-ink-${attempt}`));
          fs.copyFileSync(out, path.join(dir, "art-light-raw.png"));
          fs.writeFileSync(path.join(dir, "art-light.png"), await renderer.render({ kind: "keyed", image: `/merch/${merchId}/art-light-raw.png` }));
          merch.artLight = "art-light.png";
          merch.artLightCheck = await judgeLightInk(dir, merch.art, merch.artLight);
          log(`${merchId}: light ink for dark garments, check ${merch.artLightCheck.score}/10: ${merch.artLightCheck.note}`);
        } catch (error) {
          if (error instanceof AstraUnavailable) astraDown = true;
          log(`${merchId}: light ink failed: ${(error as Error).message.split("\n")[0].slice(0, 160)}`);
        }
        saveMerch(merch);
      }
      // Light ink that failed its check is never printed.
      if (merch.artLight && (merch.artLightCheck?.score ?? 0) < 7) merch.artLight = null;
      const light = merch.artLight ? pngInfo(path.join(dir, merch.artLight)) : null;
      // Print masters: the art enlarged 4× when the upscaler is installed, so the print carries real 300 DPI detail.
      const master = async (file: string) => {
        const target = file.replace(/\.png$/, "-print.png");
        return (await upscale(path.join(dir, file), path.join(dir, target))) ? target : file;
      };
      const artMaster = await master(merch.art);
      const lightMaster = merch.artLight ? await master(merch.artLight) : null;
      const upscaled = artMaster !== merch.art;
      const masterInfo = pngInfo(path.join(dir, artMaster)) ?? art;
      const lightMasterInfo = lightMaster ? (pngInfo(path.join(dir, lightMaster)) ?? light) : null;

      for (const garment of garments) {
        const blank = BLANKS[garment];
        const kept = merch.products.find((p) => p.garment === garment);
        // A product already on the shop keeps the inks, colours and size its photos and page show; only its print
        // files are remade.
        const frozen = kept?.sold ? kept : null;
        const { swatch } = printful.get(garment) as Awaited<ReturnType<typeof printfulCatalog>>;
        // Colour by colour, print whichever version leaves less of the art hard to see on that fabric.
        const colors = SHOP_COLORS.map((color) => swatch[color]);
        const weakOriginal = await renderer.measure({ image: `/merch/${merchId}/${merch.art}`, colors });
        const weakLight = light ? await renderer.measure({ image: `/merch/${merchId}/${merch.artLight}`, colors }) : null;
        const lightColors = frozen ? (frozen.lightInk ?? []) : weakLight ? SHOP_COLORS.filter((_, i) => prefersLightInk(weakOriginal[i], weakLight[i])) : [];
        const weakChosen = SHOP_COLORS.map((color, i) => (weakLight && lightColors.includes(color) ? weakLight[i] : weakOriginal[i]));
        const dropped = [...new Set([...(kept?.dropped ?? []), ...dropFlag])];
        const offered = frozen
          ? (frozen.colors ?? [...SHOP_COLORS])
          : SHOP_COLORS.filter((color, i) => weakChosen[i] <= MAX_HARD_TO_SEE && (!ground || matchesGround(swatch[color], ground)) && !dropped.includes(color));
        const unread = SHOP_COLORS.filter((color) => !offered.includes(color) && !dropped.includes(color));
        if (unread.length) {
          log(`${merchId} ${garment}: not offered in ${unread.join(", ")}: ${ground ? "the print only comes out true on fabric close to its ground colour, or" : ""} too much of the print would be hard to see`);
        }
        if (dropped.length) log(`${merchId} ${garment}: dropped by request: ${dropped.join(", ")}`);
        log(
          `${merchId} ${garment}: share of the print hard to see, original${weakLight ? " / light ink" : ""}: ${SHOP_COLORS.map((color, i) => `${color} ${Math.round(weakOriginal[i] * 100)}%${weakLight ? `/${Math.round(weakLight[i] * 100)}%` : ""}`).join(", ")}`,
        );
        // As wide as the blank and the art's resolution allow, short enough to print whole, and the same size in
        // every colour.
        const arts = lightColors.length && lightMasterInfo ? [masterInfo, lightMasterInfo] : [masterInfo];
        const inches = frozen
          ? frozen.inches
          : Math.min(...arts.map((a) => printWidth(blank, a)));
        const dpi = Math.round(Math.min(...arts.map((a) => a.width)) / inches);
        const files: Array<[string, string]> = [
          [`print-${garment}.png`, artMaster],
          ...(lightColors.length && lightMaster ? [[`print-${garment}-light-ink.png`, lightMaster] as [string, string]] : []),
        ];
        for (const [file, source] of files) {
          fs.writeFileSync(
            path.join(dir, file),
            await renderer.render({
              kind: "printfile",
              image: `/merch/${merchId}/${source}`,
              width: blank.area.width * PRINT_DPI,
              height: blank.area.height * PRINT_DPI,
              artWidth: Math.round(inches * PRINT_DPI),
              top: PRINT_DPI,
            }),
          );
        }
        log(
          `${merchId} ${garment}: print files ${blank.area.width}×${blank.area.height} in at ${PRINT_DPI} DPI, art ${inches} in wide (${dpi} DPI${upscaled ? ", enlarged 4×" : " of real detail"})${lightColors.length ? `; light ink on ${lightColors.join(", ")}` : ""}`,
        );
        const product: MerchProduct = kept ?? {
          garment,
          printFile: files[0][0],
          inches,
          dpi,
          mockups: SHOP_COLORS.map((color) => ({ color, image: null, web: null, score: null, note: "" })),
          copy: null,
          sold: null,
        };
        // New colours or a new print size mean new copy (it states both), and a new size means new photos.
        if (!product.sold && Math.abs(product.inches - inches) > 0.4) {
          for (const m of product.mockups) Object.assign(m, { image: null, web: null, score: null, note: "" });
          product.copy = null;
        }
        if (product.copy && (product.colors ?? SHOP_COLORS).join() !== offered.join()) product.copy = null;
        Object.assign(product, { printFile: files[0][0], printFileLight: files[1]?.[0] ?? null, lightInk: lightColors, colors: offered, dropped, inches, dpi, upscaled });
        if (!kept) merch.products.push(product);
      }
      saveMerch(merch);
      merches.push(merch);
    }
  } finally {
    await renderer.close();
  }

  // Product photos, ASTRA_JOBS at a time; each folder's photos are checked against its art, and failures get one more try.
  type Job = { merch: Merch; product: MerchProduct; mockup: Mockup };
  const artFor = (merch: Merch, product: MerchProduct, color: ShopColor) =>
    merch.artLight && product.lightInk?.includes(color) ? merch.artLight : merch.art;
  const wanted = (job: Job) =>
    !job.product.sold &&
    (job.product.colors ?? SHOP_COLORS).includes(job.mockup.color) &&
    picks.some((p) => `${id}-${p.d.n}` === job.merch.id && p.garments.includes(job.product.garment));
  const all: Job[] = merches.flatMap((merch) => merch.products.flatMap((product) => product.mockups.map((m) => ({ merch, product, mockup: m })))).filter(wanted);
  // A photo taken with the other artwork (say, before light ink existed), or not of the garment on its own, is taken again.
  for (const { merch, product, mockup: m } of all) {
    if (m.image && (!m.alone || (m.art ?? merch.art) !== artFor(merch, product, m.color))) Object.assign(m, { image: null, web: null, score: null, note: "" });
  }
  for (let attempt = 1; attempt <= 2 && !astraDown; attempt++) {
    const todo = all.filter((job) => !job.mockup.image || (job.mockup.score !== null && job.mockup.score < 7));
    if (!todo.length) break;
    log(`photographing ${todo.length} mockups${attempt > 1 ? " again (they failed the check)" : ""}…`);
    await pool(todo, ASTRA_JOBS, async (job) => {
      if (astraDown) return;
      const { merch, product, mockup: m } = job;
      const blank = BLANKS[product.garment];
      const dir = merchDir(merch.id);
      try {
        const out = await mockup(
          {
            art: path.join(dir, artFor(merch, product, m.color)),
            garment: product.garment,
            blank: blank.name,
            color: m.color.toLowerCase(),
            hex: (printful.get(product.garment) as Awaited<ReturnType<typeof printfulCatalog>>).swatch[m.color],
            inches: product.inches,
          },
          path.join(dir, "jobs", `${product.garment}-${m.color}-${attempt}`),
        );
        m.image = `mockups/${product.garment}-${m.color.toLowerCase()}.png`;
        m.art = artFor(merch, product, m.color);
        fs.copyFileSync(out, path.join(dir, m.image));
        m.score = null;
        m.note = "";
        m.alone = true;
        log(`${merch.id} ${product.garment} ${m.color}: photographed`);
      } catch (error) {
        if (error instanceof AstraUnavailable) astraDown = true;
        m.note = `failed: ${(error as Error).message.split("\n")[0].slice(0, 160)}`;
        log(`${merch.id} ${product.garment} ${m.color}: ${m.note}`);
      }
      saveMerch(merch);
    });
    for (const merch of merches) {
      const photos = merch.products.flatMap((p) =>
        p.mockups.filter((m) => m.image && m.score === null).map((m) => ({ file: m.image as string, garment: p.garment, color: m.color, art: m.art ?? merch.art })),
      );
      if (!photos.length) continue;
      // The judge compares each photo with the art on a swatch of its fabric: a transparent file alone reads as black.
      const previews = await openRenderer({ merch: MERCH_DIR });
      try {
        fs.mkdirSync(path.join(merchDir(merch.id), "previews"), { recursive: true });
        for (const photo of photos) {
          const swatch = (printful.get(photo.garment) as Awaited<ReturnType<typeof printfulCatalog>>).swatch[photo.color];
          const preview = `previews/${photo.garment}-${photo.color.toLowerCase()}.png`;
          fs.writeFileSync(path.join(merchDir(merch.id), preview), await previews.render({ kind: "onfabric", image: `/merch/${merch.id}/${photo.art}`, color: swatch, size: 1000 }));
          photo.art = preview;
        }
      } finally {
        await previews.close();
      }
      try {
        for (const check of await judgeMockups(merchDir(merch.id), photos)) {
          const m = merch.products.flatMap((p) => p.mockups).find((x) => x.image === check.file);
          if (m) {
            m.score = check.printMatches ? check.score : Math.min(check.score, 4);
            m.note = check.note;
          }
        }
      } catch (error) {
        log(`checking ${merch.id} failed, its photos stay unscored: ${(error as Error).message.split("\n")[0]}`);
      }
      saveMerch(merch);
    }
  }
  if (astraDown) log("Astra hit a usage limit; run chaos print again later to finish the missing photos");

  // Shop-sized photos, copy, and a contact sheet per draft.
  const catalog = JSON.parse(fs.readFileSync(path.join(CHECKOUT, CATALOG_PATH), "utf8")) as Catalog;
  const example = catalog.products.edges.map((e) => e.node).find((n) => n.handle === "a-ok-all-angles-tee") ?? catalog.products.edges[0].node;
  const taken = new Set([...catalog.products.edges.map((e) => e.node.handle), ...merches.flatMap((m) => m.products.map((p) => p.copy?.handle ?? ""))]);
  renderer = await openRenderer({ run: runDir, merch: MERCH_DIR });
  try {
    for (const merch of merches) {
      const dir = merchDir(merch.id);
      const d = record.drafts.find((x) => x.n === merch.n) as Draft;
      for (const m of merch.products.flatMap((p) => p.mockups.map((x) => ({ p, x })))) {
        if (!m.x.image || !(m.p.colors ?? SHOP_COLORS).includes(m.x.color)) continue;
        m.x.web = `web/${m.p.garment}-${m.x.color.toLowerCase()}.webp`;
        // Drawn by GPT-6-Astra, so marked as made by an image model, as Google Merchant Center asks (lib/ai-photo.ts).
        fs.writeFileSync(path.join(dir, m.x.web), markPhoto(await renderer.render({ kind: "cover", image: `/merch/${merch.id}/${m.x.image}`, ...PHOTO, format: "webp", quality: 0.9, focusY: 0.35 }), AI_GENERATED));
      }
      const needCopy = merch.products.filter((p) => !p.copy && !p.sold);
      if (needCopy.length) {
        const copies = await writeProductCopy(
          dir,
          needCopy.map((p) => ({ key: p.garment, garment: p.garment, blank: BLANKS[p.garment].name, colors: [...(p.colors ?? SHOP_COLORS)], inches: p.inches, lightInk: p.lightInk ?? [], brief: d.brief, art: "art.png", note: d.feedback?.note })),
          { title: example.title, descriptionHtml: example.descriptionHtml, tags: example.tags },
          [...taken],
        );
        for (const copy of copies) {
          const product = needCopy.find((p) => p.garment === copy.key);
          if (!product) continue;
          let handle = copy.handle;
          for (let i = 2; taken.has(handle); i++) handle = `${copy.handle}-${i}`;
          taken.add(handle);
          product.copy = {
            title: copy.title,
            handle,
            description: copy.description,
            descriptionHtml: copy.descriptionHtml,
            tags: copy.tags,
            seo: { title: copy.seoTitle, description: copy.seoDescription },
          };
        }
      }
      saveMerch(merch);
      fs.writeFileSync(path.join(dir, "PRINTFUL.md"), printfulNotes(merch));
      const items = merch.products.flatMap((p) =>
        p.mockups.filter((m) => (p.colors ?? SHOP_COLORS).includes(m.color)).map((m, i) => ({
          n: i + 1,
          image: m.image ? `/merch/${merch.id}/${m.image}` : null,
          title: `${m.color} ${p.garment}`.toUpperCase(),
          engine: p.copy?.title ?? p.garment,
          score: m.score,
          note: m.note,
          flags: m.score !== null && m.score < 7 ? ["PRINT?"] : [],
          topical: false,
        })),
      );
      fs.writeFileSync(path.join(dir, "sheet.png"), await renderer.render({
          kind: "sheet",
          date: merch.title,
          heading: `CHAOS MONKEYS · MERCH · ${merch.title}`,
          hint: `${merch.products.map((p) => `${p.copy?.title ?? p.garment}, ${p.inches} in wide at ${p.dpi} DPI${p.lightInk?.length ? `, light ink on ${p.lightInk.join("/")}` : ""}`).join(" · ")} · sell: chaos sell ${merch.id}`,
          topic: null,
          items,
        }));
      const offeredMockups = (p: MerchProduct) => p.mockups.filter((m) => (p.colors ?? SHOP_COLORS).includes(m.color));
      const ready = merch.products.every((p) => p.copy && offeredMockups(p).every((m) => m.web));
      const weak = merch.products.flatMap((p) => offeredMockups(p).filter((m) => m.score !== null && m.score < 7).map((m) => `${p.garment} ${m.color}`));
      log(`${merch.id}: ${merch.products.map((p) => `${p.copy?.title ?? p.garment} (${p.inches} in, ${p.dpi} DPI)`).join(", ")}`);
      log(`  sheet: ${path.join(dir, "sheet.png")}${weak.length ? `; check: ${weak.join(", ")}` : ""}`);
      log(ready ? `  next: chaos sell ${merch.id}` : "  not ready to sell yet: some photos or copy are missing; run chaos print again");
    }
  } finally {
    await renderer.close();
  }
  for (const pick of allOverPicks) merches.push(await printAllOver(record, pick, force));
  await toArchive({ merch: merches, message: `Printed: ${merches.map((m) => m.title).join(", ")}` });
}

/**
 * Puts printed drafts on the shop: photos into public/images/products (with their phone-sized copies), products into
 * product-catalog.json with their sitemap dates (app/data/product-changes.json), then a Stripe product with a price
 * per variant, then lint, build, commit, push, and wait for Vercel, like `ship`.
 */
async function sell(options: Options): Promise<void> {
  const ids = options.positional;
  if (!ids.length) throw new Error("usage: chaos sell RUN-N … (from chaos print)");
  const branch = flag(options, "--branch") ?? "main";
  const push = !options.flags.has("--no-push");
  const dryRun = options.flags.has("--dry-run");
  const useStripe = !options.flags.has("--no-stripe") && !dryRun;
  const key = useStripe ? stripeKey(options) : undefined;
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://a-ok.ai").replace(/\/+$/, "");

  // RUN-N sells every product in that folder; RUN-N:tee or RUN-N:hoodie only that garment.
  const only = new Map<string, GarmentKind>();
  const merches = ids.map((arg) => {
    const [id, garment] = arg.split(":");
    if (garment) {
      if (!GARMENT_KINDS.includes(garment as GarmentKind)) throw new Error(`not a garment: ${garment} (tee or hoodie)`);
      only.set(id, garment as GarmentKind);
    }
    return loadMerch(id);
  });
  const wanted = (merch: Merch, garment: GarmentKind) => !only.has(merch.id) || only.get(merch.id) === garment;
  for (const merch of merches) {
    for (const p of merch.products.filter((x) => !x.sold && wanted(merch, x.garment))) {
      if (!p.copy) throw new Error(`${merch.id} ${p.garment} has no copy yet; run chaos print`);
      const offered = p.mockups.filter((m) => (p.colors ?? SHOP_COLORS).includes(m.color));
      if (!offered.length) throw new Error(`${merch.id} ${p.garment} prints true on no shop colour (see chaos print's log); leave it unsold`);
      const missing = offered.filter((m) => !m.web || !m.alone).map((m) => m.color);
      if (missing.length) throw new Error(`${merch.id} ${p.garment} is missing photos for ${missing.join(", ")}; run chaos print`);
      if (p.lightInk?.length && (merch.artLightCheck?.score ?? 0) < 7 && !options.flags.has("--force")) {
        throw new Error(`${merch.id}: the light-ink art for dark garments failed its check (${merch.artLightCheck?.note ?? "never made"}); rerun chaos print, or pass --force`);
      }
      const weak = offered.filter((m) => (m.score ?? 0) < 7).map((m) => m.color);
      if (weak.length && !options.flags.has("--force")) throw new Error(`${merch.id} ${p.garment}: the check flagged ${weak.join(", ")}; look at the sheet, then pass --force to sell anyway`);
    }
    for (const p of (merch.allOver ?? []).filter((x) => !x.sold && wanted(merch, x.garment))) {
      if (!p.copy) throw new Error(`${merch.id} all-over ${p.garment} has no copy yet; run chaos print`);
      if (p.photos.some((photo) => !photo.web || !photo.alone)) throw new Error(`${merch.id} all-over ${p.garment} is missing photos; run chaos print`);
      const weak = p.photos.filter((photo) => (photo.score ?? 0) < 7).map((photo) => photo.view);
      if (weak.length && !options.flags.has("--force")) throw new Error(`${merch.id} all-over ${p.garment}: the check flagged ${weak.join(", ")}; look at the sheet, then pass --force to sell anyway`);
    }
  }

  await syncSite(branch);
  const catalogFile = path.join(SITE_DIR, CATALOG_PATH);
  const catalog = JSON.parse(fs.readFileSync(catalogFile, "utf8")) as Catalog;
  const newId = idAllocator(catalog);
  const now = new Date().toISOString();
  const added: Array<{ merch: Merch; product: MerchProduct | AllOverProduct; node: CatalogNode }> = [];
  const paths = [CATALOG_PATH];
  for (const merch of merches) {
    for (const product of merch.products.filter((p) => !p.sold && wanted(merch, p.garment))) {
      const blank = BLANKS[product.garment];
      const copy = product.copy as NonNullable<MerchProduct["copy"]>;
      if (catalog.products.edges.some((e) => e.node.handle === copy.handle)) throw new Error(`the shop already has a product called ${copy.handle}`);
      const { swatch, variant } = await printfulCatalog(blank);
      const images = product.mockups.filter((m) => (product.colors ?? SHOP_COLORS).includes(m.color)).map((m) => {
        const relative = `${PRODUCT_IMAGE_DIR}/${copy.handle}-${m.color.toLowerCase()}.webp`;
        fs.mkdirSync(path.dirname(path.join(SITE_DIR, relative)), { recursive: true });
        // Marked here too, for photos printed before chaos print marked them; a marked photo is copied as it is.
        fs.writeFileSync(path.join(SITE_DIR, relative), markPhoto(fs.readFileSync(path.join(merchDir(merch.id), m.web as string)), AI_GENERATED));
        paths.push(relative);
        return { color: m.color, url: `/${relative.replace(/^public\//, "")}`, ...PHOTO };
      });
      const printful = printfulDesign(merch, product, [...new Set(images.map((image) => image.color))]);
      const node = catalogNode({ newId, blank, copy, images, swatch, variant: (color, size) => variant(color as ShopColor, size), now, printful });
      catalog.products.edges.push({ node });
      added.push({ merch, product, node });
      log(`${node.title} (${node.handle}): ${node.variants.edges.length} variants at $${blank.price}`);
    }
    for (const product of (merch.allOver ?? []).filter((p) => !p.sold && wanted(merch, p.garment))) {
      const blank = ALL_OVER_BLANKS[product.garment];
      const copy = product.copy as NonNullable<AllOverProduct["copy"]>;
      if (catalog.products.edges.some((e) => e.node.handle === copy.handle)) throw new Error(`the shop already has a product called ${copy.handle}`);
      const variantBySize = await printfulAllOver(blank);
      const images = product.photos.map((photo) => {
        const relative = `${PRODUCT_IMAGE_DIR}/${copy.handle}-${photo.view}.webp`;
        fs.mkdirSync(path.dirname(path.join(SITE_DIR, relative)), { recursive: true });
        fs.writeFileSync(path.join(SITE_DIR, relative), markPhoto(fs.readFileSync(path.join(merchDir(merch.id), photo.web as string)), AI_GENERATED));
        paths.push(relative);
        return { color: ALL_OVER_COLOR, url: `/${relative.replace(/^public\//, "")}`, ...PHOTO, alt: `${copy.title}, all-over print, ${photo.view}, on its own` };
      });
      const printful = printfulDesign(merch, product, [ALL_OVER_COLOR]);
      const node = catalogNode({ newId, blank, copy, images, swatch: { [ALL_OVER_COLOR]: product.ground }, variant: (_color, size) => variantBySize(size), now, printful });
      catalog.products.edges.push({ node });
      added.push({ merch, product, node });
      log(`${node.title} (${node.handle}): all-over, ${node.variants.edges.length} variants at $${blank.price}`);
    }
  }
  if (!added.length) return log("nothing left to sell in those folders");
  // Each new tee's files, so its orders go with the 12 x 16 inch copies the archive already holds.
  const teeFiles = added.filter((a) => !("tile" in a.product) && a.product.garment === "tee").flatMap((a) => Object.values(a.node.printful?.files ?? {}));
  if (teeFiles.length) paths.push(listTeeFiles(teeFiles));
  const writeCatalog = () => fs.writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`);
  writeCatalog();

  try {
    // Phone-sized copies of the new photos go in the same commit; the build fails on a photo without current ones.
    paths.push(...(await makePhoneCopies()));
    // So does each new product's sitemap date (app/data/product-changes.json): today, which is the day it goes live
    // when this commit goes straight to main, as by default. The shop's tests fail a catalog change without it.
    // Stripe's ids, added below, don't move it.
    log("dating the new products for the sitemap…");
    await runOrThrow("npm", ["run", "--silent", "product-dates"], { cwd: SITE_DIR, timeoutMs: 5 * 60_000 });
    paths.push(PRODUCT_DATES_PATH);
    await verifySite();
    if (dryRun) {
      await discardChanges([IMAGE_DIR, PRODUCT_IMAGE_DIR]);
      return log(`dry run: lint and build pass with ${added.length} new products; nothing was sent to Stripe or committed`);
    }
    if (useStripe) {
      // With --fill-stripe, close any other gaps too, so Stripe's catalog matches the shop's.
      for (const node of options.flags.has("--fill-stripe") ? missingFromStripe(catalog).filter((n) => !added.some((a) => a.node === n)) : []) {
        await addToStripe(key as string, node, siteUrl, () => "");
        log(`Stripe: filled in ${node.title} (${node.stripeProductId})`);
      }
      for (const { node } of added) {
        const product = added.find((a) => a.node === node)?.product as MerchProduct | AllOverProduct;
        await addToStripe(key as string, node, siteUrl, (color) =>
          "tile" in product ? product.tile : product.printFileLight && product.lightInk?.includes(color as ShopColor) ? product.printFileLight : product.printFile,
        );
        log(`Stripe: ${node.stripeProductId} with ${node.variants.edges.length} prices`);
      }
      writeCatalog();
    }
  } catch (error) {
    await discardChanges([IMAGE_DIR, PRODUCT_IMAGE_DIR]);
    const created = added.filter((a) => a.node.stripeProductId).map((a) => a.node.stripeProductId);
    throw new Error(`${(error as Error).message}${created.length ? `. Stripe products already created (archive them or rerun; reruns reuse them): ${created.join(", ")}` : ""}`);
  }

  const message = [
    `Add ${added.map((a) => a.node.title).join(", ")}`,
    "",
    ...added.map(({ node, merch, product }) =>
      "tile" in product
        ? `- ${node.title}: Chaos Monkeys ${merch.run} draft ${merch.n}, an all-over print on the ${ALL_OVER_BLANKS[product.garment].name}`
        : `- ${node.title}: Chaos Monkeys ${merch.run} draft ${merch.n}, printed ${product.inches} in wide on the ${BLANKS[product.garment].name}, in ${(product.colors ?? SHOP_COLORS).join(", ")}`,
    ),
    "",
    "Print files, photos and copy by `chaos print`; photos by GPT-6-Astra, copy by Claude.",
  ].join("\n");
  // Straight to main, this commit is what puts the products on sale, so it carries their launch time for the news
  // feed: now, after lint, build and Stripe, so later than createdAt. To another branch it goes without one, and the
  // pull request that puts them on sale sets publishedAt to its merge time (the shop's tests fail until it does).
  if (branch === "main") {
    for (const { node } of added) putOnSale(node);
    writeCatalog();
  }
  const sha = await commitAndPush(paths, message, branch, push);
  for (const { merch, product, node } of added) {
    product.sold = { handle: node.handle, stripeProductId: node.stripeProductId ?? null, sha: push ? sha : null, at: now };
    saveMerch(merch);
  }
  if (push) {
    const sold = new Map(added.map((a) => [a.node.handle, a.node]));
    await toArchive({
      merch: [...new Set(added.map((a) => a.merch))],
      nodeFor: (handle) => sold.get(handle) ?? catalogNodeFor(handle),
      message: `On the shop: ${added.map((a) => a.node.title).join(", ")}`,
    });
  }
  if (push && branch === "main") {
    log("waiting for Vercel to deploy…");
    const url = await waitForDeploy(sha).catch((error: Error) => {
      log(error.message);
      return null;
    });
    log(url ? `deployed: ${url}` : "could not confirm the deployment; check Vercel");
    for (const { node } of added) log(`${siteUrl}/products/${node.handle}`);
  }
}

/**
 * The Stripe key for writing the shop's products: CHAOS_STRIPE_KEY (a live key, or "cli" to go through the logged-in
 * Stripe CLI in live mode), else ~/.a-ok-chaos/stripe-key (a restricted live key with Products and Prices write,
 * readable only by you), else STRIPE_SECRET_KEY. Products belong in live
 * mode, so a test key is refused unless --stripe-test says so; a test key in a dev .env.local once put eight
 * products' ids in test mode without anyone noticing.
 */
function stripeKey(options: Options): string {
  const file = path.join(STATE_DIR, "stripe-key");
  const key = process.env.CHAOS_STRIPE_KEY ?? (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : undefined) ?? process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error(`put the shop's live Stripe key in ${file} (or CHAOS_STRIPE_KEY), or pass --no-stripe`);
  const mode = stripeMode(key);
  if (mode !== "live" && !options.flags.has("--stripe-test")) {
    throw new Error(`that Stripe key is ${mode === "test" ? "a test-mode key" : "not a recognisable live key"}; the shop's products live in live mode. Use the live key, or pass --stripe-test to write to test mode on purpose`);
  }
  return key;
}

/**
 * Gives every product in the shop's catalog a Stripe product and a price per variant, for products added outside
 * `chaos sell` (which does this itself). Checkout prices from the catalog either way; this keeps Stripe's catalog
 * complete. `--dry-run` lists what is missing.
 */
async function stripeSync(options: Options): Promise<void> {
  const dryRun = options.flags.has("--dry-run");
  const key = dryRun && !process.env.CHAOS_STRIPE_KEY && !fs.existsSync(path.join(STATE_DIR, "stripe-key")) && !process.env.STRIPE_SECRET_KEY ? undefined : stripeKey(options);
  const branch = flag(options, "--branch") ?? "main";
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://a-ok.ai").replace(/\/+$/, "");
  await syncSite(branch);
  const catalogFile = path.join(SITE_DIR, CATALOG_PATH);
  const catalog = JSON.parse(fs.readFileSync(catalogFile, "utf8")) as Catalog;
  // Ids this key can't see were made in the other mode; they are made again in this one.
  if (key) {
    for (const node of await dropForeignStripeIds(key, catalog)) log(`${node.title}: its Stripe ids are from the other mode (live vs test); making them again in ${stripeMode(key)} mode`);
  }
  const missing = missingFromStripe(catalog);
  for (const node of missing) {
    const gaps = node.variants.edges.filter((e) => !e.node.stripePriceId).length;
    log(`${node.title} (${node.handle}): ${node.stripeProductId ? `${gaps} of ${node.variants.edges.length} prices missing` : `not in Stripe, ${gaps} prices`}`);
  }
  if (!missing.length) return log("Stripe has every product in the catalog");
  if (dryRun) return log("dry run: nothing sent to Stripe");
  for (const node of missing) await addToStripe(key as string, node, siteUrl, () => "");
  fs.writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`);
  const sha = await commitAndPush([CATALOG_PATH], `Add Stripe ids for ${missing.map((n) => n.title).join(", ")}`, branch, !options.flags.has("--no-push"));
  log(`Stripe: ${missing.length} products filled in (${sha.slice(0, 8)})`);
}

/** Writes runs and printed drafts into the private archive: `--all`, or runs (2026-10-07) and merch folders (2026-10-07-3). */
async function archive(options: Options): Promise<void> {
  const all = options.flags.has("--all");
  if (!all && !options.positional.length) throw new Error("usage: chaos archive --all | RUN … | RUN-N …");
  await syncSite("main");
  const merchIds = new Set(allMerch().map((m) => m.id));
  const runs = all ? runDates().map((id) => loadRun(id)) : options.positional.filter((id) => !merchIds.has(id)).map((id) => loadRun(id));
  const merch = all ? allMerch() : options.positional.filter((id) => merchIds.has(id)).map(loadMerch);
  const sha = await syncToArchive({ runs, merch, nodeFor: catalogNodeFor, message: all ? "Everything on this Mac" : `Archive ${options.positional.join(", ")}` });
  log(sha ? `archived ${runs.length} runs and ${merch.length} printed drafts` : "the archive already has all of that");
}

/* ------------------------------------------------------------------ install */

async function install(): Promise<void> {
  for (const dir of [STATE_DIR, path.join(STATE_DIR, "bin"), LOGS_DIR, RUNS_DIR]) fs.mkdirSync(dir, { recursive: true });
  await syncSite("main");
  await ensureFonts();

  const launcher = path.join(STATE_DIR, "bin", "chaos");
  fs.writeFileSync(
    launcher,
    `#!/bin/zsh
# A-OK Chaos Monkeys: runs the tool from the publish clone, synced to origin/main. Written by \`chaos install\`.
export PATH="/opt/homebrew/bin:$HOME/.local/bin:/usr/local/bin:$PATH"
export CHAOS_STATE="${STATE_DIR}"
cd "${SITE_DIR}" || { echo "no publish clone; run chaos install"; exit 1; }
if git fetch --quiet origin main; then
  if [ -z "$(git status --porcelain)" ] && { [ -z "$(git rev-list origin/main..HEAD)" ] || [ -n "$(git branch -r --contains HEAD)" ]; }; then
    git checkout --quiet --detach origin/main
  fi
fi
TOOL="${SITE_DIR}/scripts/chaos-monkeys/chaos.ts"
if [ ! -f "$TOOL" ]; then echo "$(date '+%F %T') chaos-monkeys is not on main yet; nothing to do"; exit 0; fi
exec node --disable-warning=ExperimentalWarning "$TOOL" "$@"
`,
    { mode: 0o755 },
  );

  fs.mkdirSync(path.dirname(PLIST), { recursive: true });
  fs.writeFileSync(
    PLIST,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string>
    <string>${launcher}</string>
    <string>draft</string>
  </array>
  <!-- Daily at 9:07. If the Mac is asleep, launchd runs it on wake; if it was off, RunAtLoad catches up at login.
       The draft command does nothing when today's drafts already exist, so the day never runs twice. -->
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key><integer>9</integer>
    <key>Minute</key><integer>7</integer>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${path.join(LOGS_DIR, "launchd.out.log")}</string>
  <key>StandardErrorPath</key>
  <string>${path.join(LOGS_DIR, "launchd.err.log")}</string>
  <key>ProcessType</key>
  <string>Background</string>
</dict>
</plist>
`,
  );
  const domain = `gui/${os.userInfo().uid}`;
  await run("launchctl", ["bootout", domain, PLIST]);
  await runOrThrow("launchctl", ["bootstrap", domain, PLIST]);

  fs.mkdirSync(path.dirname(SKILL_TARGET), { recursive: true });
  fs.copyFileSync(path.join(TOOL_DIR, "SKILL.md"), SKILL_TARGET);
  log(`installed: ${PLIST}`);
  log(`launcher: ${launcher}`);
  log(`skill: ${SKILL_TARGET}`);
}

async function uninstall(): Promise<void> {
  await run("launchctl", ["bootout", `gui/${os.userInfo().uid}`, PLIST]);
  fs.rmSync(PLIST, { force: true });
  fs.rmSync(path.dirname(SKILL_TARGET), { recursive: true, force: true });
  log(`removed the daily job and the skill; drafts and the publish clone stay in ${STATE_DIR}`);
}

/* ------------------------------------------------------------------ main */

const [command, ...rest] = process.argv.slice(2);
const options = parseArgs(rest);
const commands: Record<string, () => Promise<void>> = {
  draft: () => draft(options),
  status: () => status(options),
  judge: () => judge(options),
  ship: () => ship(options),
  review: () => review(options),
  print: () => printMerch(options),
  archive: () => archive(options),
  stripe: () => stripeSync(options),
  taste: async () => {
    if (options.flags.has("--show") && readTaste()) return console.log(readTaste());
    await updateTaste();
  },
  sell: () => sell(options),
  feedback: () => feedback(options),
  unpublish: () => unpublish(options),
  install,
  uninstall,
  pause: async () => {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(PAUSE_FILE, `${new Date().toISOString()}\n`);
    log("paused: the daily job will skip until `chaos resume`");
  },
  resume: async () => {
    fs.rmSync(PAUSE_FILE, { force: true });
    log("resumed");
  },
};

if (!command || !commands[command]) {
  console.log(fs.readFileSync(import.meta.filename, "utf8").split("*/")[0].replace(/^\/\*\*?/, "").replace(/^ \* ?/gm, ""));
  process.exit(command ? 1 : 0);
}
commands[command]().catch((error: Error) => {
  console.error(`chaos ${command}: ${error.message}`);
  process.exit(1);
});
