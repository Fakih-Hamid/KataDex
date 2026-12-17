/**
 * TLS certificates and file checksums: `openssl s_client` / `openssl x509` (OpenSSL 3 on Ubuntu,
 * LibreSSL on macOS, absent on Windows), and real SHA-256 / SHA-1 digests with `sha256sum`, `sha1sum`,
 * `shasum`, `Get-FileHash` and `certutil -hashfile`. Certificates are never printed in PEM form: the
 * simulator shows a placeholder line that `openssl x509` reads back.
 */
import type { Run } from '../../exec.ts';
import type { PsObject } from '../../pwsh-objects.ts';
import { sha256 } from '../../sha256.ts';
import type { WordToken } from '../../types.ts';
import { lookup, splitLines } from '../../vfs.ts';
import { certificateFor, daysUntil, hostByAddress, opensslDate, portOpenOn, tlsCheck } from '../../world/net.ts';
import type { TlsCertificate } from '../../world/types.ts';
import { bindParams } from '../args.ts';
import { psTable } from './netcmds.ts';
import { sha1 } from './sha1.ts';
import { fail, osOf, resolveName } from './shared.ts';

// ───────────────────────────── openssl ─────────────────────────────

const PEM_MARK = /\[PEM certificate of ([^\]\s]+): not shown by the simulator\]/;

function libre(run: Run): boolean {
  return osOf(run) === 'macos';
}

function dn(run: Run, text: string): string {
  if (!libre(run)) return text;
  return ` /${text.split(', ').map((p) => p.replace(' = ', '=')).join('/')}`;
}

export function openssl(args: readonly WordToken[], run: Run): void {
  const sub = args[0]?.value;
  const rest = args.slice(1);
  if (sub === 'version') {
    run.out(libre(run) ? 'LibreSSL 3.3.6\n' : 'OpenSSL 3.0.13 30 Jan 2024 (Library: OpenSSL 3.0.13 30 Jan 2024)\n');
    return;
  }
  if (sub === 's_client') return sClient(rest, run, args);
  if (sub === 'x509') return x509(rest, run);
  if (sub === undefined) {
    run.unsupported('openssl without a subcommand opens its interactive prompt, which is not simulated; use openssl s_client, openssl x509 or openssl version.');
    return;
  }
  run.unsupported(`openssl ${sub} is not simulated; s_client, x509 and version are.`);
}

function sClient(args: readonly WordToken[], run: Run, all: readonly WordToken[]): void {
  let connect: string | undefined;
  let servername: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const v = args[i]?.value ?? '';
    if (v === '-connect') {
      connect = args[i + 1]?.value;
      i += 1;
    } else if (v === '-servername') {
      servername = args[i + 1]?.value;
      i += 1;
    } else if (v === '-showcerts' || v === '-brief' || v === '-quiet' || v === '-verify_return_error') continue;
    else if (!v.startsWith('-') && connect === undefined) connect = v;
    else {
      run.unsupported(`openssl s_client ${v} is not simulated; -connect HOST:PORT and -servername NAME are.`);
      return;
    }
  }
  const [host = 'localhost', portText = '443'] = (connect ?? 'localhost:443').split(':');
  const port = Number(portText);
  const res = resolveName(run, host);
  if (!res.address) {
    fail(run, libre(run) ? `getaddrinfo: nodename nor servname provided, or not known\nconnect:errno=0` : `40E7F0A1E57F0000:error:10080002:BIO routines:BIO_lookup_ex:system lib:../crypto/bio/bio_addr.c:738:Name or service not known\nconnect:errno=0`, 1);
    return;
  }
  const h = hostByAddress(run.world.net, res.address);
  if ((h && !h.reachable) || !portOpenOn(run.world.net, res.address, port)) {
    fail(run, libre(run) ? 'connect: Connection refused\nconnect:errno=61' : `40E7F0A1E57F0000:error:8000006F:system library:BIO_connect:Connection refused:../crypto/bio/bio_sock2.c:114:calling connect()\n40E7F0A1E57F0000:error:10000067:BIO routines:BIO_connect:connect error:../crypto/bio/bio_sock2.c:116:\nconnect:errno=111`, 1);
    return;
  }
  const sni = servername ?? host;
  const tls = tlsCheck(run.world.net, sni, res.address, run.world.system.now.date);
  const cert = tls.cert;
  if (!cert) {
    run.unsupported(`${host} has no TLS certificate in this simulation (port ${port} does not speak TLS here).`);
    return;
  }
  const verifyErr = tls.problem === 'expired' ? '10 (certificate has expired)' : tls.problem === 'not-yet-valid' ? '9 (certificate is not yet valid)' : null;
  const err: string[] = [`depth=1 ${dn(run, cert.issuer).trim()}`, 'verify return:1', `depth=0 ${dn(run, cert.subject).trim()}`];
  if (tls.problem === 'expired') err.push('verify error:num=10:certificate has expired', `notAfter=${opensslDate(cert.notAfter)}`);
  err.push('verify return:1');
  const out = [
    'CONNECTED(00000003)',
    '---',
    'Certificate chain',
    ` 0 s:${cert.subject}`,
    `   i:${cert.issuer}`,
    '   a:PKEY: id-ecPublicKey, 256 (bit); sigalg: ecdsa-with-SHA256',
    `   v:NotBefore: ${opensslDate(cert.notBefore)}; NotAfter: ${opensslDate(cert.notAfter)}`,
    '---',
    'Server certificate',
    `[PEM certificate of ${cert.host}: not shown by the simulator]`,
    `subject=${cert.subject}`,
    `issuer=${cert.issuer}`,
    '---',
    'No client certificate CA names sent',
    'Peer signing digest: SHA256',
    'Peer signature type: ECDSA',
    'Server Temp Key: X25519, 253 bits',
    '---',
    'SSL handshake has read 1342 bytes and written 393 bytes',
    `Verification${verifyErr ? ' error' : ''}: ${verifyErr ? verifyErr.replace(/^\d+ \(|\)$/g, '') : 'OK'}`,
    '---',
    'New, TLSv1.3, Cipher is TLS_AES_256_GCM_SHA384',
    `Verify return code: ${verifyErr ?? '0 (ok)'}`,
    '---',
  ];
  if (run.stdin === null) {
    run.err(err.join('\n') + '\n');
    run.out(out.join('\n') + '\n');
    run.keepRunning({ name: 'openssl', command: `openssl ${all.map((a) => a.value).join(' ')}` });
    run.note('s_client keeps the connection open and waits for you to type: add < /dev/null to send nothing and close at once. Press Ctrl+C to stop it.');
    return;
  }
  run.err(err.join('\n') + '\n');
  run.out(out.join('\n') + '\n');
  run.err('DONE\n');
}

function x509(args: readonly WordToken[], run: Run): void {
  let input: string | null = run.stdin;
  const order: string[] = [];
  let noout = false;
  let checkend: number | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const v = args[i]?.value ?? '';
    if (v === '-noout') noout = true;
    else if (v === '-in') {
      const f = args[i + 1];
      i += 1;
      const hit = f ? run.find(f) : undefined;
      if (!hit?.found || hit.found.node.kind !== 'file') {
        fail(run, libre(run) ? `Error opening Certificate ${f?.value ?? ''}\nunable to load certificate` : `Could not open file or uri for loading certificate from ${f?.value ?? ''}\nUnable to load certificate`, 1, 'no-such-path');
        return;
      }
      input = hit.found.node.content;
    } else if (['-subject', '-issuer', '-dates', '-startdate', '-enddate', '-serial', '-fingerprint', '-ext'].includes(v)) {
      order.push(v);
      if (v === '-ext') i += 1;
    } else if (v === '-sha256' || v === '-sha1' || v === '-nameopt') {
      if (v === '-nameopt') i += 1;
    } else if (v === '-checkend') {
      checkend = Number(args[i + 1]?.value ?? '0');
      i += 1;
    } else if (v === '-text') {
      run.unsupported('openssl x509 -text is not simulated; -subject, -issuer, -dates, -enddate, -serial, -fingerprint and -checkend are.');
      return;
    } else {
      fail(run, `x509: Unknown option or message digest: ${v.replace(/^-/, '')}\nx509: Use -help for summary.`, 1, 'invalid-option');
      return;
    }
  }
  if (input === null) {
    run.unsupported('openssl x509 reads a certificate from standard input: pipe s_client into it (… < /dev/null | openssl x509 -noout -dates) or give -in FILE.');
    return;
  }
  const host = PEM_MARK.exec(input)?.[1];
  const cert: TlsCertificate | undefined = host ? certificateFor(run.world.net, host) : undefined;
  if (!cert) {
    fail(run, libre(run) ? 'unable to load certificate' : 'Could not read certificate from <stdin>\nUnable to load certificate', 1);
    return;
  }
  const lines: string[] = [];
  for (const o of order) {
    if (o === '-subject') lines.push(`subject=${dn(run, cert.subject)}`);
    else if (o === '-issuer') lines.push(`issuer=${dn(run, cert.issuer)}`);
    else if (o === '-dates') lines.push(`notBefore=${opensslDate(cert.notBefore)}`, `notAfter=${opensslDate(cert.notAfter)}`);
    else if (o === '-startdate') lines.push(`notBefore=${opensslDate(cert.notBefore)}`);
    else if (o === '-enddate') lines.push(`notAfter=${opensslDate(cert.notAfter)}`);
    else if (o === '-serial') lines.push(`serial=${cert.serial.replace(/:/g, '')}`);
    else if (o === '-fingerprint') lines.push(`${libre(run) ? 'SHA256' : 'sha256'} Fingerprint=${cert.sha256Fingerprint}`);
    else if (o === '-ext') lines.push('X509v3 Subject Alternative Name: ', `    ${cert.sans.map((s) => `DNS:${s}`).join(', ')}`);
  }
  if (!noout) lines.push(`[PEM certificate of ${cert.host}: not shown by the simulator]`);
  if (checkend !== undefined) {
    const left = daysUntil(cert.notAfter, run.world.system.now.date) * 86400;
    lines.push(left <= checkend ? 'Certificate will expire' : 'Certificate will not expire');
    if (left <= checkend) run.status = 1;
  }
  if (lines.length > 0) run.out(lines.join('\n') + '\n');
}

// ───────────────────────────── Checksums ─────────────────────────────

type Algo = 'sha1' | 'sha256';

function digest(algo: Algo, text: string): string {
  return algo === 'sha1' ? sha1(text) : sha256(text);
}

/** Expected `{hash, name}` pairs of a checksum file (GNU `hash  name`, `hash *name` or BSD `SHA256 (name) = hash`). */
export function checksumLines(text: string): { hash: string; name: string }[] {
  const out: { hash: string; name: string }[] = [];
  for (const line of splitLines(text)) {
    const gnu = /^([0-9a-fA-F]{40}|[0-9a-fA-F]{64}) [ *](.+)$/.exec(line);
    if (gnu) {
      out.push({ hash: (gnu[1] ?? '').toLowerCase(), name: gnu[2] ?? '' });
      continue;
    }
    const bsd = /^SHA(?:1|256) \((.+)\) = ([0-9a-fA-F]+)$/.exec(line);
    if (bsd) out.push({ hash: (bsd[2] ?? '').toLowerCase(), name: bsd[1] ?? '' });
  }
  return out;
}

/** GNU sha256sum / sha1sum and Perl shasum. */
export function checksumTool(tool: 'sha256sum' | 'sha1sum' | 'shasum', args: readonly WordToken[], run: Run): void {
  let algo: Algo = tool === 'sha256sum' ? 'sha256' : 'sha1';
  let check = false;
  let quiet = false;
  let statusOnly = false;
  const files: WordToken[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    const v = a.value;
    if (a.quoted || !v.startsWith('-') || v === '-') {
      files.push(a);
      continue;
    }
    if (v === '-c' || v === '--check') check = true;
    else if (v === '--quiet') quiet = true;
    else if (v === '--status' || v === '-s') statusOnly = true;
    else if (tool === 'shasum' && (v === '-a' || v === '--algorithm')) {
      const n = args[i + 1]?.value;
      i += 1;
      if (n === '1') algo = 'sha1';
      else if (n === '256') algo = 'sha256';
      else if (n === '224' || n === '384' || n === '512' || n === '512224' || n === '512256') {
        run.unsupported(`shasum -a ${n} is not simulated; -a 1 and -a 256 are.`);
        return;
      } else return fail(run, `shasum: Unrecognized algorithm`, 1, 'invalid-option');
    } else if (tool === 'shasum' && /^-a\d+$/.test(v)) algo = v === '-a1' ? 'sha1' : 'sha256';
    else if (tool === 'shasum' && /^-[cba]+$/.test(v)) {
      if (v.includes('c')) check = true;
    } else if (v === '-b' || v === '-t' || v === '--binary' || v === '--text') continue;
    else if (tool === 'shasum') return fail(run, `Unknown option: ${v.replace(/^-+/, '')}\nType shasum -h for help`, 1, 'invalid-option');
    else return fail(run, `${tool}: invalid option -- '${v.replace(/^-+/, '')}'\nTry '${tool} --help' for more information.`, 1, 'invalid-option');
  }
  const read = (tok: WordToken | string): { text: string } | { error: string } => {
    const name = typeof tok === 'string' ? tok : tok.value;
    if (name === '-') return run.stdin === null ? { error: 'stdin' } : { text: run.stdin };
    const hit = run.find(tok);
    if (!hit?.found) return { error: 'No such file or directory' };
    if (hit.found.node.kind !== 'file') return { error: 'Is a directory' };
    return { text: hit.found.node.content };
  };
  if (!check) {
    const targets = files.length > 0 ? files : null;
    if (!targets) {
      if (run.stdin === null) {
        run.unsupported(`${tool} without a file reads the keyboard until Ctrl-D, which is not simulated: give a file name.`);
        return;
      }
      run.out(`${digest(algo, run.stdin)}  -\n`);
      return;
    }
    for (const f of targets) {
      const r = read(f);
      if ('error' in r) {
        fail(run, `${tool}: ${f.value}: ${r.error}`, 1, r.error === 'Is a directory' ? 'is-a-directory' : 'no-such-path');
        continue;
      }
      run.out(`${digest(algo, r.text)}  ${f.value}\n`);
    }
    return;
  }
  const sumFile = files[0];
  if (!sumFile) {
    run.unsupported(`${tool} -c without a file reads the keyboard; give the checksum file: ${tool} -c app.tar.gz.sha256.`);
    return;
  }
  const sums = read(sumFile);
  if ('error' in sums) return fail(run, `${tool}: ${sumFile.value}: ${sums.error}`, 1, 'no-such-path');
  const entries = checksumLines(sums.text);
  if (entries.length === 0) return fail(run, `${tool}: ${sumFile.value}: no properly formatted ${tool === 'shasum' ? '' : 'checksum '}lines found`, 1);
  let mismatched = 0;
  let unreadable = 0;
  const out: string[] = [];
  for (const e of entries) {
    const r = read(e.name);
    if ('error' in r) {
      unreadable += 1;
      run.err(`${tool}: ${e.name}: No such file or directory\n`);
      out.push(`${e.name}: FAILED open or read`);
      continue;
    }
    const a: Algo = tool === 'shasum' ? (e.hash.length === 40 ? 'sha1' : 'sha256') : algo;
    const ok = digest(a, r.text) === e.hash;
    if (!ok) mismatched += 1;
    if (!ok || !quiet) out.push(`${e.name}: ${ok ? 'OK' : 'FAILED'}`);
  }
  if (!statusOnly && out.length > 0) run.out(out.join('\n') + '\n');
  if (!statusOnly && unreadable > 0) run.err(`${tool}: WARNING: ${unreadable} listed file${unreadable > 1 ? 's' : ''} could not be read\n`);
  if (!statusOnly && mismatched > 0) run.err(`${tool}: WARNING: ${mismatched} computed checksum${mismatched > 1 ? 's' : ''} did NOT match\n`);
  if (mismatched + unreadable > 0) run.status = 1;
}

export function getFileHash(args: readonly WordToken[], run: Run): void {
  const b = bindParams('Get-FileHash', args, { named: ['Path', 'Algorithm', 'LiteralPath', 'InputStream'], positional: ['Path'], switches: [] }, run);
  if (!b.ok) return;
  const algoText = (b.bound.values['Algorithm']?.value ?? 'SHA256').toUpperCase();
  if (algoText !== 'SHA256' && algoText !== 'SHA1') {
    if (['SHA384', 'SHA512', 'MD5'].includes(algoText)) {
      run.unsupported(`Get-FileHash -Algorithm ${algoText} is not simulated; SHA256 (the default) and SHA1 are.`);
      return;
    }
    fail(run, `Get-FileHash: Cannot validate argument on parameter 'Algorithm'. The argument "${b.bound.values['Algorithm']?.value}" does not belong to the set "SHA1,SHA256,SHA384,SHA512,MD5" specified by the ValidateSet attribute. Supply an argument that is in the set and then try the command again.`, 1, 'unknown-parameter');
    return;
  }
  const pathTok = b.bound.values['Path'] ?? b.bound.values['LiteralPath'];
  if (!pathTok) {
    run.unsupported('Get-FileHash prompts for the Path when it is missing; give it: Get-FileHash .\\app.tar.gz.');
    return;
  }
  const hit = run.find(pathTok);
  if (!hit?.found) {
    fail(run, `Get-FileHash: Cannot find path '${hit?.path ?? pathTok.value}' because it does not exist.`, 1, 'no-such-path');
    return;
  }
  if (hit.found.node.kind !== 'file') return;
  const hash = digest(algoText === 'SHA1' ? 'sha1' : 'sha256', hit.found.node.content).toUpperCase();
  const obj: PsObject = { typeName: 'Microsoft.Powershell.Utility.FileHash', props: { Algorithm: algoText, Hash: hash, Path: hit.found.canonicalPath } };
  run.outObjects([obj], (objs) => psTable(objs, [{ key: 'Algorithm', width: 15 }, { key: 'Hash', width: 70 }, { key: 'Path', width: 4 }]));
}

/** certutil -hashfile FILE [ALGORITHM] (cmd and PowerShell): SHA1 when no algorithm is given. */
export function certutil(args: readonly WordToken[], run: Run): void {
  const verb = args[0]?.value.toLowerCase();
  if (verb !== '-hashfile' && verb !== '/hashfile') {
    run.unsupported('Only certutil -hashfile FILE [SHA256] is simulated.');
    return;
  }
  const file = args[1];
  if (!file) {
    fail(run, 'CertUtil: -hashfile command FAILED: 0x80070057 (WIN32: 87 ERROR_INVALID_PARAMETER)\nCertUtil: The parameter is incorrect.', -2147024809);
    return;
  }
  const algoText = (args[2]?.value ?? 'SHA1').toUpperCase();
  if (algoText !== 'SHA1' && algoText !== 'SHA256') {
    if (['MD2', 'MD4', 'MD5', 'SHA384', 'SHA512'].includes(algoText)) {
      run.unsupported(`certutil -hashfile with ${algoText} is not simulated; SHA1 (the default) and SHA256 are.`);
      return;
    }
    fail(run, `CertUtil: -hashfile command FAILED: 0x80090008 (-2146893816 NTE_BAD_ALGID)\nCertUtil: Invalid algorithm specified.`, -2146893816);
    return;
  }
  const hit = run.find(file);
  if (!hit?.found || hit.found.node.kind !== 'file') {
    fail(run, 'CertUtil: -hashfile command FAILED: 0x80070002 (WIN32: 2 ERROR_FILE_NOT_FOUND)\nCertUtil: The system cannot find the file specified.', -2147024894, 'no-such-path');
    return;
  }
  const hash = digest(algoText === 'SHA1' ? 'sha1' : 'sha256', hit.found.node.content);
  run.out(`${algoText} hash of ${file.value}:\n${hash}\nCertUtil: -hashfile command completed successfully.\n`);
}

/** The SHA-256 of a file in a VFS (lowercase hex), for goal truths. */
export function fileSha256(vfs: Parameters<typeof lookup>[0], abs: string): string | undefined {
  const n = lookup(vfs, abs)?.node;
  return n?.kind === 'file' ? sha256(n.content) : undefined;
}

export function fileSha1(vfs: Parameters<typeof lookup>[0], abs: string): string | undefined {
  const n = lookup(vfs, abs)?.node;
  return n?.kind === 'file' ? sha1(n.content) : undefined;
}
