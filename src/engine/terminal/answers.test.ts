/**
 * Every terminal answer shown to the learner runs verbatim in the simulator.
 *
 * - No terminal answer is a `demonstration` (explained but not simulated) unless it is listed in
 *   DEMONSTRATION_EXEMPTIONS with the reason; the list is empty.
 * - Every answer listed in VERBATIM (537 of the 548 terminal answers) reaches the goal of its
 *   `tryScene` scenario on its profile: typed alone (answering y to any question), or as a step of
 *   the scenario's reference solution, which then reaches the goal.
 * - Every answer without an `unsupported` note must be in VERBATIM, except the keystroke answers of
 *   KEYSTROKE_ANSWERS (justified line by line): their tryScene's solution must use the keys they
 *   describe and reach the goal. The 7 answers left out carry an `unsupported` note: they show what
 *   to do where the shell itself has no equivalent (cmd.exe `|| exit /b 1`, `more file.csv`…).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { objectiveStatus, runSolution, startScenario } from './grade.ts';
import { getScenario } from './scenarios.ts';
import { submit } from './session.ts';
import type { ShellProfileId, TerminalEvent } from './types.ts';

interface Answer {
  readonly profile: string;
  readonly unsupported?: string;
  readonly answer: string;
  readonly verification: string;
  readonly status?: string;
  readonly tryScene?: { readonly scenarioId: string };
}

/**
 * `skill|profile` → why the answer is keys, not a line. The answer cannot be typed as a command; its
 * tryScene's reference solution must contain the recalled-history step it describes.
 */
const KEYSTROKE_ANSWERS: Readonly<Record<string, string>> = {
  'terminal.history.recall|linux-bash': '"↑ then edit, then Enter" describes keys: ↑ recalls the previous line into the prompt.',
  'terminal.history.recall|macos-zsh': '"↑ then edit, then Enter" describes keys: ↑ recalls the previous line into the prompt.',
  'terminal.history.recall|windows-pwsh': '"↑ then edit, then Enter" describes keys: PSReadLine recalls the previous line on ↑.',
  'terminal.history.recall|windows-cmd': '"↑ then edit, then Enter" describes keys: the cmd.exe console recalls the previous line on ↑.',
};

/** `skill|profile` → why the answer cannot run in the simulator. Keep empty: model the command instead. */
export const DEMONSTRATION_EXEMPTIONS: Readonly<Record<string, string>> = {};

const P: Readonly<Record<string, ShellProfileId>> = { L: 'linux-bash', M: 'macos-zsh', C: 'windows-cmd', P: 'windows-pwsh' };

/** Skill → profiles (L bash, M zsh, C cmd, P PowerShell) whose answer is checked end to end. */
const VERBATIM: Readonly<Record<string, string>> = {
  'terminal.files.make-dir': 'LMPC',
  'terminal.files.new-file': 'LMPC',
  'terminal.files.copy': 'LMPC',
  'terminal.files.copy-folder': 'LMPC',
  'terminal.files.move': 'LMPC',
  'terminal.files.rename': 'LMPC',
  'terminal.files.delete': 'LMPC',
  'terminal.files.delete-folder': 'LMPC',
  'terminal.files.remove-empty-dir': 'LMPC',
  'terminal.files.symlink': 'LMPC',
  'terminal.net.ip': 'LMPC',
  'terminal.net.ping': 'LMPC',
  'terminal.net.route': 'LMPC',
  'terminal.net.ports': 'LMPC',
  'terminal.net.port-test': 'LMPC',
  'terminal.net.dns': 'LMPC',
  'terminal.net.hosts': 'LMPC',
  'terminal.http.download': 'LMPC',
  'terminal.http.headers': 'LMPC',
  'terminal.http.cert': 'LMPC',
  'terminal.http.checksum': 'LMPC',
  'terminal.ssh.connect': 'LMPC',
  'terminal.ssh.keygen': 'LMPC',
  'terminal.ssh.copy': 'LMPC',
  'terminal.ssh.config': 'LMPC',
  'terminal.help.manual': 'LMPC',
  'terminal.help.which-command': 'LMPC',
  'terminal.session.exit': 'LMPC',
  'terminal.names.quoting': 'LMPC',
  'terminal.names.glob': 'LMPC',
  'terminal.names.home': 'LMPC',
  'terminal.names.absolute-path': 'LMPC',
  'terminal.names.hidden-files': 'LMPC',
  'terminal.find.by-name': 'LMPC',
  'terminal.find.large-files': 'LMPC',
  'terminal.find.old-files': 'LMPC',
  'terminal.find.links': 'LMPC',
  'terminal.env.show-var': 'LMPC',
  'terminal.env.set-var': 'LMPC',
  'terminal.env.list': 'LMPC',
  'terminal.env.path': 'LMPC',
  'terminal.env.persist': 'LMPC',
  'terminal.env.alias': 'LMPC',
  'terminal.history.list': 'LMPC',
  'terminal.history.sudo-again': 'LMPC',
  'terminal.script.run': 'LMPC',
  'terminal.script.args': 'LMPC',
  'terminal.script.if': 'LMPC',
  'terminal.script.loop': 'LMPC',
  'terminal.script.strict': 'LMP',
  'terminal.script.policy': 'LMPC',
  'terminal.perms.whoami': 'LMPC',
  'terminal.perms.sudo': 'LMPC',
  'terminal.perms.view': 'LMPC',
  'terminal.perms.chmod': 'LMPC',
  'terminal.perms.chown': 'LMPC',
  'terminal.perms.umask': 'LMPC',
  'terminal.proc.list': 'LMPC',
  'terminal.proc.top': 'LMPC',
  'terminal.proc.kill': 'LMPC',
  'terminal.proc.by-name': 'LMPC',
  'terminal.proc.jobs': 'LMPC',
  'terminal.proc.nohup': 'LMPC',
  'terminal.service.status': 'LMPC',
  'terminal.service.restart': 'LMPC',
  'terminal.service.enable': 'LMPC',
  'terminal.logs.journal': 'LMPC',
  'terminal.disk.free': 'LMPC',
  'terminal.disk.usage': 'LMPC',
  'terminal.sys.memory': 'LMPC',
  'terminal.sys.info': 'LMPC',
  'terminal.streams.pipe': 'LMPC',
  'terminal.streams.redirect': 'LMPC',
  'terminal.streams.append': 'LMPC',
  'terminal.streams.stderr': 'LMPC',
  'terminal.streams.stdin': 'LMPC',
  'terminal.streams.tee': 'LMPC',
  'terminal.streams.xargs': 'LMPC',
  'terminal.streams.exit-status': 'LMPC',
  'terminal.streams.chain': 'LMPC',
  'terminal.read.pager': 'LMPC',
  'terminal.read.head': 'LMPC',
  'terminal.read.tail': 'LMPC',
  'terminal.read.follow': 'LMPC',
  'terminal.text.count': 'LMPC',
  'terminal.search.recursive': 'LMPC',
  'terminal.search.invert': 'LMPC',
  'terminal.search.regex': 'LMPC',
  'terminal.text.replace': 'LMPC',
  'terminal.text.field': 'LMPC',
  'terminal.text.cut': 'LMPC',
  'terminal.text.translate': 'LMPC',
  'terminal.text.sort': 'LMPC',
  'terminal.text.count-unique': 'LMP',
  'terminal.text.diff': 'LMPC',
  'terminal.objects.members': 'P',
  'terminal.objects.filter': 'LMPC',
  'terminal.objects.select': 'LMP',
  'terminal.objects.format': 'LMP',
  'terminal.data.json': 'LMPC',
  'terminal.data.skip-header': 'LMPC',
  'terminal.data.sort-column': 'LMPC',
  'terminal.data.sum-column': 'LMPC',
  'terminal.archive.tar-create': 'LMPC',
  'terminal.archive.tar-extract': 'LMPC',
  'terminal.archive.zip': 'LMPC',
  'terminal.backup.sync': 'LMPC',
  'terminal.git.status': 'LMPC',
  'terminal.git.add': 'LMPC',
  'terminal.git.commit': 'LMPC',
  'terminal.git.log': 'LMPC',
  'terminal.git.diff': 'LMPC',
  'terminal.git.branch': 'LMPC',
  'terminal.git.pull': 'LMPC',
  'terminal.git.push': 'LMPC',
  'terminal.git.stash': 'LMPC',
  'terminal.git.clone': 'LMPC',
  'terminal.pkg.install': 'LMPC',
  'terminal.pkg.update': 'LMPC',
  'terminal.pkg.python-venv': 'LMPC',
  'terminal.pkg.npm': 'LMPC',
  'terminal.docker.ps': 'LMPC',
  'terminal.docker.logs': 'LMPC',
  'terminal.docker.exec': 'LMPC',
  'terminal.docker.compose': 'LMPC',
  'terminal.nav.where-am-i': 'LMPC',
  'terminal.nav.list': 'LMPC',
  'terminal.nav.parent': 'LMPC',
  'terminal.nav.enter': 'LMPC',
  'terminal.nav.relative-path': 'LMPC',
  'terminal.nav.space-in-name': 'LMPC',
  'terminal.nav.bare-cd': 'LMPC',
  'terminal.read.file': 'LMPC',
  'terminal.search.literal': 'LMPC',
  'terminal.search.count': 'LMPC',
  'terminal.search.ignore-case': 'LMPC',
};

const dir = 'src/content/skills';
const skills = readdirSync(dir)
  .filter((n) => n.startsWith('terminal') && n.endsWith('.json'))
  .flatMap((f) => (JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as { skills: { id: string; answers?: Answer[] }[] }).skills);

function reaches(skill: string, a: Answer): string {
  const profile = a.profile as ShellProfileId;
  if (!a.tryScene) return 'no tryScene';
  const sc = getScenario(a.tryScene.scenarioId);
  if (!sc) return `unknown scenario ${a.tryScene.scenarioId}`;
  if (!sc.profiles.includes(profile)) return `${sc.id} does not run on ${profile}`;
  if (sc.skillId !== skill) return `${sc.id} belongs to ${sc.skillId}`;
  if ((sc.solution[profile] ?? []).includes(a.answer)) {
    const done = runSolution(sc, profile);
    return objectiveStatus(sc, done.state, done.trace) === 'reached' ? 'ok' : `${sc.id}: its solution does not reach the goal`;
  }
  let st = startScenario(sc, profile);
  const trace: TerminalEvent[] = [];
  let r = submit(st, a.answer);
  st = r.state;
  trace.push(...r.events);
  for (let i = 0; i < 8 && st.pending; i += 1) {
    r = submit(st, 'y');
    st = r.state;
    trace.push(...r.events);
  }
  if (trace.some((e) => e.type === 'unsupported')) return `${sc.id}: unsupported notice`;
  return objectiveStatus(sc, st, trace) === 'reached' ? 'ok' : `${sc.id}: goal not reached`;
}

describe('terminal answers run verbatim', () => {
  it('every answer without an unsupported note is checked verbatim (or is a justified keystroke answer)', () => {
    const letter: Readonly<Record<string, string>> = { 'linux-bash': 'L', 'macos-zsh': 'M', 'windows-cmd': 'C', 'windows-pwsh': 'P' };
    const missing = skills.flatMap((s) =>
      (s.answers ?? [])
        .filter((a) => a.unsupported === undefined && KEYSTROKE_ANSWERS[`${s.id}|${a.profile}`] === undefined && !(VERBATIM[s.id] ?? '').includes(letter[a.profile] ?? '?'))
        .map((a) => `${s.id}|${a.profile}`),
    );
    expect(missing).toEqual([]);
  });

  for (const key of Object.keys(KEYSTROKE_ANSWERS)) {
    it(`${key}: the keys it describes are a step of its tryScene's solution, which reaches the goal`, () => {
      const [skill = '', profile = ''] = key.split('|');
      const a = skills.find((x) => x.id === skill)?.answers?.find((x) => x.profile === profile);
      const sc = a?.tryScene ? getScenario(a.tryScene.scenarioId) : undefined;
      expect(sc, key).toBeDefined();
      if (!sc) return;
      const steps = sc.solution[profile as ShellProfileId] ?? [];
      expect(steps.some((st) => typeof st === 'object' && st.recall === 'up')).toBe(true);
      const done = runSolution(sc, profile as ShellProfileId);
      expect(objectiveStatus(sc, done.state, done.trace)).toBe('reached');
    });
  }

  it('no terminal answer is a demonstration without a documented exemption', () => {
    const left = skills.flatMap((s) => (s.answers ?? []).filter((a) => a.verification === 'demonstration').map((a) => `${s.id}|${a.profile}`));
    expect(left.filter((k) => DEMONSTRATION_EXEMPTIONS[k] === undefined)).toEqual([]);
  });

  for (const [skill, letters] of Object.entries(VERBATIM)) {
    for (const letter of letters) {
      const profile = P[letter]!;
      it(`${skill} on ${profile}: the answer reaches the goal of its tryScene`, () => {
        const s = skills.find((x) => x.id === skill);
        const a = s?.answers?.find((x) => x.profile === profile && x.verification !== 'demonstration');
        expect(a, `${skill} ${profile}`).toBeDefined();
        if (a) expect(reaches(skill, a), a.answer).toBe('ok');
      });
    }
  }
});
