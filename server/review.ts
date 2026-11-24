// Dev review tool (client/src/review/): POST /api/dev/review saves a screenshot with marks plus a JSON of what
// the marks point at into reviews/<YYYY-MM-DD_HH-MM-SS>[-slug]/ so Claude can read it from disk later.
// Only with --dev (server/app.ts); the folder can be moved with VERGE_REVIEWS_DIR (tests).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';

export const REVIEW_MAX_BYTES = 15 * 1024 * 1024;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A folder-safe slug: lower case a-z, 0-9 and dashes, at most 40 characters ('' when nothing is left). */
export function reviewSlug(s: unknown): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/** The folder name: local time YYYY-MM-DD_HH-MM-SS, then -slug if there is one. */
export function reviewFolderName(d: Date, slug = ''): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  const s = reviewSlug(slug);
  return s ? `${stamp}-${s}` : stamp;
}

/** A PNG from a data URL (or plain base64); undefined if it isn't one. */
export function pngOf(data: unknown): Buffer | undefined {
  if (typeof data !== 'string') return undefined;
  const b = Buffer.from(data.replace(/^data:image\/png;base64,/, ''), 'base64');
  return b.length > PNG_SIG.length && b.subarray(0, 8).equals(PNG_SIG) ? b : undefined;
}

export type ReviewBody = { slug?: string; shot?: string; clean?: string; review?: Record<string, unknown> };

/** Writes shot.png (+ shot-clean.png) and review.json into a new folder under `dir`; the folder's name, or an error. */
export function saveReview(dir: string, b: ReviewBody, now = new Date(), extra: Record<string, unknown> = {}): { folder: string; path: string } | string {
  const shot = pngOf(b.shot);
  if (!shot) return 'shot must be a PNG data URL';
  if (!b.review || typeof b.review !== 'object' || Array.isArray(b.review)) return 'review must be an object';
  const clean = b.clean ? pngOf(b.clean) : undefined;
  const base = path.resolve(dir);
  const name = reviewFolderName(now, b.slug);
  let folder = name;
  for (let i = 2; fs.existsSync(path.join(base, folder)); i++) folder = `${name}-${i}`;
  const out = path.resolve(base, folder);
  if (path.dirname(out) !== base) return 'bad folder'; // never outside reviews/ (the name is sanitized anyway)
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'shot.png'), shot);
  if (clean) fs.writeFileSync(path.join(out, 'shot-clean.png'), clean);
  const files = ['shot.png', ...(clean ? ['shot-clean.png'] : []), 'review.json'];
  fs.writeFileSync(path.join(out, 'review.json'), JSON.stringify({ ...b.review, ...extra, folder, files }, null, 2) + '\n');
  return { folder, path: out };
}

/** The route. `enabled` false (no --dev) answers 404 as if it didn't exist. */
export async function reviewRoute(req: http.IncomingMessage, res: http.ServerResponse, o: { enabled: boolean; dir: string; originOk: (r: http.IncomingMessage) => boolean; repo?: string; loggedIn?: (r: http.IncomingMessage) => boolean }) {
  const send = (code: number, body: unknown) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  if (!o.enabled) return send(404, { error: 'Not found' });
  if (req.method !== 'POST') return send(405, { error: 'POST only' });
  if (!o.originOk(req)) return send(403, { error: 'Wrong origin' });
  // only someone signed in to this table (DM, player, stream page): a --dev server behind the tunnel is reachable
  if (o.loggedIn && !o.loggedIn(req)) return send(401, { error: 'Sign in first' });
  const parts: Buffer[] = [];
  let n = 0;
  for await (const chunk of req) {
    n += chunk.length;
    if (n <= REVIEW_MAX_BYTES) parts.push(chunk);
  }
  if (n > REVIEW_MAX_BYTES) return send(413, { error: 'Too big' });
  let b: ReviewBody;
  try {
    b = JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    return send(400, { error: 'Bad JSON' });
  }
  const r = saveReview(o.dir, b, new Date(), { server: gitInfo(o.repo) });
  if (typeof r === 'string') return send(400, { error: r });
  return send(200, { ok: true, folder: r.folder, path: r.path, rel: `reviews/${r.folder}` });
}

/** The checkout's commit and branch (which code the review is of); nulls outside a git checkout. */
function gitInfo(repo?: string) {
  const git = (...a: string[]) => {
    try {
      return execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim();
    } catch {
      return null;
    }
  };
  return { commit: git('rev-parse', '--short', 'HEAD'), branch: git('rev-parse', '--abbrev-ref', 'HEAD'), dirty: repo ? !!git('status', '--porcelain', '--untracked-files=no') : null };
}
