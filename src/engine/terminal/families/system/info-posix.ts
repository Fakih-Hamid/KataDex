/**
 * System family, POSIX disk and system information: df (-h, -k, -T, path operands; BSD 512-blocks and
 * inode columns), du (-s, -h, -k, -a, -c, -d / --max-depth; BSD 512-blocks), free (-h, -m, -g, -k;
 * Linux only), vm_stat (macOS), uptime (-p, -s on Linux), uname (-a -s -r -m -n -o -v -p), hostnamectl
 * (Linux) and sw_vers (macOS). Commands of the other system answer `command not found` honestly.
 * Disk figures come from the system slice plus the session's files (big files declared by fixtures,
 * deleted files still held open by a process).
 */
import type { CommandDef } from '../../profiles/profile.ts';
import type { Vfs, VfsNode } from '../../types.ts';
import { lookup } from '../../vfs.ts';
import { fileKb, humanSize, osFor, uptime, usageKb, type FsUsage } from '../../world/system.ts';
import { def, fail, fsUsage, gnu, type Flavor } from './shared.ts';

// ───────────────────────────── df ─────────────────────────────

function bsdHuman(kb: number): string {
  const units = ['Ki', 'Mi', 'Gi', 'Ti'];
  let v = kb;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v < 10 ? (Math.round(v * 10) / 10).toString() : Math.round(v).toString()}${units[i]}`;
}

function macSource(u: FsUsage): string {
  return u.fs.mount === '/' ? '/dev/disk3s1s1' : u.fs.source;
}

function dfCommand(f: Flavor): CommandDef {
  return def('df', 'external', (args, run) => {
    let human = false;
    let typed = false;
    const paths: string[] = [];
    for (const a of args) {
      const v = a.value;
      if (v === '--human-readable') human = true;
      else if (v === '--print-type' && gnu(f)) typed = true;
      else if (/^-[hkTPlH]+$/.test(v)) {
        for (const c of v.slice(1)) {
          if (c === 'h' || c === 'H') human = true;
          else if (c === 'T') {
            if (!gnu(f)) {
              fail(run, 'invalid-option', 'df: option requires an argument -- T\nusage: df [-b | -g | -H | -h | -k | -m | -P] [-acilnY] [-,] [-T type] [file | filesystem ...]');
              return;
            }
            typed = true;
          }
        }
      } else if (v.startsWith('-')) {
        if (gnu(f)) fail(run, 'invalid-option', `df: invalid option -- '${v.replace(/^-+/, '').slice(0, 1)}'\nTry 'df --help' for more information.`);
        else fail(run, 'invalid-option', `df: illegal option -- ${v.replace(/^-+/, '').slice(0, 1)}\nusage: df [-b | -g | -H | -h | -k | -m | -P] [-acilnY] [-,] [-T type] [file | filesystem ...]`);
        return;
      } else paths.push(v);
    }
    let rows = fsUsage(run).filter((u) => u.fs.drive === undefined);
    if (!gnu(f)) rows = rows.filter((u) => u.fs.mount === '/');
    if (paths.length > 0) {
      const picked: FsUsage[] = [];
      for (const p of paths) {
        const abs = run.resolve(p);
        if (abs === undefined || !lookup(run.vfs, abs)) {
          fail(run, 'no-such-path', gnu(f) ? `df: ${p}: No such file or directory` : `df: ${p}: No such file or directory`);
          continue;
        }
        const best = [...rows].filter((u) => abs === u.fs.mount || abs.startsWith(u.fs.mount === '/' ? '/' : `${u.fs.mount}/`)).sort((a, b) => b.fs.mount.length - a.fs.mount.length)[0];
        if (best) picked.push(best);
      }
      rows = picked;
      if (rows.length === 0) return;
    }
    if (gnu(f)) {
      const size = (kb: number) => (human ? humanSize(kb) : String(kb));
      const head = ['Filesystem', ...(typed ? ['Type'] : []), human ? 'Size' : '1K-blocks', 'Used', human ? 'Avail' : 'Available', 'Use%', 'Mounted on'];
      const body = rows.map((u) => [u.fs.source, ...(typed ? [u.fs.fstype] : []), size(u.sizeKb), size(u.usedKb), size(u.availKb), `${u.usePercent}%`, u.fs.mount]);
      const table = [head, ...body];
      const widths = head.map((_, i) => Math.max(...table.map((r) => r[i]!.length)));
      const firstNum = typed ? 2 : 1;
      const minWidth = (i: number) => (i === 0 ? 15 : i < firstNum ? 5 : human ? (i === head.length - 2 ? 4 : 5) : 0);
      run.out(table.map((r) => r.map((c, i) => (i === r.length - 1 ? c : i < firstNum ? c.padEnd(Math.max(widths[i]!, minWidth(i))) : c.padStart(Math.max(widths[i]!, minWidth(i))))).join(' ')).join('\n') + '\n');
      return;
    }
    const size = (kb: number) => (human ? bsdHuman(kb) : String(kb * 2));
    const head = ['Filesystem', human ? 'Size' : '512-blocks', 'Used', human ? 'Avail' : 'Available', 'Capacity', 'iused', 'ifree', '%iused', 'Mounted on'];
    const body = rows.map((u) => [macSource(u), size(u.sizeKb), size(u.usedKb), size(u.availKb), `${u.usePercent}%`, human ? '404k' : '404221', human ? '1.2G' : '1260000000', '0%', u.fs.mount]);
    const table = [head, ...body];
    const widths = head.map((_, i) => Math.max(...table.map((r) => r[i]!.length)));
    run.out(table.map((r) => r.map((c, i) => (i === r.length - 1 ? `  ${c}` : i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join(' ')).join('\n') + '\n');
  }, ['reserved blocks (Avail is Size minus Used here)', 'pseudo filesystems such as udev, devfs and snap loops', gnu(f) ? '--output, -i inode view' : '-i, -T type filters, other APFS volumes']);
}

// ───────────────────────────── du ─────────────────────────────

interface DuOpts {
  summarize: boolean;
  human: boolean;
  all: boolean;
  total: boolean;
  depth: number | undefined;
  kib: boolean;
}

function duCommand(f: Flavor): CommandDef {
  return def('du', 'external', (args, run) => {
    const o: DuOpts = { summarize: false, human: false, all: false, total: false, depth: undefined, kib: gnu(f) };
    const paths: string[] = [];
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!;
      const v = a.value;
      if (a.quoted || !v.startsWith('-') || v === '-') {
        paths.push(v);
        continue;
      }
      if (v === '--') {
        paths.push(...args.slice(i + 1).map((x) => x.value));
        break;
      }
      if (v.startsWith('--')) {
        if (!gnu(f)) {
          fail(run, 'invalid-option', `du: unrecognized option \`${v}'\nusage: du [-Aclnx] [-H | -L | -P] [-g | -h | -k | -m] [-a | -s | -d depth] [-B blocksize] [-I mask] [-t threshold] [file ...]`);
          return;
        }
        if (v === '--summarize') o.summarize = true;
        else if (v === '--human-readable') o.human = true;
        else if (v === '--all') o.all = true;
        else if (v === '--total') o.total = true;
        else if (v.startsWith('--max-depth')) {
          const val = v.includes('=') ? v.split('=')[1] : args[++i]?.value;
          if (!/^\d+$/.test(val ?? '')) return fail(run, 'usage', `du: invalid maximum depth '${val ?? ''}'`);
          o.depth = Number(val);
        } else return fail(run, 'invalid-option', `du: unrecognized option '${v}'\nTry 'du --help' for more information.`);
        continue;
      }
      for (let k = 1; k < v.length; k += 1) {
        const c = v[k]!;
        if (c === 's') o.summarize = true;
        else if (c === 'h') o.human = true;
        else if (c === 'a') o.all = true;
        else if (c === 'c') o.total = true;
        else if (c === 'k') o.kib = true;
        else if (c === 'd') {
          const rest = v.slice(k + 1);
          const val = rest !== '' ? rest : args[++i]?.value;
          if (!/^\d+$/.test(val ?? '')) return fail(run, 'usage', gnu(f) ? `du: invalid maximum depth '${val ?? ''}'` : `du: invalid argument '${val ?? ''}' for -d`);
          o.depth = Number(val);
          break;
        } else if (c === 'x' || c === 'L' || c === 'P' || c === 'H') continue;
        else {
          if (gnu(f)) fail(run, 'invalid-option', `du: invalid option -- '${c}'\nTry 'du --help' for more information.`);
          else fail(run, 'invalid-option', `du: illegal option -- ${c}\nusage: du [-Aclnx] [-H | -L | -P] [-g | -h | -k | -m] [-a | -s | -d depth] [-B blocksize] [-I mask] [-t threshold] [file ...]`);
          return;
        }
      }
    }
    if (o.summarize && o.depth !== undefined && o.depth > 0) {
      if (gnu(f)) return fail(run, 'usage', `du: cannot both summarize and show all entries\nTry 'du --help' for more information.`);
    }
    if (o.summarize && o.all && gnu(f)) return fail(run, 'usage', `du: cannot both summarize and show all entries\nTry 'du --help' for more information.`);
    if (paths.length === 0) paths.push('.');
    const sys = run.world.system;
    const show = (kb: number) => (o.human ? (gnu(f) ? humanSize(kb) : bsdHuman(kb).replace(/i$/, '').replace(/^0Ki?$/, '0B')) : String(o.kib ? kb : kb * 2));
    const lines: string[] = [];
    let grand = 0;
    const sep = '/';
    const walk = (vfs: Vfs, node: VfsNode, abs: string, shown: string, depth: number): number => {
      if (node.kind === 'file') {
        const kb = fileKb(sys, vfs, abs, node);
        if (o.all && !o.summarize && (o.depth === undefined || depth <= o.depth)) lines.push(`${show(kb)}\t${shown}`);
        return kb;
      }
      if (node.kind !== 'dir') return 0;
      let total = 4;
      for (const c of [...node.children].sort((a, b) => a.name.localeCompare(b.name))) {
        total += walk(vfs, c, `${abs === '/' ? '' : abs}${sep}${c.name}`, `${shown === '/' ? '' : shown}${sep}${c.name}`, depth + 1);
      }
      if (!o.summarize && (o.depth === undefined || depth <= o.depth)) lines.push(`${show(total)}\t${shown}`);
      return total;
    };
    for (const p of paths) {
      const abs = run.resolve(p);
      const found = abs === undefined ? undefined : lookup(run.vfs, abs);
      if (!found) {
        fail(run, 'no-such-path', gnu(f) ? `du: cannot access '${p}': No such file or directory` : `du: ${p}: No such file or directory`);
        continue;
      }
      const shown = p.length > 1 ? p.replace(/\/+$/, '') : p;
      let kb: number;
      if (found.node.kind === 'file') {
        kb = fileKb(sys, run.vfs, found.canonicalPath, found.node);
        lines.push(`${show(kb)}\t${shown}`);
      } else {
        kb = o.summarize ? usageKb(sys, run.vfs, found.canonicalPath) : walk(run.vfs, found.node, found.canonicalPath, shown, 0);
        if (o.summarize) lines.push(`${show(kb)}\t${shown}`);
      }
      grand += kb;
    }
    if (o.total) lines.push(`${show(grand)}\ttotal`);
    if (lines.length > 0) run.out(`${lines.join('\n')}\n`);
  }, ['hard links counted once, --apparent-size, --exclude, -x across filesystems', 'sizes are 4 KiB blocks per file; fixture big files count at their declared size', gnu(f) ? 'entries are listed in name order (a real du follows directory order)' : 'BSD du counts 512-byte blocks unless -k or -h']);
}

// ───────────────────────────── free / vm_stat ─────────────────────────────

function freeCommand(): CommandDef {
  return def('free', 'external', (args, run) => {
    let unit: 'k' | 'm' | 'g' | 'h' = 'k';
    let total = false;
    for (const a of args) {
      const v = a.value;
      if (v === '-h' || v === '--human') unit = 'h';
      else if (v === '-m' || v === '--mebi') unit = 'm';
      else if (v === '-g' || v === '--gibi') unit = 'g';
      else if (v === '-k' || v === '--kibi') unit = 'k';
      else if (v === '-t' || v === '--total') total = true;
      else if (v === '-w' || v === '--wide' || v === '-s' || v === '-c') {
        run.unsupported(`free ${v} is not simulated; -h, -m, -g, -k and -t are.`);
        return;
      } else {
        fail(run, 'invalid-option', `free: invalid option -- '${v.replace(/^-+/, '').slice(0, 1)}'\n\nUsage:\n free [options]`);
        return;
      }
    }
    const m = run.world.system.memory;
    const fmt = (kb: number) => (unit === 'h' ? (kb === 0 ? '0B' : humanSize(kb, 'free')) : unit === 'm' ? String(Math.floor(kb / 1024)) : unit === 'g' ? String(Math.floor(kb / 1048576)) : String(kb));
    const row = (label: string, cells: readonly number[]) => `${label.padEnd(8)}${cells.map((c) => fmt(c).padStart(12)).join('')}`;
    const lines = [
      `${''.padEnd(8)}${['total', 'used', 'free', 'shared', 'buff/cache', 'available'].map((h) => h.padStart(12)).join('')}`,
      row('Mem:', [m.totalKb, m.usedKb, m.freeKb, m.sharedKb, m.buffCacheKb, m.availableKb]),
      row('Swap:', [m.swapTotalKb, m.swapUsedKb, m.swapTotalKb - m.swapUsedKb]),
    ];
    if (total) lines.push(row('Total:', [m.totalKb + m.swapTotalKb, m.usedKb + m.swapUsedKb, m.freeKb + m.swapTotalKb - m.swapUsedKb]));
    run.out(`${lines.join('\n')}\n`);
  }, ['-s repeat, -w wide, -c count', 'figures are fictional but consistent with top']);
}

function vmStatCommand(): CommandDef {
  return def('vm_stat', 'external', (args, run) => {
    if (args.length > 0 && !/^\d+$/.test(args[0]!.value)) {
      fail(run, 'invalid-option', 'usage: vm_stat [[-c count] interval]');
      return;
    }
    if (args.length > 0) {
      run.unsupported('vm_stat with an interval repeats forever; run vm_stat alone for one snapshot.');
      return;
    }
    const m = run.world.system.memory;
    const page = 16;
    const pages = (kb: number) => Math.round(kb / page);
    const rows: [string, number][] = [
      ['Pages free', pages(m.freeKb)],
      ['Pages active', pages(m.usedKb * 0.55)],
      ['Pages inactive', pages(m.buffCacheKb * 0.6)],
      ['Pages speculative', pages(m.buffCacheKb * 0.05)],
      ['Pages throttled', 0],
      ['Pages wired down', pages(m.usedKb * 0.3)],
      ['Pages purgeable', pages(m.buffCacheKb * 0.02)],
      ['"Translation faults"', 51234567],
      ['Pages copy-on-write', 1234567],
      ['Pages zero filled', 23456789],
      ['Pages reactivated', 12345],
      ['Pages purged', 2345],
      ['File-backed pages', pages(m.buffCacheKb * 0.5)],
      ['Anonymous pages', pages(m.usedKb * 0.6)],
      ['Pages stored in compressor', pages(m.usedKb * 0.1)],
      ['Pages occupied by compressor', pages(m.usedKb * 0.04)],
      ['Decompressions', 345678],
      ['Compressions', 456789],
      ['Pageins', 1234567],
      ['Pageouts', 0],
      ['Swapins', 0],
      ['Swapouts', 0],
    ];
    run.out(`Mach Virtual Memory Statistics: (page size of 16384 bytes)\n${rows.map(([k, v]) => `${`${k}:`.padEnd(30)}${String(v).padStart(18)}.`).join('\n')}\n`);
  }, ['counters are fictional; pages free x 16 KiB matches the free memory of the lab machine']);
}

// ───────────────────────────── date (simulated clock) ─────────────────────────────

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** strftime over the simulated clock (UTC, C locale). */
export function strftime(now: { date: string; time: string }, fmt: string): string {
  const [y = 2025, mo = 1, d = 1] = now.date.split('-').map(Number);
  const [h = 0, mi = 0, se = 0] = now.time.split(':').map(Number);
  const t = Date.UTC(y, mo - 1, d, h, mi, se);
  const dow = new Date(t).getUTCDay();
  const two = (n: number) => String(n).padStart(2, '0');
  const yday = Math.round((Date.UTC(y, mo - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000) + 1;
  return fmt.replace(/%([a-zA-Z%])/g, (m, c: string) => {
    switch (c) {
      case '%': return '%';
      case 'Y': return String(y);
      case 'y': return two(y % 100);
      case 'm': return two(mo);
      case 'd': return two(d);
      case 'e': return String(d).padStart(2, ' ');
      case 'H': return two(h);
      case 'I': return two(h % 12 === 0 ? 12 : h % 12);
      case 'M': return two(mi);
      case 'S': return two(se);
      case 'p': return h < 12 ? 'AM' : 'PM';
      case 'F': return `${y}-${two(mo)}-${two(d)}`;
      case 'T': return `${two(h)}:${two(mi)}:${two(se)}`;
      case 'R': return `${two(h)}:${two(mi)}`;
      case 'D': return `${two(mo)}/${two(d)}/${two(y % 100)}`;
      case 'a': return (DAY_NAMES[dow] ?? '').slice(0, 3);
      case 'A': return DAY_NAMES[dow] ?? '';
      case 'b':
      case 'h': return (MONTH_NAMES[mo - 1] ?? '').slice(0, 3);
      case 'B': return MONTH_NAMES[mo - 1] ?? '';
      case 'j': return String(yday).padStart(3, '0');
      case 'u': return String(dow === 0 ? 7 : dow);
      case 'w': return String(dow);
      case 's': return String(Math.floor(t / 1000));
      case 'Z': return 'UTC';
      case 'z': return '+0000';
      case 'n': return '\n';
      case 't': return '\t';
      case 'c': return `${(DAY_NAMES[dow] ?? '').slice(0, 3)} ${(MONTH_NAMES[mo - 1] ?? '').slice(0, 3)} ${String(d).padStart(2, ' ')} ${two(h)}:${two(mi)}:${two(se)} ${y}`;
      default: return m;
    }
  });
}

function dateCommand(f: Flavor): CommandDef {
  return def('date', 'external', (args, run) => {
    const now = run.world.system.now;
    let format: string | null = null;
    for (const a of args) {
      const v = a.value;
      if (v.startsWith('+')) {
        format = v.slice(1);
        continue;
      }
      if (v === '-u' || v === '--utc' || v === '--universal') continue;
      if (gnu(f) && (v === '-I' || v === '--iso-8601' || v === '-Idate' || v === '--iso-8601=date')) {
        format = '%F';
        continue;
      }
      if (gnu(f) && (v === '-Iseconds' || v === '--iso-8601=seconds')) {
        format = '%FT%T+00:00';
        continue;
      }
      if (gnu(f) && (v === '-R' || v === '--rfc-email')) {
        format = '%a, %d %b %Y %T +0000';
        continue;
      }
      if (v === '-s' || v.startsWith('--set') || /^\d{8,12}$/.test(v)) {
        fail(run, 'permission-denied', gnu(f) ? 'date: cannot set date: Operation not permitted' : 'date: settimeofday (timeval): Operation not permitted', 1);
        run.note('Setting the clock needs sudo, and the simulated clock is not changed by the lab.');
        return;
      }
      run.unsupported(`date ${v} is not simulated; date, date -u, date +FORMAT${gnu(f) ? ', -I and -R' : ''} are.`, a);
      return;
    }
    run.out(`${format === null ? strftime(now, '%a %b %e %T UTC %Y') : strftime(now, format)}\n`);
  }, ['the simulated clock: it starts at the lab date and moves one second per command', '-d/-r (other dates and files)', 'time zones other than UTC']);
}

// ───────────────────────────── uptime / uname / hostnamectl / sw_vers ─────────────────────────────

function uptimeCommand(f: Flavor): CommandDef {
  return def('uptime', 'external', (args, run) => {
    const sys = run.world.system;
    const up = uptime(sys);
    const flag = args[0]?.value;
    if (flag !== undefined) {
      if (gnu(f) && (flag === '-p' || flag === '--pretty')) {
        const parts = [...(up.days > 0 ? [`${up.days} day${up.days === 1 ? '' : 's'}`] : []), ...(up.hours > 0 ? [`${up.hours} hour${up.hours === 1 ? '' : 's'}`] : []), ...(up.minutes > 0 ? [`${up.minutes} minute${up.minutes === 1 ? '' : 's'}`] : [])];
        run.out(`up ${parts.join(', ')}\n`);
        return;
      }
      if (gnu(f) && (flag === '-s' || flag === '--since')) {
        run.out(`${sys.bootTime.date} ${sys.bootTime.time}\n`);
        return;
      }
      if (gnu(f)) fail(run, 'invalid-option', `uptime: invalid option -- '${flag.replace(/^-+/, '').slice(0, 1)}'\n\nUsage:\n uptime [options]`);
      else fail(run, 'invalid-option', `uptime: illegal option -- ${flag.replace(/^-+/, '').slice(0, 1)}\nusage: uptime`);
      return;
    }
    const users = `${sys.users} user${sys.users === 1 ? '' : 's'}`;
    if (gnu(f)) {
      const time = up.hours > 0 ? `${String(up.hours).padStart(2)}:${String(up.minutes).padStart(2, '0')}` : `${up.minutes} min`;
      run.out(` ${sys.now.time} up ${up.days > 0 ? `${up.days} day${up.days === 1 ? '' : 's'}, ` : ''}${time},  ${users},  load average: ${sys.loadAverage.map((l) => l.toFixed(2)).join(', ')}\n`);
      return;
    }
    const [h = 0, mi = 0] = sys.now.time.split(':').map(Number);
    const time = up.hours > 0 ? `${up.hours}:${String(up.minutes).padStart(2, '0')}` : `${up.minutes} min${up.minutes === 1 ? '' : 's'}`;
    run.out(`${h}:${String(mi).padStart(2, '0')}  up ${up.days > 0 ? `${up.days} day${up.days === 1 ? '' : 's'}, ` : ''}${time}, ${users}, load averages: ${sys.loadAverage.map((l) => l.toFixed(2)).join(' ')}\n`);
  }, ['the clock is the fixed lab time']);
}

function unameCommand(f: Flavor): CommandDef {
  return def('uname', 'external', (args, run) => {
    const os = osFor(run.world.system, gnu(f) ? 'linux' : 'macos');
    const host = run.world.identity.host;
    const version = gnu(f) ? '#41-Ubuntu SMP PREEMPT_DYNAMIC Fri Aug  2 20:41:06 UTC 2024' : `Darwin Kernel Version ${os.kernelRelease}: Wed May  1 20:12:58 PDT 2024; root:xnu-10063.121.3~5/RELEASE_ARM64_T6000`;
    const want = new Set<string>();
    for (const a of args) {
      const v = a.value;
      const long: Record<string, string> = { '--all': 'a', '--kernel-name': 's', '--nodename': 'n', '--kernel-release': 'r', '--kernel-version': 'v', '--machine': 'm', '--processor': 'p', '--operating-system': 'o', '--hardware-platform': 'i' };
      if (gnu(f) && long[v]) {
        want.add(long[v]!);
        continue;
      }
      if (!/^-[asnrvmpoi]+$/.test(v) || (!gnu(f) && /[oi]/.test(v))) {
        if (gnu(f)) fail(run, 'invalid-option', v.startsWith('-') ? `uname: invalid option -- '${v.replace(/^-+/, '').replace(/[asnrvmpoi]/g, '').slice(0, 1) || v.slice(1, 2)}'\nTry 'uname --help' for more information.` : `uname: extra operand '${v}'\nTry 'uname --help' for more information.`);
        else fail(run, 'invalid-option', `uname: illegal option -- ${v.replace(/^-+/, '').replace(/[asnrvmp]/g, '').slice(0, 1) || v.slice(1, 2)}\nusage: uname [-amnoprsv]`);
        return;
      }
      for (const c of v.slice(1)) want.add(c);
    }
    if (want.size === 0) want.add('s');
    const processor = gnu(f) ? os.machine : 'arm';
    if (want.has('a')) {
      run.out(gnu(f) ? `${os.kernelName} ${host} ${os.kernelRelease} ${version} ${os.machine} ${os.machine} ${os.machine} GNU/Linux\n` : `${os.kernelName} ${host} ${os.kernelRelease} ${version} ${os.machine}\n`);
      return;
    }
    const parts: string[] = [];
    if (want.has('s')) parts.push(os.kernelName);
    if (want.has('n')) parts.push(host);
    if (want.has('r')) parts.push(os.kernelRelease);
    if (want.has('v')) parts.push(version);
    if (want.has('m')) parts.push(os.machine);
    if (want.has('p')) parts.push(processor);
    if (want.has('i')) parts.push(os.machine);
    if (want.has('o')) parts.push('GNU/Linux');
    run.out(`${parts.join(' ')}\n`);
  }, ['the kernel build string is fictional but shaped like the real one']);
}

function hostnamectlCommand(): CommandDef {
  return def('hostnamectl', 'external', (args, run) => {
    const verb = args[0]?.value;
    if (verb !== undefined && verb !== 'status') {
      if (verb === 'set-hostname' || verb === 'hostname') run.unsupported('Renaming the machine is not simulated: the lab host stays "lab".');
      else fail(run, 'usage', `Unknown command verb '${verb}'.`);
      return;
    }
    const os = osFor(run.world.system, 'linux');
    const rows: [string, string][] = [
      ['Static hostname', run.world.identity.host],
      ['Icon name', 'computer-vm'],
      ['Chassis', 'vm'],
      ['Virtualization', 'kvm'],
      ['Operating System', os.prettyName],
      ['Kernel', `${os.kernelName} ${os.kernelRelease}`],
      ['Architecture', os.machine === 'x86_64' ? 'x86-64' : os.machine],
      ['Hardware Vendor', 'Example'],
      ['Hardware Model', 'Example Lab VM'],
      ['Firmware Version', '1.0'],
    ];
    run.out(`${rows.map(([k, v]) => `${k.padStart(16)}: ${v}`).join('\n')}\n`);
  }, ['Machine ID, Boot ID and firmware date lines', 'set-hostname and the other verbs']);
}

function swVersCommand(): CommandDef {
  return def('sw_vers', 'external', (args, run) => {
    const os = osFor(run.world.system, 'macos');
    const flag = args[0]?.value;
    if (flag === undefined) {
      run.out(`ProductName:\t\tmacOS\nProductVersion:\t\t${os.version}\nBuildVersion:\t\t${os.build}\n`);
      return;
    }
    const map: Record<string, string> = { '-productName': 'macOS', '--productName': 'macOS', '-productVersion': os.version, '--productVersion': os.version, '-buildVersion': os.build, '--buildVersion': os.build };
    const value = map[flag];
    if (value === undefined) {
      fail(run, 'invalid-option', 'Usage: sw_vers [--productName|--productVersion|--productVersionExtra|--buildVersion]');
      return;
    }
    run.out(`${value}\n`);
  });
}

/** A command that does not exist on this system: the shell's own `command not found`. */
function notHere(f: Flavor, name: string, hint: string): CommandDef {
  return def(name, 'external', (_args, run) => {
    if (gnu(f)) fail(run, 'command-not-found', `${name}: command not found`, 127);
    else fail(run, 'command-not-found', `zsh: command not found: ${name}`, 127);
    run.note(hint);
  }, ['this command does not exist on this system']);
}

export function infoPosix(f: Flavor): Record<string, CommandDef> {
  const common = { df: dfCommand(f), du: duCommand(f), uptime: uptimeCommand(f), uname: unameCommand(f), date: dateCommand(f) };
  if (gnu(f)) {
    return {
      ...common,
      free: freeCommand(),
      hostnamectl: hostnamectlCommand(),
      vm_stat: notHere(f, 'vm_stat', 'vm_stat is a macOS command; on Linux, free -h shows memory.'),
      sw_vers: notHere(f, 'sw_vers', 'sw_vers is a macOS command; on Linux, read /etc/os-release.'),
      launchctl: notHere(f, 'launchctl', 'launchctl is macOS; Linux services are managed with systemctl.'),
      log: notHere(f, 'log', 'log show is the macOS unified log; on Linux, journalctl reads the logs.'),
    };
  }
  return {
    ...common,
    vm_stat: vmStatCommand(),
    sw_vers: swVersCommand(),
    free: notHere(f, 'free', 'free is a Linux command; on macOS, vm_stat shows memory pages.'),
    hostnamectl: notHere(f, 'hostnamectl', 'hostnamectl is part of systemd (Linux); on macOS, sw_vers shows the version.'),
    systemctl: notHere(f, 'systemctl', 'systemctl is Linux (systemd); macOS services are launchd jobs: launchctl.'),
    journalctl: notHere(f, 'journalctl', 'journalctl is Linux (systemd); macOS keeps its logs in the unified log: log show.'),
  };
}
