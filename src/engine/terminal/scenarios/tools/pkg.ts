/**
 * Package scenarios (module 24): install, update, python-venv, npm.
 * Confusions: apt without sudo, sudo brew, a vague winget query, search is not install, update is not
 * upgrade, upgrading everything when one package was asked, pip outside a venv (PEP 668 on Linux and
 * macOS, a global install on Windows), sudo pip, freezing the wrong environment, npm ci and the lock file,
 * dev dependencies.
 */
import type { MisconceptionWhen, Scenario } from '../types.ts';
import { ALL, LINUX, MACOS, POSIX, WINDOWS, confusion, confusionText, custom, exists, goal, ran, trap, when } from './common.ts';

const apt = (name: string) => ({ manager: 'apt', name });
const brew = (name: string) => ({ manager: 'brew', name });
const winget = (name: string) => ({ manager: 'winget', name });
const any = (...w: MisconceptionWhen[]): MisconceptionWhen => ({ any: w });

// ───────────────────────────── pkg.install ─────────────────────────────

const install: Scenario[] = [
  goal({
    id: 'term-24-pkg-install-a',
    skill: 'pkg.install',
    module: '24',
    fixture: 'tools-pkg',
    goal: 'Install jq with the system package manager.',
    checks: [
      { kind: 'packageInstalled', ...apt('jq'), label: 'jq installed (apt)', only: LINUX },
      { kind: 'packageInstalled', ...brew('jq'), label: 'jq installed (brew)', only: MACOS },
      { kind: 'packageInstalled', ...winget('jqlang.jq'), label: 'jq installed (winget)', only: WINDOWS },
    ],
    misconceptions: [
      confusion('apt-needs-root', 'apt installs for the whole system, so it needs sudo: sudo apt install jq.', when(ran({ program: 'apt', sub: 'install', status: 'nonzero' }, '')), { only: LINUX }),
      confusion('brew-no-sudo', 'Homebrew refuses to run as root; run brew install without sudo.', any({ commandRan: 'sudo' }, when(ran({ program: 'brew', status: 'nonzero' }, ''))), { only: MACOS }),
      confusion('winget-exact-id', '--id -e needs the exact package id; winget search jq shows it (jqlang.jq).', when(ran({ program: 'winget', sub: 'install', status: 'nonzero' }, '')), { only: WINDOWS }),
    ],
    traps: [trap(LINUX, ['apt install jq'], 'apt-needs-root'), trap(MACOS, ['sudo brew install jq'], 'brew-no-sudo'), trap(WINDOWS, ['winget install --id jq -e'], 'winget-exact-id')],
    concept: 'Each system has one package manager: apt on Ubuntu, Homebrew on macOS, winget on Windows.',
    partial: { bash: 'sudo apt install, with -y to skip the question.', zsh: 'brew install, no sudo.', cmd: 'winget install --id with the exact id and -e.', pwsh: 'winget install --id with the exact id and -e.' },
    worked: { bash: 'sudo apt install -y jq', zsh: 'brew install jq', cmd: 'winget install --id jqlang.jq -e', pwsh: 'winget install --id jqlang.jq -e' },
    solution: { bash: ['sudo apt install -y jq'], zsh: ['brew install jq'], cmd: ['winget install --id jqlang.jq -e'], pwsh: ['winget install --id jqlang.jq -e'] },
    view: 'tree',
    confusion: confusionText('apt-needs-root', 'Forgetting sudo with apt, or adding it to brew, which refuses root.'),
  }),
  goal({
    id: 'term-24-pkg-install-b',
    skill: 'pkg.install',
    module: '24',
    fixture: 'tools-pkg',
    profiles: POSIX,
    goal: 'Install htop.',
    checks: [{ kind: 'packageInstalled', ...apt('htop'), label: 'htop installed', only: LINUX }, { kind: 'packageInstalled', ...brew('htop'), label: 'htop installed', only: MACOS }],
    misconceptions: [confusion('search-is-not-install', 'search only lists matching packages; install is the step that adds one.', any(when(ran({ program: 'apt', sub: 'search' }, '')), when(ran({ program: 'brew', sub: 'search' }, ''))))],
    traps: [trap(LINUX, ['apt search htop'], 'search-is-not-install'), trap(MACOS, ['brew search htop'], 'search-is-not-install')],
    concept: 'Searching finds the package name; installing it is a separate command.',
    partial: { bash: 'sudo apt install -y htop', zsh: 'brew install htop', cmd: '', pwsh: '' },
    worked: { bash: 'sudo apt install -y htop', zsh: 'brew install htop', cmd: '', pwsh: '' },
    solution: { bash: ['sudo apt install -y htop'], zsh: ['brew install htop'], cmd: [], pwsh: [] },
    view: 'tree',
  }),
  goal({
    id: 'term-24-pkg-install-c',
    skill: 'pkg.install',
    module: '24',
    fixture: 'tools-pkg',
    profiles: WINDOWS,
    goal: 'Install PowerToys (id Microsoft.PowerToys).',
    checks: [{ kind: 'packageInstalled', ...winget('Microsoft.PowerToys'), label: 'PowerToys installed' }],
    misconceptions: [confusion('search-is-not-install', 'winget search only lists matching packages; winget install --id … -e installs one.', when(ran({ program: 'winget', sub: 'search' }, '')))],
    traps: [trap(WINDOWS, ['winget search powertoys'], 'search-is-not-install')],
    concept: 'winget install --id with -e picks exactly one package from the catalogue.',
    partial: 'winget install --id Microsoft.PowerToys -e',
    worked: 'winget install --id Microsoft.PowerToys -e',
    solution: ['winget install --id Microsoft.PowerToys -e'],
    view: 'tree',
  }),
  goal({
    id: 'term-24-pkg-install-d',
    skill: 'pkg.install',
    module: '24',
    fixture: 'tools-pkg',
    profiles: WINDOWS,
    goal: 'Install Python 3.12, and only that one.',
    checks: [{ kind: 'packageInstalled', ...winget('Python.Python.3.12'), label: 'Python 3.12 installed' }],
    misconceptions: [confusion('winget-vague-query', 'A plain name matched several packages; use the exact id: winget install --id Python.Python.3.12 -e.', when(ran({ program: 'winget', sub: 'install', notFlag: '--id' }, '')))],
    traps: [trap(WINDOWS, ['winget install python'], 'winget-vague-query')],
    concept: 'A query by name can match several packages; an exact id cannot.',
    partial: 'winget search python shows the ids; then install with --id and -e.',
    worked: 'winget install --id Python.Python.3.12 -e',
    solution: ['winget install --id Python.Python.3.12 -e'],
    view: 'tree',
  }),
  goal({
    id: 'term-24-pkg-install-e',
    skill: 'pkg.install',
    module: '24',
    fixture: 'tools-pkg',
    profiles: POSIX,
    goal: 'Install tree and htop with a single command.',
    checks: [
      { kind: 'packageInstalled', ...apt('tree'), label: 'tree installed', only: LINUX },
      { kind: 'packageInstalled', ...apt('htop'), label: 'htop installed', only: LINUX },
      { kind: 'packageInstalled', ...brew('tree'), label: 'tree installed', only: MACOS },
      { kind: 'packageInstalled', ...brew('htop'), label: 'htop installed', only: MACOS },
    ],
    misconceptions: [confusion('install-one-name', 'Only one package was named; install accepts several names in one command.', any(when({ kind: 'packageInstalled', ...apt('htop'), installed: false, label: '' }), when({ kind: 'packageInstalled', ...brew('htop'), installed: false, label: '' })))],
    traps: [trap(LINUX, ['sudo apt install -y tree'], 'install-one-name'), trap(MACOS, ['brew install tree'], 'install-one-name')],
    concept: 'Package managers take a list of names.',
    partial: { bash: 'Put both names after sudo apt install -y.', zsh: 'Put both names after brew install.', cmd: '', pwsh: '' },
    worked: { bash: 'sudo apt install -y tree htop', zsh: 'brew install tree htop', cmd: '', pwsh: '' },
    solution: { bash: ['sudo apt install -y tree htop'], zsh: ['brew install tree htop'], cmd: [], pwsh: [] },
    view: 'tree',
  }),
  goal({
    id: 'term-24-pkg-install-f',
    skill: 'pkg.install',
    module: '24',
    fixture: 'tools-pkg',
    profiles: WINDOWS,
    goal: 'Install jq and PowerToys, one exact id per command.',
    checks: [{ kind: 'packageInstalled', ...winget('jqlang.jq'), label: 'jq installed' }, { kind: 'packageInstalled', ...winget('Microsoft.PowerToys'), label: 'PowerToys installed' }],
    misconceptions: [confusion('winget-one-id', 'winget install --id takes one id per command; run it once for each package.', when({ kind: 'packageInstalled', ...winget('Microsoft.PowerToys'), installed: false, label: '' }))],
    traps: [trap(WINDOWS, ['winget install --id jqlang.jq -e'], 'winget-one-id')],
    concept: 'One winget install per exact id.',
    partial: 'Two winget install --id … -e commands.',
    worked: 'winget install --id jqlang.jq -e   then winget install --id Microsoft.PowerToys -e',
    solution: ['winget install --id jqlang.jq -e', 'winget install --id Microsoft.PowerToys -e'],
    view: 'tree',
  }),
];

// ───────────────────────────── pkg.update ─────────────────────────────

const update: Scenario[] = [
  goal({
    id: 'term-24-pkg-update-a',
    skill: 'pkg.update',
    module: '24',
    fixture: 'tools-pkg',
    goal: 'Bring every installed package up to date.',
    checks: [custom('allLatest', { manager: 'apt' }, 'all apt packages up to date', LINUX), custom('allLatest', { manager: 'brew' }, 'all formulae up to date', MACOS), custom('allLatest', { manager: 'winget' }, 'all apps up to date', WINDOWS)],
    misconceptions: [
      confusion('update-is-not-upgrade', 'update only refreshes the list of versions; upgrade installs them.', any(when(ran({ program: 'apt', sub: 'update' }, '')), when(ran({ program: 'brew', sub: 'update' }, ''))), { only: POSIX }),
      confusion('winget-upgrade-lists', 'winget upgrade alone only lists what is outdated; add --all to upgrade.', when(ran({ program: 'winget', sub: 'upgrade', notFlag: '--all' }, '')), { only: WINDOWS }),
    ],
    traps: [trap(LINUX, ['sudo apt update'], 'update-is-not-upgrade'), trap(MACOS, ['brew update'], 'update-is-not-upgrade'), trap(WINDOWS, ['winget upgrade'], 'winget-upgrade-lists')],
    concept: 'Refresh the list of available versions, then install the newer ones.',
    partial: { bash: 'sudo apt update, then sudo apt upgrade -y.', zsh: 'brew update, then brew upgrade.', cmd: 'winget upgrade --all', pwsh: 'winget upgrade --all' },
    worked: { bash: 'sudo apt update   then sudo apt upgrade -y', zsh: 'brew update   then brew upgrade', cmd: 'winget upgrade --all', pwsh: 'winget upgrade --all' },
    solution: { bash: ['sudo apt update', 'sudo apt upgrade -y'], zsh: ['brew update', 'brew upgrade'], cmd: ['winget upgrade --all'], pwsh: ['winget upgrade --all'] },
    view: 'tree',
    confusion: confusionText('update-is-not-upgrade', 'Running only the update step and believing the software is now newer.'),
  }),
  goal({
    id: 'term-24-pkg-update-b',
    skill: 'pkg.update',
    module: '24',
    fixture: 'tools-pkg',
    goal: 'Find which installed packages have updates; upgrade nothing.',
    checks: [
      ran({ program: 'apt|brew|winget', status: 'zero', notFlag: '--all' }, 'updates listed'),
      custom('indexFresh', { manager: 'apt' }, 'package index refreshed', LINUX),
      custom('pkgOld', apt('nginx'), 'nothing upgraded', LINUX),
      custom('pkgOld', brew('wget'), 'nothing upgraded', MACOS),
      custom('pkgOld', winget('Git'), 'nothing upgraded', WINDOWS),
    ],
    question: { text: 'How many installed packages can be upgraded?', answer: { type: 'number', truth: { kind: 'custom', truth: 'tools.upgradableCount' } } },
    misconceptions: [
      confusion('list-is-not-upgrade', 'That upgraded the packages; listing first lets you decide what to upgrade.', any(when(ran({ program: 'brew', sub: 'upgrade' }, '')), when(ran({ program: 'winget', sub: 'upgrade', flag: '--all' }, '')), when(ran({ program: 'apt', sub: 'upgrade' }, '')))),
      confusion('stale-index', 'Without sudo apt update the list of versions is stale, so apt sees no upgrades.', when(custom('indexFresh', { manager: 'apt', fresh: false }, '')), { only: LINUX }),
    ],
    traps: [trap(LINUX, ['apt list --upgradable'], 'stale-index'), trap(MACOS, ['brew upgrade'], 'list-is-not-upgrade'), trap(WINDOWS, ['winget upgrade --all'], 'list-is-not-upgrade')],
    concept: 'Every package manager can list what is outdated before changing anything.',
    partial: { bash: 'sudo apt update, then apt list --upgradable.', zsh: 'brew outdated', cmd: 'winget upgrade (without --all) only lists.', pwsh: 'winget upgrade (without --all) only lists.' },
    worked: { bash: 'sudo apt update   then apt list --upgradable', zsh: 'brew outdated', cmd: 'winget upgrade', pwsh: 'winget upgrade' },
    solution: { bash: ['sudo apt update', 'apt list --upgradable'], zsh: ['brew outdated'], cmd: ['winget upgrade'], pwsh: ['winget upgrade'] },
    view: 'tree',
  }),
  goal({
    id: 'term-24-pkg-update-c',
    skill: 'pkg.update',
    module: '24',
    fixture: 'tools-pkg',
    goal: 'Upgrade only Git (only nginx on Linux); leave the rest alone.',
    checks: [
      custom('pkgLatest', apt('nginx'), 'nginx upgraded', LINUX),
      custom('pkgOld', apt('curl'), 'curl left alone', LINUX),
      custom('pkgLatest', brew('git'), 'git upgraded', MACOS),
      custom('pkgOld', brew('wget'), 'wget left alone', MACOS),
      custom('pkgLatest', winget('Git'), 'Git upgraded', WINDOWS),
      custom('pkgOld', winget('7-Zip'), '7-Zip left alone', WINDOWS),
    ],
    misconceptions: [confusion('upgrade-everything', 'That upgraded every package; name the one you want.', any(when(custom('pkgLatest', apt('curl'), '')), when(custom('pkgLatest', brew('wget'), '')), when(custom('pkgLatest', winget('7-Zip'), ''))))],
    traps: [trap(LINUX, ['sudo apt update', 'sudo apt upgrade -y'], 'upgrade-everything'), trap(MACOS, ['brew upgrade'], 'upgrade-everything'), trap(WINDOWS, ['winget upgrade --all'], 'upgrade-everything')],
    concept: 'Upgrade commands accept package names to limit what changes.',
    partial: { bash: 'sudo apt update, then sudo apt install --only-upgrade -y nginx.', zsh: 'brew upgrade git', cmd: 'winget upgrade --id Git.Git -e', pwsh: 'winget upgrade --id Git.Git -e' },
    worked: { bash: 'sudo apt update   then sudo apt install --only-upgrade -y nginx', zsh: 'brew upgrade git', cmd: 'winget upgrade --id Git.Git -e', pwsh: 'winget upgrade --id Git.Git -e' },
    solution: { bash: ['sudo apt update', 'sudo apt install --only-upgrade -y nginx'], zsh: ['brew upgrade git'], cmd: ['winget upgrade --id Git.Git -e'], pwsh: ['winget upgrade --id Git.Git -e'] },
    view: 'tree',
  }),
];

// ───────────────────────────── pkg.python-venv ─────────────────────────────

const V = '~/proj/.venv';
const globalInstall = confusion('global-install', 'pip installed into the global Python, not the project venv; activate .venv first or call its own pip.', when(custom('globalPip', { name: 'requests' }, '')), { only: WINDOWS });
const pep668 = confusion('pip-outside-venv', 'The system Python refuses pip installs (externally managed); use the venv’s pip: .venv/bin/pip.', when(ran({ program: 'pip3|pip', status: 'nonzero' }, '')), { only: POSIX });

const venv: Scenario[] = [
  goal({
    id: 'term-24-pkg-python-venv-a',
    skill: 'pkg.python-venv',
    module: '24',
    fixture: 'tools-py',
    start: '~/proj',
    goal: 'Create a .venv here and install requirements.txt into it.',
    checks: [exists(V, '.venv created', 'dir'), custom('venvHas', { venv: V, name: 'requests' }, 'requests in .venv'), custom('venvHas', { venv: V, name: 'rich' }, 'rich in .venv'), custom('globalPip', { name: 'requests', installed: false }, 'global Python untouched')],
    misconceptions: [pep668, globalInstall],
    traps: [trap(POSIX, ['pip3 install -r requirements.txt'], 'pip-outside-venv'), trap(WINDOWS, ['py -m pip install -r requirements.txt'], 'global-install')],
    concept: 'A venv is a private Python for one project: its packages do not touch the system.',
    partial: { bash: 'python3 -m venv .venv, then .venv/bin/pip install -r requirements.txt.', zsh: 'python3 -m venv .venv, then .venv/bin/pip install -r requirements.txt.', cmd: 'py -m venv .venv, activate with .venv\\Scripts\\activate.bat, then py -m pip install -r requirements.txt.', pwsh: 'py -m venv .venv, activate with .\\.venv\\Scripts\\Activate.ps1, then py -m pip install -r requirements.txt.' },
    worked: { bash: 'python3 -m venv .venv   then .venv/bin/pip install -r requirements.txt', cmd: 'py -m venv .venv   then .venv\\Scripts\\activate.bat   then py -m pip install -r requirements.txt', pwsh: 'py -m venv .venv   then .\\.venv\\Scripts\\Activate.ps1   then py -m pip install -r requirements.txt' },
    solution: {
      bash: ['python3 -m venv .venv', '.venv/bin/pip install -r requirements.txt'],
      cmd: ['py -m venv .venv', '.venv\\Scripts\\activate.bat', 'py -m pip install -r requirements.txt'],
      pwsh: ['py -m venv .venv', '.\\.venv\\Scripts\\Activate.ps1', 'py -m pip install -r requirements.txt'],
    },
    view: 'tree',
    confusion: confusionText('global-install', 'Installing project packages into the global Python instead of the venv.'),
  }),
  goal({
    id: 'term-24-pkg-python-venv-b',
    skill: 'pkg.python-venv',
    module: '24',
    fixture: 'tools-py-venv',
    start: '~/proj',
    goal: 'Add rich to the existing .venv.',
    checks: [custom('venvHas', { venv: V, name: 'rich' }, 'rich in .venv'), custom('globalPip', { name: 'rich', installed: false }, 'global Python untouched')],
    misconceptions: [
      confusion('sudo-pip', 'sudo does not make pip use the venv, and the system Python refuses it anyway; use .venv/bin/pip.', { commandRan: 'sudo' }, { only: POSIX }),
      pep668,
      confusion('global-install', 'pip installed rich into the global Python; activate .venv first or call .venv\\Scripts\\pip.', when(custom('globalPip', { name: 'rich' }, '')), { only: WINDOWS }),
    ],
    traps: [trap(POSIX, ['sudo pip install rich'], 'sudo-pip'), trap(WINDOWS, ['pip install rich'], 'global-install')],
    concept: 'The venv has its own pip; running it (or activating the venv) installs into the project.',
    partial: { bash: '.venv/bin/pip install rich', zsh: '.venv/bin/pip install rich', cmd: '.venv\\Scripts\\pip install rich', pwsh: '.venv\\Scripts\\pip install rich' },
    worked: { bash: '.venv/bin/pip install rich', cmd: '.venv\\Scripts\\pip install rich', pwsh: '.venv\\Scripts\\pip install rich' },
    solution: { bash: ['.venv/bin/pip install rich'], cmd: ['.venv\\Scripts\\pip install rich'], pwsh: ['.venv\\Scripts\\pip install rich'] },
    confusion: confusionText('sudo-pip', 'sudo pip install: root does not fix a missing venv, it only breaks the system Python.'),
  }),
  goal({
    id: 'term-24-pkg-python-venv-c',
    skill: 'pkg.python-venv',
    module: '24',
    fixture: 'tools-py-venv',
    start: '~/proj',
    goal: "Write the .venv's exact package versions into requirements.txt.",
    checks: [{ kind: 'fileContains', path: '~/proj/requirements.txt', text: 'requests==2.32.3', label: 'requirements.txt pins requests' }],
    misconceptions: [confusion('freeze-wrong-env', 'That froze the global Python, not the venv; run the venv’s pip freeze.', when(ran({ program: 'pip3|pip|py|python|python3', status: 'zero' }, '')))],
    traps: [trap(POSIX, ['pip3 freeze > requirements.txt'], 'freeze-wrong-env'), trap(WINDOWS, ['pip freeze > requirements.txt'], 'freeze-wrong-env')],
    concept: 'pip freeze prints name==version for every package of the Python that runs it.',
    partial: { bash: '.venv/bin/pip freeze, redirected with >.', zsh: '.venv/bin/pip freeze, redirected with >.', cmd: '.venv\\Scripts\\pip freeze, redirected with >.', pwsh: '.venv\\Scripts\\pip freeze, redirected with >.' },
    worked: { bash: '.venv/bin/pip freeze > requirements.txt', cmd: '.venv\\Scripts\\pip freeze > requirements.txt', pwsh: '.venv\\Scripts\\pip freeze > requirements.txt' },
    solution: { bash: ['.venv/bin/pip freeze > requirements.txt'], cmd: ['.venv\\Scripts\\pip freeze > requirements.txt'], pwsh: ['.venv\\Scripts\\pip freeze > requirements.txt'] },
  }),
];

// ───────────────────────────── pkg.npm ─────────────────────────────

const W = '~/web';

const npm: Scenario[] = [
  goal({
    id: 'term-24-pkg-npm-a',
    skill: 'pkg.npm',
    module: '24',
    fixture: 'tools-node',
    start: W,
    goal: 'Install the dependencies exactly as package-lock.json records them.',
    checks: [ran({ program: 'npm', sub: 'ci', status: 'zero' }, 'npm ci succeeded'), exists(`${W}/node_modules/express`, 'express installed', 'dir')],
    misconceptions: [confusion('install-is-not-ci', 'npm install may update versions and the lock file; npm ci installs exactly what the lock records.', when(ran({ program: 'npm', sub: 'install' }, '')))],
    traps: [trap(ALL, ['npm install'], 'install-is-not-ci')],
    concept: 'package-lock.json pins every version; npm ci reproduces it from scratch.',
    partial: 'npm ci, in the folder with package.json.',
    worked: 'npm ci',
    solution: ['npm ci'],
    confusion: confusionText('install-is-not-ci', 'Using npm install in CI, which can drift from the lock file.'),
  }),
  goal({
    id: 'term-24-pkg-npm-b',
    skill: 'pkg.npm',
    module: '24',
    fixture: 'tools-node-drift',
    start: W,
    goal: 'package.json gained dayjs: install it and update the lock file.',
    checks: [exists(`${W}/node_modules/dayjs`, 'dayjs installed', 'dir'), { kind: 'fileContains', path: `${W}/package-lock.json`, text: 'node_modules/dayjs', label: 'lock file lists dayjs' }],
    misconceptions: [confusion('ci-needs-sync-lock', 'npm ci stops when package.json and the lock disagree; npm install updates the lock.', when(ran({ program: 'npm', sub: 'ci', status: 'nonzero' }, '')))],
    traps: [trap(ALL, ['npm ci'], 'ci-needs-sync-lock')],
    concept: 'npm install reconciles package.json with the lock file; npm ci only reads the lock.',
    partial: 'npm install with no package name.',
    worked: 'npm install',
    solution: ['npm install'],
  }),
  goal({
    id: 'term-24-pkg-npm-c',
    skill: 'pkg.npm',
    module: '24',
    fixture: 'tools-node',
    start: W,
    goal: 'Add typescript as a development-only dependency.',
    checks: [custom('npmDep', { dir: W, name: 'typescript', field: 'devDependencies' }, 'typescript in devDependencies'), custom('npmDep', { dir: W, name: 'typescript', field: 'dependencies', present: false }, 'not in dependencies')],
    misconceptions: [confusion('dev-dep-in-deps', 'Without -D the package lands in dependencies and ships to production; use npm install -D typescript.', when(custom('npmDep', { dir: W, name: 'typescript', field: 'dependencies' }, '')))],
    traps: [trap(ALL, ['npm install typescript'], 'dev-dep-in-deps')],
    concept: 'Build tools go in devDependencies, which production installs can skip.',
    partial: 'npm install with -D (or --save-dev).',
    worked: 'npm install -D typescript',
    solution: ['npm install -D typescript'],
  }),
];

export const PKG_SCENARIOS: readonly Scenario[] = [...install, ...update, ...venv, ...npm];
