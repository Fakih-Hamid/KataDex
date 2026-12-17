/**
 * HTTP clients: curl (Linux, macOS, and curl.exe on Windows), wget (Linux) and Invoke-WebRequest
 * (PowerShell). Responses come from the world's `net.http` endpoints; TLS certificates from `net.certs`
 * (expired and wrong-name certificates are refused unless verification is switched off, with a warning).
 */
import type { Run } from '../../exec.ts';
import type { PsObject } from '../../pwsh-objects.ts';
import type { WordToken } from '../../types.ts';
import { lookup, parentPath } from '../../vfs.ts';
import { hostByAddress, httpRequest, opensslDate, portOpenOn, tlsCheck, urlFileName, type HttpHop, type TlsProblem } from '../../world/net.ts';
import type { TlsCertificate } from '../../world/types.ts';
import { bindParams } from '../args.ts';
import { listView } from './netcmds.ts';
import { fail, httpDate, join, osOf, resolveName, writeLocal, type Os } from './shared.ts';

export interface ParsedUrl {
  readonly scheme: string;
  readonly host: string;
  readonly port: number;
  readonly path: string;
  readonly url: string;
}

export function parseUrl(raw: string): ParsedUrl | undefined {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/:?#]+)(?::(\d+))?([^?#]*)?(\?[^#]*)?/i.exec(withScheme);
  if (!m) return undefined;
  const scheme = (m[1] ?? 'http').toLowerCase();
  const host = m[2] ?? '';
  const port = m[3] ? Number(m[3]) : scheme === 'https' ? 443 : scheme === 'telnet' ? 23 : 80;
  const path = (m[4] ?? '') === '' ? '/' : (m[4] ?? '/');
  const url = `${scheme}://${host}${m[3] ? `:${m[3]}` : ''}${path}${m[5] ?? ''}`;
  return { scheme, host, port, path, url };
}

const CURL_VERSION: Readonly<Record<Os, string>> = { linux: '8.5.0', macos: '8.6.0', windows: '8.9.1' };

function titleCase(h: string): string {
  return h.replace(/(^|-)([a-z])/g, (_m, d: string, c: string) => d + c.toUpperCase());
}

/** Response header lines in server order: server, date, then the rest. */
function headerLines(run: Run, hop: HttpHop, http2: boolean): string[] {
  const h = hop.response.headers;
  const keys = ['server', 'date', ...Object.keys(h).filter((k) => k !== 'server')];
  const values: Record<string, string> = { ...h, date: httpDate(run) };
  if (hop.response.body !== '' && values['content-length'] === undefined) values['content-length'] = String(new TextEncoder().encode(hop.response.body).length);
  if (!keys.includes('content-length') && values['content-length'] !== undefined) keys.push('content-length');
  return keys.filter((k) => values[k] !== undefined).map((k) => `${http2 ? k : titleCase(k)}: ${values[k]}`);
}

function statusLine(hop: HttpHop, http2: boolean): string {
  return http2 ? `HTTP/2 ${hop.response.status} ` : `HTTP/1.1 ${hop.response.status} ${hop.response.reason}`;
}

function bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

function tlsMessage(os: Os, problem: Exclude<TlsProblem, null>, host: string): string {
  if (os === 'windows') {
    return problem === 'expired'
      ? 'curl: (60) schannel: SEC_E_CERT_EXPIRED (0x80090328) - The received certificate has expired.'
      : problem === 'name-mismatch'
        ? 'curl: (60) schannel: SEC_E_WRONG_PRINCIPAL (0x80090322) - The target principal name is incorrect.'
        : 'curl: (60) schannel: SEC_E_CERT_EXPIRED (0x80090328) - The received certificate is not valid yet.';
  }
  return problem === 'expired'
    ? 'curl: (60) SSL certificate problem: certificate has expired'
    : problem === 'name-mismatch'
      ? `curl: (60) SSL: no alternative certificate subject name matches target host name '${host}'`
      : 'curl: (60) SSL certificate problem: certificate is not yet valid';
}

const SSL_ADVICE =
  'More details here: https://curl.se/docs/sslcerts.html\n\ncurl failed to verify the legitimacy of the server and therefore could not\nestablish a secure connection to it. To learn more about this situation and\nhow to fix it, please visit the web page mentioned above.\n';

function certLines(cert: TlsCertificate, host: string, problem: TlsProblem): string[] {
  return [
    '* SSL connection using TLSv1.3 / TLS_AES_256_GCM_SHA384 / X25519 / id-ecPublicKey',
    '* ALPN: server accepted h2',
    '* Server certificate:',
    `*  subject: ${cert.subject.replace(/ = /g, '=')}`,
    `*  start date: ${opensslDate(cert.notBefore)}`,
    `*  expire date: ${opensslDate(cert.notAfter)}`,
    problem === 'name-mismatch' ? `*  subjectAltName does not match host name ${host}` : `*  subjectAltName: host "${host}" matched cert's "${host}"`,
    `*  issuer: ${cert.issuer.replace(/ = /g, '=').replace(/, /g, '; ')}`,
    problem ? `*  SSL certificate verify result: ${problem === 'expired' ? 'certificate has expired (10)' : 'hostname mismatch'}, continuing anyway.` : '*  SSL certificate verify ok.',
  ];
}

interface CurlOpts {
  output?: string;
  remoteName: boolean;
  follow: boolean;
  head: boolean;
  include: boolean;
  verbose: boolean;
  failOnError: boolean;
  silent: boolean;
  showError: boolean;
  insecure: boolean;
  writeOut?: string;
  maxTime?: number;
  method?: string;
  urls: string[];
}

const CURL_VALUE: Readonly<Record<string, keyof CurlOpts | 'ignore'>> = { o: 'output', w: 'writeOut', X: 'method', m: 'maxTime', H: 'ignore', A: 'ignore', e: 'ignore' };
const CURL_FLAG: Readonly<Record<string, keyof CurlOpts | 'ignore'>> = { O: 'remoteName', L: 'follow', I: 'head', i: 'include', v: 'verbose', f: 'failOnError', s: 'silent', S: 'showError', k: 'insecure', '4': 'ignore', '6': 'ignore', '#': 'ignore' };
const CURL_LONG: Readonly<Record<string, string>> = {
  output: 'o', 'remote-name': 'O', location: 'L', head: 'I', include: 'i', verbose: 'v', fail: 'f', 'fail-with-body': 'f', silent: 's', 'show-error': 'S', insecure: 'k', 'write-out': 'w', request: 'X', 'max-time': 'm', header: 'H', 'user-agent': 'A', compressed: '4', 'connect-timeout': 'm',
};

function curlUsage(run: Run, message: string): void {
  fail(run, `curl: ${message}\ncurl: try 'curl --help' or 'curl --manual' for more information`, 2, 'invalid-option');
}

function parseCurl(args: readonly WordToken[], run: Run): CurlOpts | undefined {
  const o: CurlOpts = { remoteName: false, follow: false, head: false, include: false, verbose: false, failOnError: false, silent: false, showError: false, insecure: false, urls: [] };
  const setFlag = (k: keyof CurlOpts | 'ignore') => {
    if (k !== 'ignore') (o as unknown as Record<string, unknown>)[k] = true;
  };
  const setValue = (k: keyof CurlOpts | 'ignore', v: string) => {
    if (k === 'maxTime') o.maxTime = Number(v);
    else if (k !== 'ignore') (o as unknown as Record<string, unknown>)[k] = v;
  };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    const v = a.value;
    if (a.quoted || !v.startsWith('-') || v === '-') {
      o.urls.push(v);
      continue;
    }
    if (v.startsWith('--')) {
      const [name = '', inline] = v.slice(2).split('=', 2);
      if (name === 'data' || name === 'data-raw' || name === 'form' || name === 'upload-file' || name === 'user') {
        run.unsupported(`curl --${name} (sending data) is not simulated; GET and HEAD requests are.`);
        return undefined;
      }
      const short = CURL_LONG[name];
      if (short === undefined) {
        curlUsage(run, `option ${v}: is unknown`);
        return undefined;
      }
      if (short in CURL_VALUE) {
        const val = inline ?? args[i + 1]?.value;
        if (val === undefined) {
          curlUsage(run, `option ${v}: requires parameter`);
          return undefined;
        }
        if (inline === undefined) i += 1;
        setValue(CURL_VALUE[short] ?? 'ignore', val);
      } else setFlag(CURL_FLAG[short] ?? 'ignore');
      continue;
    }
    for (let j = 1; j < v.length; j += 1) {
      const c = v[j] ?? '';
      if (c === 'd' || c === 'F' || c === 'T' || c === 'u') {
        run.unsupported(`curl -${c} (sending data or credentials) is not simulated; GET and HEAD requests are.`);
        return undefined;
      }
      if (c in CURL_VALUE) {
        const rest = v.slice(j + 1);
        const val = rest !== '' ? rest : args[i + 1]?.value;
        if (val === undefined) {
          curlUsage(run, `option -${c}: requires parameter`);
          return undefined;
        }
        if (rest === '') i += 1;
        setValue(CURL_VALUE[c] ?? 'ignore', val);
        break;
      }
      if (!(c in CURL_FLAG)) {
        curlUsage(run, `option -${c}: is unknown`);
        return undefined;
      }
      setFlag(CURL_FLAG[c] ?? 'ignore');
    }
  }
  if (o.urls.length === 0) {
    curlUsage(run, 'no URL specified');
    return undefined;
  }
  return o;
}

function isNullDevice(run: Run, path: string): boolean {
  return run.windows ? /^nul:?$/i.test(path) : path === '/dev/null';
}

/** curl, as shipped on Ubuntu (OpenSSL), macOS (LibreSSL) and Windows (curl.exe with Schannel). */
export function curl(args: readonly WordToken[], run: Run): void {
  const o = parseCurl(args, run);
  if (!o) return;
  const os = osOf(run);
  const errOut = (text: string, status: number) => {
    if (!o.silent || o.showError) run.err(text.endsWith('\n') ? text : `${text}\n`);
    run.error('usage', text.split('\n')[0] ?? text);
    run.status = status;
  };
  for (const raw of o.urls) {
    const u = parseUrl(raw);
    if (!u) {
      errOut(`curl: (3) URL rejected: Malformed input to a URL function`, 3);
      continue;
    }
    if (u.scheme !== 'http' && u.scheme !== 'https' && u.scheme !== 'telnet') {
      errOut(`curl: (1) Protocol "${u.scheme}" not supported`, 1);
      continue;
    }
    const verbose: string[] = [];
    const res = resolveName(run, u.host);
    if (!res.address) {
      if (o.verbose) run.err(`* Could not resolve host: ${u.host}\n* Closing connection\n`);
      errOut(`curl: (6) Could not resolve host: ${u.host}`, 6);
      continue;
    }
    const addr = res.address;
    verbose.push(`*   Trying ${addr}:${u.port}...`);
    const host = hostByAddress(run.world.net, addr);
    const own = run.world.net.interfaces.some((i) => i.ipv4.some((a) => a.address === addr)) || addr.startsWith('127.');
    const unreachable = !own && (!host || !host.reachable);
    if (unreachable || !portOpenOn(run.world.net, addr, u.port)) {
      if (o.verbose) run.err(`${verbose.join('\n')}\n* connect to ${addr} port ${u.port} from 192.0.2.10 port 51022 failed: ${unreachable ? 'Connection timed out' : 'Connection refused'}\n* Failed to connect to ${u.host} port ${u.port} after ${unreachable ? 75003 : 2} ms: Couldn't connect to server\n* Closing connection\n`);
      errOut(`curl: (${unreachable ? 28 : 7}) Failed to connect to ${u.host} port ${u.port} after ${unreachable ? 75003 : 2} ms: ${unreachable ? 'Timeout was reached' : "Couldn't connect to server"}`, unreachable ? 28 : 7);
      continue;
    }
    verbose.push(`* Connected to ${u.host} (${addr}) port ${u.port}`);
    if (u.scheme === 'telnet') {
      if (o.verbose) run.err(verbose.join('\n') + '\n');
      if (o.maxTime !== undefined) {
        errOut(`curl: (28) Operation timed out after ${Math.round(o.maxTime * 1000) + 1} milliseconds with 0 bytes received`, 28);
        continue;
      }
      run.keepRunning({ name: 'curl', command: `curl ${args.map((a) => a.value).join(' ')}` });
      run.note('The port is open: curl stays connected and sends what you type. Press Ctrl+C to close it (add -m 2 to stop after 2 seconds).');
      return;
    }
    if (u.scheme === 'https') {
      const tls = tlsCheck(run.world.net, u.host, addr, run.world.system.now.date);
      if (tls.cert && os !== 'windows') verbose.push(...certLines(tls.cert, u.host, o.insecure ? tls.problem : null));
      if (tls.problem && !o.insecure) {
        if (o.verbose) run.err(`${verbose.slice(0, 2).join('\n')}\n* TLSv1.3 (OUT), TLS alert, ${tls.problem === 'expired' ? 'certificate expired' : 'bad certificate'}\n* Closing connection\n`);
        errOut(`${tlsMessage(os, tls.problem, u.host)}\n${SSL_ADVICE}`, 60);
        continue;
      }
      if (tls.problem && o.insecure) run.note(`-k turned off certificate checks: this certificate ${tls.problem === 'expired' ? 'has expired' : 'is for another name'}, and anyone could impersonate ${u.host}. Fix the certificate instead of hiding the error.`);
    }
    const method = o.head ? 'HEAD' : (o.method?.toUpperCase() ?? 'GET');
    if (method !== 'GET' && method !== 'HEAD') {
      run.unsupported(`curl -X ${method} is not simulated; GET and HEAD requests are.`);
      return;
    }
    const result = httpRequest(run.world.net, run.vfs, u.url, { method: method as 'GET' | 'HEAD', followRedirects: o.follow });
    if (!result.ok) {
      if (result.error === 'too-many-redirects') errOut('curl: (47) Maximum (50) redirects followed', 47);
      else errOut(`curl: (7) Failed to connect to ${result.host} port ${u.port}: Couldn't connect to server`, 7);
      continue;
    }
    const hops = result.hops;
    const last = hops[hops.length - 1]!;
    const headText = (hop: HttpHop) => {
      const h2 = hop.url.startsWith('https');
      return [statusLine(hop, h2), ...headerLines(run, hop, h2), ''].join('\n') + '\n';
    };
    if (o.verbose) {
      const v: string[] = [...verbose];
      hops.forEach((hop, i) => {
        const pu = parseUrl(hop.url);
        const h2 = hop.url.startsWith('https');
        if (i > 0) v.push(`* Issue another request to this URL: '${hop.url}'`);
        v.push(`> ${method} ${pu?.path ?? '/'} ${h2 ? 'HTTP/2' : 'HTTP/1.1'}`, `> Host: ${pu?.host ?? ''}`, `> User-Agent: curl/${CURL_VERSION[os]}`, '> Accept: */*', '> ');
        v.push(`< ${statusLine(hop, h2)}`, ...headerLines(run, hop, h2).map((l) => `< ${l}`), '< ');
      });
      run.err(v.join('\n') + '\n');
    }
    if (o.failOnError && last.response.status >= 400) {
      errOut(`curl: (22) The requested URL returned error: ${last.response.status}`, 22);
      continue;
    }
    let content = '';
    if (o.head) content = hops.map(headText).join('');
    else {
      if (o.include) content = hops.map(headText).join('');
      content += last.response.body;
    }
    const target = o.output ?? (o.remoteName ? urlFileName(u.url) : undefined);
    if (o.remoteName && o.output === undefined && /\/$/.test(u.path)) {
      errOut('curl: Remote file name has no length!\ncurl: (23) Failed writing received data to disk/application', 23);
      continue;
    }
    if (target !== undefined && !isNullDevice(run, target)) {
      const abs = run.resolve(target);
      const parent = abs === undefined ? undefined : lookup(run.vfs, parentPath(abs, run.vfs.style));
      if (abs === undefined || !parent || parent.node.kind !== 'dir') {
        errOut(`curl: (23) Failure writing output to destination`, 23);
        continue;
      }
      if (lookup(run.vfs, abs)?.node.kind === 'dir') {
        errOut(`curl: (23) Failure writing output to destination`, 23);
        continue;
      }
      writeLocal(run, abs, content);
    } else if (target === undefined) run.out(content);
    if ((target !== undefined || !run.stdoutIsTerminal) && !o.silent && !o.verbose) {
      const n = bytes(content);
      run.err(`  % Total    % Received % Xferd  Average Speed   Time    Time     Time  Current\n                                 Dload  Upload   Total   Spent    Left  Speed\n100${String(n).padStart(6)}  100${String(n).padStart(6)}    0     0${String(n * 62).padStart(7)}      0 --:--:-- --:--:-- --:--:--${String(n * 66).padStart(6)}\n`);
    }
    if (o.verbose) run.err(`* Connection #0 to host ${parseUrl(last.url)?.host ?? u.host} left intact\n`);
    if (o.writeOut !== undefined) {
      const text = o.writeOut
        .replace(/%\{http_code\}|%\{response_code\}/g, String(last.response.status))
        .replace(/%\{url_effective\}/g, last.url)
        .replace(/%\{redirect_url\}/g, last.response.status >= 300 && last.response.status < 400 ? (parseUrl(new URLish(last.url, last.response.headers['location'] ?? '').href)?.url ?? '') : '')
        .replace(/%\{num_redirects\}/g, String(hops.length - 1))
        .replace(/%\{content_type\}/g, last.response.headers['content-type'] ?? '')
        .replace(/\\n/g, '\n');
      run.out(text);
    }
  }
}

/** Minimal URL joining for Location headers (absolute or path). */
class URLish {
  readonly href: string;
  constructor(base: string, location: string) {
    this.href = location.startsWith('http') ? location : `${/^[a-z]+:\/\/[^/]+/i.exec(base)?.[0] ?? ''}${location}`;
  }
}

// ───────────────────────────── wget (Linux) ─────────────────────────────

export function wget(args: readonly WordToken[], run: Run): void {
  let output: string | undefined;
  let quiet = false;
  let serverResponse = false;
  let noCheck = false;
  let maxRedirect = 20;
  const urls: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const v = args[i]?.value ?? '';
    if (v === '-O' || v === '--output-document') {
      output = args[i + 1]?.value;
      i += 1;
    } else if (v.startsWith('--output-document=')) output = v.slice(18);
    else if (v.startsWith('-O') && v.length > 2) output = v.slice(2);
    else if (v === '-q' || v === '--quiet') quiet = true;
    else if (v === '-S' || v === '--server-response') serverResponse = true;
    else if (v === '--no-check-certificate') noCheck = true;
    else if (v.startsWith('--max-redirect=')) maxRedirect = Number(v.slice(15));
    else if (v === '-c' || v === '--continue' || v === '-nv' || v === '--no-verbose') continue;
    else if (v.startsWith('-')) return fail(run, `wget: invalid option -- '${v.replace(/^-+/, '')}'\nUsage: wget [OPTION]... [URL]...\n\nTry \`wget --help' for more options.`, 2, 'invalid-option');
    else urls.push(v);
  }
  if (urls.length === 0) return fail(run, "wget: missing URL\nUsage: wget [OPTION]... [URL]...\n\nTry `wget --help' for more options.", 1, 'usage');
  const now = `${run.world.system.now.date} ${run.world.system.now.time}`;
  const log: string[] = [];
  const say = (line: string) => {
    if (!quiet) log.push(line);
  };
  let status = 0;
  for (const raw of urls) {
    let url = parseUrl(raw)?.url ?? raw;
    let redirects = 0;
    for (;;) {
      const u = parseUrl(url);
      if (!u) break;
      say(`--${now}--  ${url}`);
      const res = resolveName(run, u.host);
      if (!res.address) {
        say(`Resolving ${u.host} (${u.host})... failed: Name or service not known.`, );
        say(`wget: unable to resolve host address '${u.host}'`);
        status = 4;
        break;
      }
      say(`Resolving ${u.host} (${u.host})... ${res.address}`);
      const h = hostByAddress(run.world.net, res.address);
      if ((h && !h.reachable) || !portOpenOn(run.world.net, res.address, u.port)) {
        say(`Connecting to ${u.host} (${u.host})|${res.address}|:${u.port}... failed: ${h && !h.reachable ? 'Connection timed out' : 'Connection refused'}.`);
        status = 4;
        break;
      }
      say(`Connecting to ${u.host} (${u.host})|${res.address}|:${u.port}... connected.`);
      if (u.scheme === 'https') {
        const tls = tlsCheck(run.world.net, u.host, res.address, run.world.system.now.date);
        if (tls.problem && tls.cert) {
          const issuer = tls.cert.issuer.split(', ').reverse().map((p) => p.replace(' = ', '=')).join(',');
          if (!noCheck) {
            say(`ERROR: cannot verify ${u.host}'s certificate, issued by '${issuer}':`);
            say(tls.problem === 'expired' ? '  Issued certificate has expired.' : `  The certificate's owner does not match hostname '${u.host}'`);
            say(`To connect to ${u.host} insecurely, use \`--no-check-certificate'.`);
            status = 5;
            break;
          }
          say(`WARNING: cannot verify ${u.host}'s certificate, issued by '${issuer}':`);
          say(tls.problem === 'expired' ? '  Issued certificate has expired.' : `  The certificate's owner does not match hostname '${u.host}'`);
          run.note(`--no-check-certificate turned off certificate checks: anyone could impersonate ${u.host}. Fix the certificate instead of hiding the error.`);
        }
      }
      const r = httpRequest(run.world.net, run.vfs, url, {});
      if (!r.ok) {
        status = 4;
        break;
      }
      const hop = r.hops[0]!;
      say('HTTP request sent, awaiting response... ' + `${hop.response.status} ${hop.response.reason}`);
      if (serverResponse) for (const l of [`  HTTP/1.1 ${hop.response.status} ${hop.response.reason}`, ...headerLines(run, hop, false).map((x) => `  ${x}`)]) say(l);
      const loc = hop.response.headers['location'];
      if (hop.response.status >= 300 && hop.response.status < 400 && loc) {
        const next = new URLish(url, loc).href;
        say(`Location: ${loc} [following]`);
        redirects += 1;
        if (redirects > maxRedirect) {
          say(`${maxRedirect} redirections exceeded.`);
          status = 8;
          break;
        }
        url = next;
        continue;
      }
      if (hop.response.status >= 400) {
        say(`${now} ERROR ${hop.response.status}: ${hop.response.reason}.`, );
        say('');
        status = 8;
        break;
      }
      const body = hop.response.body;
      const n = bytes(body);
      say(`Length: ${n} [${(hop.response.headers['content-type'] ?? 'text/plain').split(';')[0]}]`);
      if (output === '-') {
        say('Saving to: \'STDOUT\'');
        run.out(body);
        break;
      }
      let name = output ?? urlFileName(url);
      if (output === undefined) {
        const base = name;
        for (let k = 1; run.find(name)?.found; k += 1) name = `${base}.${k}`;
      }
      const abs = run.resolve(name);
      if (abs === undefined) {
        status = 3;
        break;
      }
      say(`Saving to: '${name}'`, );
      say('');
      say(`${name.slice(0, 18).padEnd(19)} 100%[===================>]${String(n).padStart(8)}  --.-KB/s    in 0s      `);
      say('');
      say(`${now} (${(n / 8.5).toFixed(2)} MB/s) - '${name}' saved [${n}/${n}]`);
      say('');
      writeLocal(run, abs, body);
      break;
    }
  }
  if (log.length > 0) run.err(log.join('\n') + '\n');
  run.status = status;
}

// ───────────────────────────── Invoke-WebRequest ─────────────────────────────

export function invokeWebRequest(args: readonly WordToken[], run: Run): void {
  const b = bindParams('Invoke-WebRequest', args, { named: ['Uri', 'OutFile', 'Method', 'MaximumRedirection', 'Headers', 'UserAgent', 'TimeoutSec'], positional: ['Uri'], switches: ['SkipHttpErrorCheck', 'SkipCertificateCheck', 'UseBasicParsing', 'PassThru', 'DisableKeepAlive'] }, run);
  if (!b.ok) return;
  const { values, switches } = b.bound;
  const raw = values['Uri']?.value;
  if (!raw) {
    run.unsupported('Invoke-WebRequest prompts for the Uri when it is missing; give it: Invoke-WebRequest -Uri https://lab.example.');
    return;
  }
  const u = parseUrl(raw);
  if (!u || (u.scheme !== 'http' && u.scheme !== 'https')) return fail(run, `Invoke-WebRequest: The '${raw.split(':')[0]}' scheme is not supported.`, 1);
  const method = (values['Method']?.value ?? 'Get').toLowerCase();
  if (method !== 'get' && method !== 'head') {
    run.unsupported(`Invoke-WebRequest -Method ${values['Method']?.value} is not simulated; Get and Head are.`);
    return;
  }
  const res = resolveName(run, u.host);
  if (!res.address) return fail(run, `Invoke-WebRequest: No such host is known. (${u.host}:${u.port})`, 1, 'no-such-path');
  const h = hostByAddress(run.world.net, res.address);
  if (h && !h.reachable) return fail(run, `Invoke-WebRequest: A connection attempt failed because the connected party did not properly respond after a period of time, or established connection failed because connected host has failed to respond. (${u.host}:${u.port})`, 1);
  if (!portOpenOn(run.world.net, res.address, u.port)) return fail(run, `Invoke-WebRequest: No connection could be made because the target machine actively refused it. (${u.host}:${u.port})`, 1);
  if (u.scheme === 'https') {
    const tls = tlsCheck(run.world.net, u.host, res.address, run.world.system.now.date);
    if (tls.problem && !switches.has('SkipCertificateCheck')) return fail(run, 'Invoke-WebRequest: The SSL connection could not be established, see inner exception.', 1);
    if (tls.problem) run.note(`-SkipCertificateCheck turned off certificate checks: anyone could impersonate ${u.host}. Fix the certificate instead of hiding the error.`);
  }
  const maxRedir = values['MaximumRedirection'] ? Number(values['MaximumRedirection'].value) : 5;
  const r = httpRequest(run.world.net, run.vfs, u.url, { method: method === 'head' ? 'HEAD' : 'GET', followRedirects: maxRedir > 0 });
  if (!r.ok) return fail(run, `Invoke-WebRequest: No such host is known. (${r.host}:${u.port})`, 1, 'no-such-path');
  const hops = r.hops.slice(0, maxRedir + 1);
  const last = hops[hops.length - 1]!;
  const status = last.response.status;
  const redirectLeft = status >= 300 && status < 400 && last.response.headers['location'] !== undefined;
  if ((status >= 400 || redirectLeft) && !switches.has('SkipHttpErrorCheck')) {
    return fail(run, `Invoke-WebRequest: Response status code does not indicate success: ${status} (${last.response.reason}).`, 1);
  }
  const body = method === 'head' ? '' : last.response.body;
  const outFile = values['OutFile']?.value;
  if (outFile !== undefined) {
    let abs = run.resolve(outFile);
    if (abs !== undefined && lookup(run.vfs, abs)?.node.kind === 'dir') abs = join(run, abs, urlFileName(last.url));
    const parent = abs === undefined ? undefined : lookup(run.vfs, parentPath(abs, run.vfs.style));
    if (abs === undefined || !parent || parent.node.kind !== 'dir') return fail(run, `Invoke-WebRequest: Could not find a part of the path '${abs ?? outFile}'.`, 1, 'no-such-path');
    writeLocal(run, abs, body);
    if (!switches.has('PassThru')) return;
  }
  const headers = headerLines(run, last, false).map((l) => l.split(': ')[0] ?? '');
  const shownHeaders = headers.slice(0, 4).map((k) => `[${k}, System.String[]]`).join(', ') + (headers.length > 4 ? '…' : '');
  const raw1 = [`HTTP/1.1 ${status} ${last.response.reason}`, ...headerLines(run, last, false), '', ...(body === '' ? [] : [body.length > 120 ? `${body.slice(0, 120)}…` : body.replace(/\n$/, '')])].join('\n');
  const obj: PsObject = {
    typeName: 'Microsoft.PowerShell.Commands.BasicHtmlWebResponseObject',
    props: {
      StatusCode: status,
      StatusDescription: last.response.reason,
      Content: body.replace(/\n$/, ''),
      RawContent: raw1,
      Headers: `{${shownHeaders}}`,
      Images: '{}',
      InputFields: '{}',
      Links: '{}',
      RawContentLength: bytes(body),
      RelationLink: '{}',
    },
  };
  run.outObjects([obj], listView);
}

/** Expiry facts used by the cert questions (also shown by `curl -v` on Linux and macOS). */
export function certSummary(cert: TlsCertificate): { notBefore: string; notAfter: string } {
  return { notBefore: opensslDate(cert.notBefore), notAfter: opensslDate(cert.notAfter) };
}
