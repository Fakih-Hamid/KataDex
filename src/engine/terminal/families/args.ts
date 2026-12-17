/**
 * Argument parsing helpers shared by the families.
 *
 * - POSIX: `parsePosix` handles clustered short options (`-rf`), options with a value (`-m 755`, `-m755`),
 *   long options (`--recursive`, `--target-directory=DIR`) and `--`. Unknown options are reported with the
 *   flavour's wording through `reportPosixBadOption` (GNU: `invalid option -- 'x'` + `Try '…--help'`;
 *   BSD: `invalid option -- x` + usage line).
 * - cmd.exe: `parseCmdSwitches` splits `/S /Q /Y` (case-insensitive, also glued `/s/q`) from operands.
 * - PowerShell: use `bindParams` from `profiles/pwsh-common.ts` (prefix matching like the real binder).
 */
import type { Run } from '../exec.ts';
import { invalidOption, type PosixFlavor } from '../profiles/posix.ts';
import type { WordToken } from '../types.ts';

export { bindParams, notFound, unknownDrive, driveOf, itemTable, itemRow, type ParamSpec } from '../profiles/pwsh-common.ts';

export interface PosixSpec {
  /** Letters accepted without a value, e.g. `rRfiIv`. */
  readonly flags: string;
  /** Letters that take a value, e.g. `m` for `mkdir -m 755`. */
  readonly withValue?: string;
  /** Long option → short letter it stands for, or a name of its own (`--parents` → `p`). */
  readonly long?: Readonly<Record<string, string>>;
}

export interface PosixArgs {
  readonly flags: ReadonlySet<string>;
  /** Order in which flags were given (later wins for -i/-f pairs). */
  readonly order: readonly string[];
  readonly values: Readonly<Record<string, string>>;
  readonly operands: readonly WordToken[];
}

export type PosixParse = { readonly ok: true; readonly args: PosixArgs } | { readonly ok: false; readonly bad: string; readonly long: boolean; readonly missingValue?: boolean };

export function parsePosix(args: readonly WordToken[], spec: PosixSpec): PosixParse {
  const flags = new Set<string>();
  const order: string[] = [];
  const values: Record<string, string> = {};
  const operands: WordToken[] = [];
  let end = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    const v = arg.value;
    if (end || arg.quoted || !v.startsWith('-') || v === '-') {
      operands.push(arg);
      continue;
    }
    if (v === '--') {
      end = true;
      continue;
    }
    if (v.startsWith('--')) {
      const [name = '', value] = v.slice(2).split('=', 2);
      const mapped = spec.long?.[name];
      if (mapped === undefined) return { ok: false, bad: v, long: true };
      flags.add(mapped);
      order.push(mapped);
      if (value !== undefined) values[mapped] = value;
      continue;
    }
    for (let j = 1; j < v.length; j += 1) {
      const letter = v[j] ?? '';
      if (spec.withValue?.includes(letter)) {
        const rest = v.slice(j + 1);
        const value = rest !== '' ? rest : args[i + 1]?.value;
        if (value === undefined) return { ok: false, bad: letter, long: false, missingValue: true };
        if (rest === '') i += 1;
        values[letter] = value;
        flags.add(letter);
        order.push(letter);
        break;
      }
      if (!spec.flags.includes(letter)) return { ok: false, bad: letter, long: false };
      flags.add(letter);
      order.push(letter);
    }
  }
  return { ok: true, args: { flags, order, values, operands } };
}

/** Report an unknown option in the flavour's wording. GNU coreutils exit 1 (ls/grep use 2: pass it). */
export function reportPosixBadOption(flavor: PosixFlavor, util: string, parse: Extract<PosixParse, { ok: false }>, usage: string, run: Run, status = 1): void {
  if (parse.long) {
    if (flavor.userland === 'gnu') run.err(`${util}: unrecognized option '${parse.bad}'\nTry '${util} --help' for more information.\n`);
    else run.err(`${util}: unrecognized option \`${parse.bad}'\n${usage}\n`);
    run.error('invalid-option', `${util}: unrecognized option ${parse.bad}`);
    run.status = status;
    return;
  }
  if (parse.missingValue) {
    if (flavor.userland === 'gnu') run.err(`${util}: option requires an argument -- '${parse.bad}'\nTry '${util} --help' for more information.\n`);
    else run.err(`${util}: option requires an argument -- ${parse.bad}\n${usage}\n`);
    run.error('invalid-option', `${util}: option -${parse.bad} requires an argument`);
    run.status = status;
    return;
  }
  invalidOption(flavor, util, parse.bad, usage, run);
  run.status = status;
}

/** GNU `missing operand` / BSD usage line. */
export function reportPosixMissingOperand(flavor: PosixFlavor, util: string, usage: string, run: Run, what = 'operand'): void {
  run.err(flavor.userland === 'gnu' ? `${util}: missing ${what}\nTry '${util} --help' for more information.\n` : `${usage}\n`);
  run.error('usage', `${util}: missing ${what}`);
  run.status = flavor.userland === 'gnu' ? 1 : 64;
}

export interface CmdArgs {
  /** Upper-case switch letters/words without the slash (`S`, `Q`, `Y`, `-Y`, `E`). */
  readonly switches: ReadonlySet<string>;
  readonly operands: readonly WordToken[];
}

/** cmd.exe switches: `/S`, `/q`, glued `/s/q`; quoted words are always operands. */
export function parseCmdSwitches(args: readonly WordToken[]): CmdArgs {
  const switches = new Set<string>();
  const operands: WordToken[] = [];
  for (const arg of args) {
    if (!arg.quoted && arg.raw.startsWith('/') && arg.value.length > 1) {
      for (const piece of arg.value.split('/').filter((p) => p !== '')) switches.add(piece.toUpperCase());
      continue;
    }
    operands.push(arg);
  }
  return { switches, operands };
}
