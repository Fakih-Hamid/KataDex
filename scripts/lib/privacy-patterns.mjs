/**
 * Generic privacy patterns for `scripts/privacy-check.mjs`. Only patterns: no real personal
 * detail is embedded as a banned string. Components of the development machine's own path
 * are derived at runtime (see `devPathSegments`) and never printed.
 */

/** Exact fixture strings that are always allowed. */
export const ALLOWLIST = ['user@lab', 'lab.example', 'example.com', 'example.org', 'example.net', '/home/user', '/Users/user', 'C:\\Users\\user'];

/** The project's own public addresses (repository and live site). Only these exact URLs, nothing else. */
export const PUBLIC_PROJECT_URLS = ['github.com/Fakih-Hamid/KataDex', 'fakih-hamid.github.io/KataDex'];

export const ALLOWED_EMAIL_DOMAINS = ['lab.example', 'example.com', 'example.org', 'example.net'];

export const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'playwright-report', 'test-results', 'blob-report', 'coverage']);

/** The checker's own files: they contain the patterns they look for. */
export const SELF_FILES = new Set(['scripts/privacy-check.mjs', 'scripts/lib/privacy-patterns.mjs']);

export const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.heic', '.tif', '.tiff', '.bmp', '.ico']);

export const BINARY_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS, '.woff', '.woff2', '.ttf', '.otf', '.eot', '.pdf', '.zip', '.gz', '.tgz', '.mp4', '.mp3', '.wav', '.ogg', '.webm', '.wasm', '.node',
]);

/** Generic path segments that are never treated as personal. */
const GENERIC_SEGMENTS = new Set(['users', 'home', 'var', 'tmp', 'private', 'documents', 'desktop', 'downloads', 'projects', 'src', 'code', 'dev', 'repos', 'github', 'work']);

/**
 * Segments of the development machine's paths worth flagging if they leak into the tree
 * (account name, cloud-sync folder, affiliation folder…). Returns strings, never prints them.
 */
export function devPathSegments({ cwd, homedir, username, repoName }) {
  const out = new Set();
  const consider = (segment) => {
    const s = segment.trim();
    if (s.length < 3) return;
    if (GENERIC_SEGMENTS.has(s.toLowerCase())) return;
    if (repoName && s.toLowerCase() === repoName.toLowerCase()) return;
    out.add(s);
  };
  for (const p of [cwd, homedir]) if (p) for (const seg of p.split(/[\\/]+/)) consider(seg);
  if (username) consider(username);
  return [...out];
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

function emailAllowed(email) {
  const domain = email.slice(email.indexOf('@') + 1).toLowerCase();
  return ALLOWED_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/** Build the list of { category, test(line) → boolean } matchers. */
export function buildMatchers({ devSegments = [] } = {}) {
  const regexMatchers = [
    { category: 'local-user-path', re: /(?:^|[^A-Za-z0-9.])\/(?:Users|home)\/(?!user(?:[^A-Za-z0-9._-]|$))[A-Za-z0-9._-]+/ },
    { category: 'local-user-path', re: /[A-Za-z]:\\+Users\\+(?!user(?:[^A-Za-z0-9._-]|$))[A-Za-z0-9._-]+/i },
    { category: 'local-hostname', re: /\b[a-z0-9-]+\.(?:local|lan)\b(?![.\w-])/i },
    // `.home` collides with property access (`vfs.home`): only flag it in string, path or URL context.
    { category: 'local-hostname', re: /["'`\/@][a-z0-9-]+\.home\b(?![.\w-])/i },
    { category: 'private-ip', re: /\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/ },
    { category: 'private-ip', re: /\b172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b/ },
    { category: 'private-ip', re: /\b192\.168\.\d{1,3}\.\d{1,3}\b/ },
    { category: 'secret-token', re: /\bghp_[A-Za-z0-9]{20,}/ },
    { category: 'secret-token', re: /\bsk-[A-Za-z0-9_-]{20,}/ },
    { category: 'secret-token', re: /\bAKIA[0-9A-Z]{16}\b/ },
    { category: 'secret-token', re: /-----BEGIN/ },
    { category: 'secret-token', re: /\bxox[bp]-[A-Za-z0-9-]+/ },
    { category: 'cloud-sync-folder', re: /\b(?:Dropbox|OneDrive|iCloud Drive|Google Drive)\b/ },
    { category: 'git-identity', re: /^\s*(?:Author|Co-Authored-By|Signed-off-by|Reviewed-by|Committer):\s*\S/i },
  ];
  for (const seg of devSegments) {
    const escaped = escapeRegExp(seg);
    const re = /\s/.test(seg) ? new RegExp(escaped, 'i') : new RegExp(`(?:^|[^A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i');
    regexMatchers.push({ category: 'dev-path-component', re });
  }
  const matchers = regexMatchers.map(({ category, re }) => ({ category, test: (line) => re.test(line) }));
  matchers.push({
    category: 'email',
    test: (line) => {
      for (const m of line.match(emailRe) ?? []) if (!emailAllowed(m)) return true;
      return false;
    },
  });
  return matchers;
}

/** Remove allowlisted fixture strings so they cannot trigger a pattern. */
export function stripAllowlist(line) {
  let out = line;
  for (const a of [...ALLOWLIST, ...PUBLIC_PROJECT_URLS]) out = out.split(a).join(' ');
  return out;
}

/** Scan a text; returns [{ line, category }] (1-based lines), one entry per category per line. */
export function scanText(text, matchers = buildMatchers()) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = stripAllowlist(lines[i]);
    const seen = new Set();
    for (const m of matchers) {
      if (seen.has(m.category)) continue;
      if (m.test(line)) {
        seen.add(m.category);
        findings.push({ line: i + 1, category: m.category });
      }
    }
  }
  return findings;
}

export function isBinary(buffer) {
  const n = Math.min(buffer.length, 1024);
  for (let i = 0; i < n; i++) if (buffer[i] === 0) return true;
  return false;
}
