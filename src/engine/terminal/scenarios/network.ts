/**
 * Scenarios of the network family — owner: network-family engineer.
 * Skills: net.ip, net.ping, net.route, net.ports, net.port-test, net.dns, net.hosts (module 19),
 * http.download, http.headers, http.cert, http.checksum (module 20), ssh.connect, ssh.keygen, ssh.copy,
 * ssh.config (module 19). Three or more `goal` scenarios per skill; each one names a classic confusion
 * (ping is not a port test, DNS tools skip the hosts file, curl without -L on a 301, -k hiding a bad
 * certificate, SHA-1 instead of SHA-256, never copying the private key, a changed host key…) and
 * replays it as a trap. Fixtures: network-lab, network-hosts, network-hosts-admin, network-ssh-new,
 * network-ssh, network-keys, network-hostkey, network-sshconfig, network-sshconfig-order.
 */
import type { ShellProfileId } from '../../shared/types.ts';
import { ALL_PROFILES, dialects, type Dialects, type GoalCheck, type GoalQuestion, type GoalTrap, type HintTriple, type Hints, type MisconceptionRule, type Scenario, type Solution } from './types.ts';

const BASH: readonly ShellProfileId[] = ['linux-bash'];
const ZSH: readonly ShellProfileId[] = ['macos-zsh'];
const POSIX: readonly ShellProfileId[] = ['linux-bash', 'macos-zsh'];
const CMD: readonly ShellProfileId[] = ['windows-cmd'];
const PWSH: readonly ShellProfileId[] = ['windows-pwsh'];
const WIN: readonly ShellProfileId[] = ['windows-cmd', 'windows-pwsh'];

type Fixture =
  | 'network-lab'
  | 'network-hosts'
  | 'network-hosts-admin'
  | 'network-ssh-new'
  | 'network-ssh'
  | 'network-keys'
  | 'network-hostkey'
  | 'network-sshconfig'
  | 'network-sshconfig-order';

interface NetGoal {
  readonly id: string;
  readonly skill: string;
  readonly fixture: Fixture;
  readonly start?: string;
  readonly goal: string;
  readonly checks: readonly GoalCheck[];
  readonly question?: GoalQuestion;
  readonly misconceptions?: readonly MisconceptionRule[];
  readonly traps?: readonly GoalTrap[];
  readonly concept: string;
  readonly partial: string | Dialects<string>;
  readonly worked: Dialects<string>;
  readonly solution: Dialects<readonly string[]>;
  readonly profiles?: readonly ShellProfileId[];
  readonly confusion?: { readonly code: string; readonly text: string };
  readonly chain?: 'auto' | 'reset';
}

function goal(g: NetGoal): Scenario {
  const profiles = g.profiles ?? ALL_PROFILES;
  const partial = typeof g.partial === 'string' ? dialects({ bash: g.partial, cmd: g.partial, pwsh: g.partial }) : dialects(g.partial);
  const worked = dialects(g.worked);
  const hints = {} as Record<ShellProfileId, HintTriple>;
  for (const p of ALL_PROFILES) hints[p] = [g.concept, partial[p], worked[p]];
  const all = dialects(g.solution);
  const solution: Solution = Object.fromEntries(profiles.map((p) => [p, all[p]]));
  const module = g.skill.startsWith('http.') ? '20' : '19';
  return {
    id: g.id,
    kind: 'goal',
    skillId: `terminal.${g.skill}`,
    moduleId: module,
    profiles,
    fixtureId: g.fixture,
    startCwd: g.start ?? '~',
    goal: g.goal,
    hints: hints as Hints,
    solution,
    checks: g.checks,
    view: 'network',
    chain: g.chain ?? 'auto',
    ...(g.question ? { question: g.question } : {}),
    ...(g.misconceptions ? { misconceptions: g.misconceptions } : {}),
    ...(g.traps ? { traps: g.traps } : {}),
    ...(g.confusion ? { commonConfusion: g.confusion } : {}),
  };
}

/** Printed output (both streams) matches a regex. */
const seen = (pattern: string, label: string, only?: readonly ShellProfileId[], i = false): GoalCheck => ({
  kind: 'custom',
  check: 'network.seen',
  params: { pattern, ...(i ? { i: true } : {}) },
  label,
  ...(only ? { only } : {}),
});
const custom = (check: string, label: string, params: Record<string, unknown> = {}, only?: readonly ShellProfileId[]): GoalCheck => ({ kind: 'custom', check: `network.${check}`, params, label, ...(only ? { only } : {}) });
const backHome = custom('local', 'you are back on your own machine');
const choice = (text: string, truth: string, decoys: readonly string[]): GoalQuestion => ({ text, answer: { type: 'choice', truth: { kind: 'literal', value: truth }, decoys } });
const ask = (text: string, truth: string, params: Record<string, unknown>, decoys: readonly string[]): GoalQuestion => ({ text, answer: { type: 'choice', truth: { kind: 'custom', truth: `network.${truth}`, params }, decoys } });
const PW = 'practice';

// ───────────────────────────── net.ip ─────────────────────────────

const ip: Scenario[] = [
  goal({
    id: 'term-19-ip-a',
    skill: 'net.ip',
    fixture: 'network-lab',
    goal: 'Find the IPv4 address this machine uses on its network.',
    checks: [seen(String.raw`192\.0\.2\.10\b`, 'the network address is on screen')],
    question: ask('Which IPv4 address does this machine use on the network?', 'primaryIpv4', {}, ['127.0.0.1', '192.0.2.1']),
    misconceptions: [
      { code: 'loopback-is-not-the-address', text: '127.0.0.1 is loopback: every machine has it, and only the machine itself can reach it.', when: { answer: '127.0.0.1' } },
      { code: 'net-tools-missing', text: 'Ubuntu no longer installs ifconfig; ip a (iproute2) is the tool, and macOS uses ifconfig instead of ip.', when: { errorCode: 'command-not-found' }, only: POSIX },
    ],
    traps: [
      { profiles: BASH, steps: ['ifconfig'], misconception: 'net-tools-missing' },
      { profiles: ZSH, steps: ['ip a'], misconception: 'net-tools-missing' },
    ],
    concept: 'An interface can carry several addresses; the one other machines reach is not the loopback 127.0.0.1.',
    partial: { bash: 'iproute2 lists addresses per interface: ip a.', zsh: 'On macOS, ifconfig shows the inet line of en0.', cmd: 'ipconfig lists the IPv4 address of each adapter.', pwsh: 'Get-NetIPAddress can filter on -AddressFamily IPv4.' },
    worked: { bash: 'ip a', zsh: 'ifconfig en0', cmd: 'ipconfig', pwsh: 'Get-NetIPAddress -AddressFamily IPv4' },
    solution: { bash: ['ip a'], zsh: ['ifconfig en0'], cmd: ['ipconfig'], pwsh: ['Get-NetIPAddress -AddressFamily IPv4'] },
    confusion: { code: 'loopback-is-not-the-address', text: '127.0.0.1 appears first in the list, but it is the loopback address, not the one the network sees.' },
  }),
  goal({
    id: 'term-19-ip-b',
    skill: 'net.ip',
    fixture: 'network-lab',
    goal: 'Find which DNS server this machine asks for names.',
    checks: [seen(String.raw`192\.0\.2\.53\b`, 'the DNS server address is on screen')],
    question: ask('Which DNS server does this machine use?', 'dnsServer', {}, ['127.0.0.53', '192.0.2.1']),
    misconceptions: [
      { code: 'stub-resolver', text: 'On Ubuntu, 127.0.0.53 is the local systemd-resolved stub; resolvectl status shows the real server behind it.', when: { any: [{ answer: '127.0.0.53' }, { commandRan: 'dig' }] }, only: BASH },
      { code: 'ipconfig-without-all', text: 'Plain ipconfig hides the DNS servers; ipconfig /all shows them.', when: { commandRan: 'ipconfig', withoutFlag: '/all' }, only: CMD },
      { code: 'addresses-not-dns', text: 'Get-NetIPAddress shows addresses only; the DNS servers come from Get-DnsClientServerAddress.', when: { commandRan: 'Get-NetIPAddress' }, only: PWSH },
    ],
    traps: [
      { profiles: BASH, steps: ['dig lab.example'], misconception: 'stub-resolver' },
      { profiles: CMD, steps: ['ipconfig'], misconception: 'ipconfig-without-all' },
      { profiles: PWSH, steps: ['Get-NetIPAddress'], misconception: 'addresses-not-dns' },
    ],
    concept: 'Every name lookup goes to a configured DNS server; it is part of the network settings, next to the address and the gateway.',
    partial: { bash: 'systemd-resolved knows the real server: resolvectl status.', zsh: 'scutil --dns prints the resolver configuration.', cmd: 'ipconfig needs /all to show DNS servers.', pwsh: 'Get-DnsClientServerAddress lists the servers per adapter.' },
    worked: { bash: 'resolvectl status', zsh: 'scutil --dns', cmd: 'ipconfig /all', pwsh: 'Get-DnsClientServerAddress' },
    solution: { bash: ['resolvectl status'], zsh: ['scutil --dns'], cmd: ['ipconfig /all'], pwsh: ['Get-DnsClientServerAddress'] },
    confusion: { code: 'stub-resolver', text: 'Ubuntu points programs at a local stub (127.0.0.53); the real DNS server sits behind it.' },
  }),
  goal({
    id: 'term-19-ip-c',
    skill: 'net.ip',
    fixture: 'network-lab',
    goal: 'Find the name of the interface that carries the address 192.0.2.10.',
    checks: [seen(String.raw`192\.0\.2\.10\b`, 'the interface with 192.0.2.10 is on screen')],
    question: ask('Which interface carries 192.0.2.10?', 'primaryInterfaceName', {}, ['lo', 'Loopback Pseudo-Interface 1']),
    misconceptions: [
      { code: 'looked-at-loopback', text: 'You looked at the loopback interface; the network address lives on the Ethernet or Wi-Fi interface.', when: { check: seen(String.raw`127\.0\.0\.1`, 'loopback shown') } },
    ],
    traps: [
      { profiles: BASH, steps: ['ip a show lo'], misconception: 'looked-at-loopback' },
      { profiles: ZSH, steps: ['ifconfig lo0'], misconception: 'looked-at-loopback' },
      { profiles: PWSH, steps: ["Get-NetIPAddress -InterfaceAlias 'Loopback Pseudo-Interface 1'"], misconception: 'looked-at-loopback' },
    ],
    concept: 'Addresses belong to interfaces: loopback for the machine itself, Ethernet or Wi-Fi for the network.',
    partial: { bash: 'ip -br a prints one line per interface.', zsh: 'ifconfig lists every interface with its inet lines.', cmd: 'ipconfig groups addresses under each adapter name.', pwsh: 'Get-NetIPAddress shows InterfaceAlias next to each address.' },
    worked: { bash: 'ip -br a', zsh: 'ifconfig', cmd: 'ipconfig', pwsh: 'Get-NetIPAddress -AddressFamily IPv4' },
    solution: { bash: ['ip -br a'], zsh: ['ifconfig'], cmd: ['ipconfig'], pwsh: ['Get-NetIPAddress -AddressFamily IPv4'] },
  }),
];

// ───────────────────────────── net.ping ─────────────────────────────

const pingDone = [
  seen(String.raw`^4 packets transmitted`, '4 pings sent and summarised', POSIX),
  seen(String.raw`Sent = 4, Received`, '4 pings sent and summarised', CMD),
  seen(String.raw`^\s+4 \S+\s+203\.0\.113\.10`, '4 pings sent', PWSH),
  custom('notRunning', 'ping finished by itself'),
];

const ping: Scenario[] = [
  goal({
    id: 'term-19-ping-a',
    skill: 'net.ping',
    fixture: 'network-lab',
    goal: 'Send exactly 4 pings to lab.example and get the summary.',
    checks: pingDone,
    misconceptions: [
      { code: 'ping-runs-forever', text: 'On Linux and macOS, ping keeps going until Ctrl+C; -c 4 stops after four.', when: { commandRan: 'ping', withoutFlag: '-c' }, only: POSIX },
      { code: 'ping-t-forever', text: 'ping -t pings until you stop it; Windows sends 4 by default, or -n sets the count.', when: { commandRan: 'ping', withFlag: '/t' }, only: CMD },
      { code: 'repeat-forever', text: '-Repeat pings until Ctrl+C; -Count 4 stops after four.', when: { commandRan: 'Test-Connection', withFlag: '-Repeat' }, only: PWSH },
    ],
    traps: [
      { profiles: POSIX, steps: ['ping lab.example'], misconception: 'ping-runs-forever' },
      { profiles: CMD, steps: ['ping /t lab.example'], misconception: 'ping-t-forever' },
      { profiles: PWSH, steps: ['Test-Connection lab.example -Repeat'], misconception: 'repeat-forever' },
    ],
    concept: 'ping sends echo requests and prints a loss and round-trip summary when it stops.',
    partial: { bash: 'Give ping a count with -c.', cmd: 'Windows ping sends 4 by default (-n changes it).', pwsh: 'Test-Connection takes -Count.' },
    worked: { bash: 'ping -c 4 lab.example', cmd: 'ping -n 4 lab.example', pwsh: 'Test-Connection lab.example -Count 4' },
    solution: { bash: ['ping -c 4 lab.example'], cmd: ['ping -n 4 lab.example'], pwsh: ['Test-Connection lab.example -Count 4'] },
    confusion: { code: 'ping-runs-forever', text: 'Linux and macOS ping never stop on their own; Windows stops after 4.' },
  }),
  goal({
    id: 'term-19-ping-b',
    skill: 'net.ping',
    fixture: 'network-lab',
    goal: 'Send 2 pings to offline.lab.example and see whether it answers.',
    checks: [seen(String.raw`2 packets transmitted, 0 (packets )?received|Lost = 2 \(100% loss\)|TimedOut`, 'the 2 pings got no reply'), custom('notRunning', 'ping finished by itself')],
    question: choice('Does offline.lab.example answer ping?', 'No, every ping was lost', ['Yes, all pings came back', 'Half of them came back']),
    misconceptions: [
      { code: 'ping-c-on-windows', text: 'On Windows, ping -c is not the count (it picks a routing compartment); the count switch is -n.', when: { commandRan: 'ping', withFlag: '-c' }, only: WIN },
      { code: 'ping-runs-forever', text: 'On Linux and macOS, ping keeps going until Ctrl+C; -c 2 stops after two.', when: { commandRan: 'ping', withoutFlag: '-c' }, only: POSIX },
    ],
    traps: [
      { profiles: WIN, steps: ['ping -c 2 offline.lab.example'], misconception: 'ping-c-on-windows' },
      { profiles: POSIX, steps: ['ping offline.lab.example'], misconception: 'ping-runs-forever' },
    ],
    concept: 'No reply means the host is down, unreachable, or silently dropping ping: ping alone cannot tell which.',
    partial: { bash: 'ping -c 2 then read the packet loss line.', cmd: 'ping -n 2 then read Lost =.', pwsh: 'Test-Connection -Count 2 shows TimedOut lines.' },
    worked: { bash: 'ping -c 2 offline.lab.example', cmd: 'ping -n 2 offline.lab.example', pwsh: 'Test-Connection offline.lab.example -Count 2' },
    solution: { bash: ['ping -c 2 offline.lab.example'], cmd: ['ping -n 2 offline.lab.example'], pwsh: ['Test-Connection offline.lab.example -Count 2'] },
    confusion: { code: 'ping-c-on-windows', text: 'The count switch differs: -c on Linux and macOS, -n on Windows.' },
  }),
  goal({
    id: 'term-19-ping-c',
    skill: 'net.ping',
    fixture: 'network-lab',
    goal: 'Ping 203.0.113.50 (newsrv) twice to show the server is up.',
    checks: [seen(String.raw`bytes from 203\.0\.113\.50|Reply from 203\.0\.113\.50|203\.0\.113\.50\s+\d+\s+32 Success`, 'the server replied'), custom('notRunning', 'ping finished by itself')],
    misconceptions: [
      { code: 'name-not-in-dns', text: 'The name cannot be resolved yet, so ping never sends anything: use the address until DNS knows the name.', when: { check: seen(String.raw`Name or service not known|cannot resolve|could not find host|No such host`, 'resolution failed', undefined, true) } },
    ],
    traps: [
      { profiles: POSIX, steps: ['ping -c 2 newsrv.lab.example'], misconception: 'name-not-in-dns' },
      { profiles: CMD, steps: ['ping -n 2 newsrv.lab.example'], misconception: 'name-not-in-dns' },
      { profiles: PWSH, steps: ['Test-Connection newsrv.lab.example -Count 2'], misconception: 'name-not-in-dns' },
    ],
    concept: 'A failed name lookup is not a dead server: pinging the address tests the network without DNS.',
    partial: { bash: 'ping accepts an address as well as a name.', cmd: 'ping accepts an address as well as a name.', pwsh: 'Test-Connection accepts an address as well as a name.' },
    worked: { bash: 'ping -c 2 203.0.113.50', cmd: 'ping -n 2 203.0.113.50', pwsh: 'Test-Connection 203.0.113.50 -Count 2' },
    solution: { bash: ['ping -c 2 203.0.113.50'], cmd: ['ping -n 2 203.0.113.50'], pwsh: ['Test-Connection 203.0.113.50 -Count 2'] },
  }),
  goal({
    id: 'term-19-ping-d',
    skill: 'net.ping',
    fixture: 'network-lab',
    goal: 'Send exactly 4 pings to the file server at 192.0.2.10.',
    checks: [
      seen(String.raw`^4 packets transmitted, 4 (?:packets )?received`, '4 pings answered', POSIX),
      seen(String.raw`Sent = 4, Received = 4`, '4 pings answered', CMD),
      seen(String.raw`^\s+4 \S+\s+192\.0\.2\.10\s+\d+\s+\d+ Success`, '4 pings answered', PWSH),
    ],
    misconceptions: [
      { code: 'ping-runs-forever', text: 'On Linux and macOS, ping keeps going until Ctrl+C; -c 4 stops after four.', when: { commandRan: 'ping', withoutFlag: '-c' }, only: POSIX },
      { code: 'repeat-forever', text: '-Repeat pings until Ctrl+C; -Count 4 stops after four.', when: { commandRan: 'Test-Connection', withFlag: '-Repeat' }, only: PWSH },
    ],
    traps: [
      { profiles: POSIX, steps: ['ping 192.0.2.10'], misconception: 'ping-runs-forever' },
      { profiles: PWSH, steps: ['Test-Connection 192.0.2.10 -Repeat'], misconception: 'repeat-forever' },
    ],
    concept: 'ping works with an IP address as well as a name: no DNS lookup is needed.',
    partial: { bash: 'Give ping a count with -c and the address.', cmd: 'Windows ping sends 4 by default (-n sets the count).', pwsh: 'Test-Connection takes the address and -Count.' },
    worked: { bash: 'ping -c 4 192.0.2.10', cmd: 'ping -n 4 192.0.2.10', pwsh: 'Test-Connection 192.0.2.10 -Count 4' },
    solution: { bash: ['ping -c 4 192.0.2.10'], cmd: ['ping -n 4 192.0.2.10'], pwsh: ['Test-Connection 192.0.2.10 -Count 4'] },
  }),
];

// ───────────────────────────── net.route ─────────────────────────────

const pingInstead: MisconceptionRule = { code: 'ping-shows-no-path', text: 'ping only says whether the end answers; traceroute (tracert on Windows) shows each router on the way.', when: { any: [{ commandRan: 'ping' }, { commandRan: 'Test-Connection' }] } };

const route: Scenario[] = [
  goal({
    id: 'term-19-route-a',
    skill: 'net.route',
    fixture: 'network-lab',
    goal: 'Trace the route to offline.lab.example: where does it stop?',
    checks: [seen(String.raw`^\s*\d+\s+.*198\.51\.100\.1(?!\d)`, 'the route is on screen')],
    question: ask('What is the last router that replies on the way to offline.lab.example?', 'lastHop', { name: 'offline.lab.example' }, ['192.0.2.1', '198.51.100.99']),
    misconceptions: [pingInstead],
    traps: [
      { profiles: POSIX, steps: ['ping -c 2 offline.lab.example'], misconception: 'ping-shows-no-path' },
      { profiles: CMD, steps: ['ping offline.lab.example'], misconception: 'ping-shows-no-path' },
      { profiles: PWSH, steps: ['Test-Connection offline.lab.example -Count 2'], misconception: 'ping-shows-no-path' },
    ],
    concept: 'Each line of a trace is one router; where the answers stop is where to look for the problem.',
    partial: { bash: 'traceroute -n skips the name lookups.', cmd: 'tracert /d skips the name lookups.', pwsh: 'tracert works in PowerShell too: tracert -d.' },
    worked: { bash: 'traceroute -n offline.lab.example', cmd: 'tracert /d offline.lab.example', pwsh: 'tracert -d offline.lab.example' },
    solution: { bash: ['traceroute -n offline.lab.example'], cmd: ['tracert /d offline.lab.example'], pwsh: ['tracert -d offline.lab.example'] },
    confusion: { code: 'ping-shows-no-path', text: 'ping tells you that something is wrong; a trace tells you where.' },
  }),
  goal({
    id: 'term-19-route-b',
    skill: 'net.route',
    fixture: 'network-lab',
    goal: 'Trace the route to far.lab.example: did it reach the server?',
    checks: [seen(String.raw`^\s*\d+\s+(?:far\.lab\.example \()?203\.0\.113\.70\)?\s+[\d.]+ ms|ms\s+(?:far\.lab\.example \[)?203\.0\.113\.70\]?$`, 'the trace reached far.lab.example')],
    question: choice('Did the trace reach far.lab.example?', 'Yes: a silent router in the middle is not a failure', ['No: the * * * line means the path is broken']),
    misconceptions: [
      { code: 'stars-mean-broken', text: 'A router that does not answer probes can still forward traffic: only stars to the very end mean the path stops.', when: { answer: 'No: the * * * line means the path is broken' } },
      pingInstead,
    ],
    traps: [
      { profiles: POSIX, steps: ['ping -c 2 far.lab.example'], misconception: 'ping-shows-no-path' },
      { profiles: CMD, steps: ['ping far.lab.example'], misconception: 'ping-shows-no-path' },
      { profiles: PWSH, steps: ['Test-Connection far.lab.example -Count 2'], misconception: 'ping-shows-no-path' },
    ],
    concept: 'Some routers never reply to trace probes but still pass traffic along.',
    partial: { bash: 'Run traceroute -n and look at the last line.', cmd: 'Run tracert /d and look at the last hop.', pwsh: 'Run tracert -d and look at the last hop.' },
    worked: { bash: 'traceroute -n far.lab.example', cmd: 'tracert /d far.lab.example', pwsh: 'tracert -d far.lab.example' },
    solution: { bash: ['traceroute -n far.lab.example'], cmd: ['tracert /d far.lab.example'], pwsh: ['tracert -d far.lab.example'] },
    confusion: { code: 'stars-mean-broken', text: '* * * in the middle of a trace is common and harmless when later hops answer.' },
  }),
  goal({
    id: 'term-19-route-c',
    skill: 'net.route',
    fixture: 'network-lab',
    goal: 'Find the default gateway of this machine.',
    checks: [seen(String.raw`192\.0\.2\.1(?![\d/])`, 'the gateway is on screen')],
    question: ask('Which address is the default gateway?', 'gateway', {}, ['192.0.2.10', '192.0.2.53']),
    misconceptions: [
      { code: 'net-tools-missing', text: 'Ubuntu no longer installs route and netstat (net-tools): ip route shows the table; macOS has route but not ip.', when: { errorCode: 'command-not-found' }, only: POSIX },
      { code: 'gateway-is-own-address', text: '192.0.2.10 is this machine; the gateway is the router it sends outside traffic to.', when: { answer: '192.0.2.10' } },
    ],
    traps: [
      { profiles: BASH, steps: ['route -n'], misconception: 'net-tools-missing' },
      { profiles: ZSH, steps: ['ip route'], misconception: 'net-tools-missing' },
    ],
    concept: 'Packets for other networks go to the default route; its next hop is the gateway.',
    partial: { bash: 'ip route: the default via line.', zsh: 'route -n get default prints the gateway.', cmd: 'ipconfig shows Default Gateway.', pwsh: 'Get-NetRoute for 0.0.0.0/0 shows NextHop.' },
    worked: { bash: 'ip route', zsh: 'route -n get default', cmd: 'ipconfig', pwsh: 'Get-NetRoute -DestinationPrefix 0.0.0.0/0' },
    solution: { bash: ['ip route'], zsh: ['route -n get default'], cmd: ['ipconfig'], pwsh: ['Get-NetRoute -DestinationPrefix 0.0.0.0/0'] },
  }),
  goal({
    id: 'term-19-route-d',
    skill: 'net.route',
    fixture: 'network-lab',
    goal: 'Trace the route to 192.0.2.10 without name lookups.',
    checks: [seen(String.raw`^\s*1\s+(?:[<\d.]+ ms\s+){0,3}.*192\.0\.2\.10\b`, 'the trace is on screen')],
    question: choice('How many hops does it take to reach 192.0.2.10?', '1: it is on the local network', ['3: two routers sit in between', 'None: it does not answer']),
    misconceptions: [pingInstead],
    traps: [{ profiles: POSIX, steps: ['ping -c 2 192.0.2.10'], misconception: 'ping-shows-no-path' }],
    concept: 'A trace lists each router on the way; a single line means the target is on your own network.',
    partial: { bash: 'traceroute -n skips the name lookups.', cmd: 'tracert /d skips the name lookups.', pwsh: 'tracert works in PowerShell too: tracert -d.' },
    worked: { bash: 'traceroute -n 192.0.2.10', cmd: 'tracert /d 192.0.2.10', pwsh: 'tracert -d 192.0.2.10' },
    solution: { bash: ['traceroute -n 192.0.2.10'], cmd: ['tracert /d 192.0.2.10'], pwsh: ['tracert -d 192.0.2.10'] },
  }),
];

// ───────────────────────────── net.ports ─────────────────────────────

const ports: Scenario[] = [
  goal({
    id: 'term-19-ports-a',
    skill: 'net.ports',
    fixture: 'network-lab',
    goal: 'List the listening ports as numbers; find the local-only one.',
    checks: [seen(String.raw`127\.0\.0\.1(?:[:.]|\s+)5432`, 'the loopback-only port is on screen')],
    question: choice('Which port listens on 127.0.0.1 only?', '5432', ['22', '443']),
    misconceptions: [
      { code: 'all-interfaces', text: '0.0.0.0 (or *) means every interface; 127.0.0.1 means only programs on this machine can connect.', when: { any: [{ answer: '22' }, { answer: '443' }] } },
      { code: 'names-instead-of-numbers', text: 'Without -n, ss turns ports and addresses into names (https, localhost); -n keeps the numbers.', when: { commandRan: 'ss', withoutFlag: '-n' }, only: BASH },
      { code: 'lsof-needs-sudo', text: 'Without sudo, lsof lists only your own programs: system services stay hidden.', when: { commandRan: 'lsof' }, only: ZSH },
      { code: 'netstat-without-a', text: 'Plain netstat shows open connections only; -a adds the listening ports.', when: { commandRan: 'netstat', withoutFlag: '-a' }, only: CMD },
    ],
    traps: [
      { profiles: BASH, steps: ['ss -tl'], misconception: 'names-instead-of-numbers' },
      { profiles: ZSH, steps: ['lsof -iTCP -sTCP:LISTEN'], misconception: 'lsof-needs-sudo' },
      { profiles: CMD, steps: ['netstat -n'], misconception: 'netstat-without-a' },
    ],
    concept: 'A listening socket has an address: all interfaces (0.0.0.0) or loopback only (127.0.0.1).',
    partial: { bash: 'ss -t (TCP) -l (listening) -n (numbers).', zsh: 'netstat -an -p tcp lists listening TCP sockets with numbers.', cmd: 'netstat -ano lists every socket with numbers and PIDs.', pwsh: 'Get-NetTCPConnection -State Listen.' },
    worked: { bash: 'ss -tln', zsh: 'netstat -an -p tcp', cmd: 'netstat -ano', pwsh: 'Get-NetTCPConnection -State Listen' },
    solution: { bash: ['ss -tln'], zsh: ['netstat -an -p tcp'], cmd: ['netstat -ano'], pwsh: ['Get-NetTCPConnection -State Listen'] },
    confusion: { code: 'all-interfaces', text: '0.0.0.0 is not an address to connect to: in a listening socket it means every interface.' },
  }),
  goal({
    id: 'term-19-ports-b',
    skill: 'net.ports',
    fixture: 'network-lab',
    goal: 'A dev server listens on port 3000. Find its process ID (PID).',
    checks: [seen(String.raw`\b3100\b`, 'the PID is on screen')],
    question: ask('Which PID listens on port 3000?', 'socketPid', { port: 3000 }, ['3000', '612']),
    misconceptions: [
      { code: 'ss-without-p', text: 'ss shows the owning program only with -p.', when: { commandRan: 'ss', withoutFlag: '-p' }, only: BASH },
      { code: 'netstat-without-pids', text: 'macOS netstat never shows PIDs; lsof -i :3000 does.', when: { commandRan: 'netstat' }, only: ZSH },
      { code: 'netstat-without-o', text: 'netstat adds the PID column only with -o.', when: { commandRan: 'netstat', withoutFlag: '-o' }, only: CMD },
      { code: 'port-is-not-pid', text: '3000 is the port number; the PID identifies the process that owns it.', when: { answer: '3000' } },
    ],
    traps: [
      { profiles: BASH, steps: ['ss -tln'], misconception: 'ss-without-p' },
      { profiles: ZSH, steps: ['netstat -an -p tcp'], misconception: 'netstat-without-pids' },
      { profiles: CMD, steps: ['netstat -an'], misconception: 'netstat-without-o' },
    ],
    concept: 'A port belongs to one process; its PID is what you stop or inspect.',
    partial: { bash: 'ss -p adds users:(("name",pid=…)).', zsh: 'lsof -nP -iTCP:3000 -sTCP:LISTEN prints PID next to the command.', cmd: 'netstat -ano: the last column is the PID.', pwsh: 'Get-NetTCPConnection -LocalPort 3000: OwningProcess.' },
    worked: { bash: 'ss -tlnp', zsh: 'lsof -nP -iTCP:3000 -sTCP:LISTEN', cmd: 'netstat -ano', pwsh: 'Get-NetTCPConnection -LocalPort 3000' },
    solution: { bash: ['ss -tlnp'], zsh: ['lsof -nP -iTCP:3000 -sTCP:LISTEN'], cmd: ['netstat -ano'], pwsh: ['Get-NetTCPConnection -LocalPort 3000'] },
  }),
  goal({
    id: 'term-19-ports-c',
    skill: 'net.ports',
    fixture: 'network-lab',
    goal: 'Check which address the web server on port 443 listens on.',
    checks: [seen(String.raw`(0\.0\.0\.0[:.]|\*\.|0\.0\.0\.0\s+)443\b`, 'the port 443 socket is on screen')],
    question: choice('Who can reach the web server on port 443?', 'Every interface (0.0.0.0): other machines too', ['Only this machine (127.0.0.1)']),
    misconceptions: [
      { code: 'names-instead-of-numbers', text: 'Without -n, ss shows https instead of 443 and hides the numbers you are looking for.', when: { commandRan: 'ss', withoutFlag: '-n' }, only: BASH },
      { code: 'lsof-needs-sudo', text: 'Without sudo, lsof lists only your own programs: system services stay hidden.', when: { commandRan: 'lsof' }, only: ZSH },
      { code: 'all-interfaces', text: '0.0.0.0 in a listening socket means every interface, so other machines can connect.', when: { answer: 'Only this machine (127.0.0.1)' } },
    ],
    traps: [
      { profiles: BASH, steps: ['ss -tl'], misconception: 'names-instead-of-numbers' },
      { profiles: ZSH, steps: ['lsof -iTCP -sTCP:LISTEN'], misconception: 'lsof-needs-sudo' },
    ],
    concept: 'The local address of a listening socket decides who can connect.',
    partial: { bash: 'ss -tln, then find :443.', zsh: 'netstat -an -p tcp, then find .443.', cmd: 'netstat -ano, then find :443.', pwsh: 'Get-NetTCPConnection -State Listen, then LocalPort 443.' },
    worked: { bash: 'ss -tln', zsh: 'netstat -an -p tcp', cmd: 'netstat -ano', pwsh: 'Get-NetTCPConnection -State Listen' },
    solution: { bash: ['ss -tln'], zsh: ['netstat -an -p tcp'], cmd: ['netstat -ano'], pwsh: ['Get-NetTCPConnection -State Listen'] },
  }),
];

// ───────────────────────────── net.port-test ─────────────────────────────

const pingIsNotPort: MisconceptionRule = { code: 'ping-is-not-port', text: 'ping tests ICMP only: a firewall can drop it while the service port works, and the reverse.', when: { any: [{ commandRan: 'ping' }, { commandRan: 'Test-Connection' }] } };
const pingTraps = (host: string): GoalTrap[] => [
  { profiles: POSIX, steps: [`ping -c 2 ${host}`], misconception: 'ping-is-not-port' },
  { profiles: CMD, steps: [`ping ${host}`], misconception: 'ping-is-not-port' },
  { profiles: PWSH, steps: [`Test-Connection ${host} -Count 2`], misconception: 'ping-is-not-port' },
];

const portTest: Scenario[] = [
  goal({
    id: 'term-19-port-test-a',
    skill: 'net.port-test',
    fixture: 'network-lab',
    goal: 'Check whether web2.lab.example accepts connections on port 443.',
    checks: [seen(String.raw`succeeded!|TcpTestSucceeded\s*:\s*True`, 'the TCP test succeeded'), custom('notRunning', 'nothing is left connected')],
    misconceptions: [pingIsNotPort],
    traps: pingTraps('web2.lab.example'),
    concept: 'A port test opens a TCP connection to one port: it answers whether that service is reachable.',
    partial: { bash: 'nc -z only checks the port; -v prints the result.', cmd: 'Test-NetConnection runs through powershell -Command.', pwsh: 'Test-NetConnection takes -Port.' },
    worked: { bash: 'nc -zv web2.lab.example 443', cmd: 'powershell -NoProfile -Command "Test-NetConnection web2.lab.example -Port 443"', pwsh: 'Test-NetConnection web2.lab.example -Port 443' },
    solution: { bash: ['nc -zv web2.lab.example 443'], cmd: ['powershell -NoProfile -Command "Test-NetConnection web2.lab.example -Port 443"'], pwsh: ['Test-NetConnection web2.lab.example -Port 443'] },
    confusion: { code: 'ping-is-not-port', text: 'A host that ignores ping can still serve HTTPS; test the port itself.' },
  }),
  goal({
    id: 'term-19-port-test-b',
    skill: 'net.port-test',
    fixture: 'network-lab',
    goal: 'db.lab.example answers ping. Is its PostgreSQL port 5432 open?',
    checks: [seen(String.raw`refused|TcpTestSucceeded\s*:\s*False`, 'the port test ran')],
    question: choice('Is port 5432 open on db.lab.example?', 'No, the connection is refused', ['Yes, the host answers ping']),
    misconceptions: [pingIsNotPort, { code: 'ping-is-not-port', text: 'Answering ping says nothing about port 5432: the database port itself refuses connections.', when: { answer: 'Yes, the host answers ping' } }],
    traps: pingTraps('db.lab.example'),
    concept: 'A host can be up while one of its services is closed.',
    partial: { bash: 'nc -zv HOST PORT tests one port.', cmd: 'powershell -NoProfile -Command "Test-NetConnection HOST -Port N".', pwsh: 'Test-NetConnection HOST -Port N.' },
    worked: { bash: 'nc -zv db.lab.example 5432', cmd: 'powershell -NoProfile -Command "Test-NetConnection db.lab.example -Port 5432"', pwsh: 'Test-NetConnection db.lab.example -Port 5432' },
    solution: { bash: ['nc -zv db.lab.example 5432'], cmd: ['powershell -NoProfile -Command "Test-NetConnection db.lab.example -Port 5432"'], pwsh: ['Test-NetConnection db.lab.example -Port 5432'] },
  }),
  goal({
    id: 'term-19-port-test-c',
    skill: 'net.port-test',
    fixture: 'network-lab',
    goal: 'Test port 22 on lab.example without leaving a connection open.',
    checks: [seen(String.raw`succeeded!|TcpTestSucceeded\s*:\s*True`, 'the TCP test succeeded'), custom('notRunning', 'nothing is left connected')],
    misconceptions: [
      { code: 'nc-without-z', text: 'Without -z, nc stays connected and waits for you to type; -z only checks the port.', when: { commandRan: 'nc', withoutFlag: '-z' }, only: POSIX },
      { code: 'curl-telnet-waits', text: 'curl telnet:// stays connected until Ctrl+C; Test-NetConnection only checks the port.', when: { any: [{ commandRan: 'curl' }, { commandRan: 'curl.exe' }] }, only: WIN },
    ],
    traps: [
      { profiles: POSIX, steps: ['nc -v lab.example 22'], misconception: 'nc-without-z' },
      { profiles: CMD, steps: ['curl telnet://lab.example:22'], misconception: 'curl-telnet-waits' },
    ],
    concept: 'A port check connects and closes at once; a client that stays connected holds the terminal.',
    partial: { bash: 'nc needs -z to test and leave.', cmd: 'Test-NetConnection through powershell -Command closes by itself.', pwsh: 'Test-NetConnection closes by itself.' },
    worked: { bash: 'nc -zv lab.example 22', cmd: 'powershell -NoProfile -Command "Test-NetConnection lab.example -Port 22"', pwsh: 'Test-NetConnection lab.example -Port 22' },
    solution: { bash: ['nc -zv lab.example 22'], cmd: ['powershell -NoProfile -Command "Test-NetConnection lab.example -Port 22"'], pwsh: ['Test-NetConnection lab.example -Port 22'] },
  }),
];

// ───────────────────────────── net.dns ─────────────────────────────

const dns: Scenario[] = [
  goal({
    id: 'term-19-dns-a',
    skill: 'net.dns',
    fixture: 'network-lab',
    goal: 'Find the IPv6 address of lab.example.',
    checks: [seen(String.raw`2001:db8::10\b`, 'the IPv6 address is on screen')],
    question: ask('What is the IPv6 address of lab.example?', 'dnsValue', { name: 'lab.example', type: 'AAAA' }, ['203.0.113.10', '2001:db8::1']),
    misconceptions: [{ code: 'a-is-ipv4-only', text: 'An A record holds an IPv4 address; IPv6 addresses live in AAAA records.', when: { check: seen(String.raw`203\.0\.113\.10`, 'IPv4 shown') } }],
    traps: [
      { profiles: POSIX, steps: ['dig +short lab.example'], misconception: 'a-is-ipv4-only' },
      { profiles: CMD, steps: ['nslookup -type=A lab.example'], misconception: 'a-is-ipv4-only' },
      { profiles: PWSH, steps: ['Resolve-DnsName lab.example -Type A'], misconception: 'a-is-ipv4-only' },
    ],
    concept: 'DNS stores typed records: A for IPv4, AAAA for IPv6, MX for mail, CNAME for aliases.',
    partial: { bash: 'dig takes the record type after the name.', cmd: 'nslookup -type=AAAA asks for IPv6 only.', pwsh: 'Resolve-DnsName -Type AAAA.' },
    worked: { bash: 'dig +short lab.example AAAA', cmd: 'nslookup -type=AAAA lab.example', pwsh: 'Resolve-DnsName lab.example -Type AAAA' },
    solution: { bash: ['dig +short lab.example AAAA'], cmd: ['nslookup -type=AAAA lab.example'], pwsh: ['Resolve-DnsName lab.example -Type AAAA'] },
    confusion: { code: 'a-is-ipv4-only', text: 'dig asks for A records by default, so IPv6 needs AAAA.' },
  }),
  goal({
    id: 'term-19-dns-b',
    skill: 'net.dns',
    fixture: 'network-lab',
    goal: 'Find which server receives the mail for lab.example.',
    checks: [seen(String.raw`mail\.lab\.example`, 'the mail server is on screen')],
    question: ask('Which server receives mail for lab.example?', 'dnsValue', { name: 'lab.example', type: 'MX' }, ['lab.example', 'ns1.lab.example']),
    misconceptions: [{ code: 'mail-needs-mx', text: 'Mail servers are published in MX records, not in the A record of the domain.', when: { check: seen(String.raw`203\.0\.113\.10`, 'A record shown') } }],
    traps: [
      { profiles: POSIX, steps: ['dig +short lab.example'], misconception: 'mail-needs-mx' },
      { profiles: CMD, steps: ['nslookup lab.example'], misconception: 'mail-needs-mx' },
      { profiles: PWSH, steps: ['Resolve-DnsName lab.example'], misconception: 'mail-needs-mx' },
    ],
    concept: 'An MX record names the mail server of a domain, with a priority number.',
    partial: { bash: 'Ask dig for the MX type.', cmd: 'nslookup -type=MX.', pwsh: 'Resolve-DnsName -Type MX.' },
    worked: { bash: 'dig +short lab.example MX', cmd: 'nslookup -type=MX lab.example', pwsh: 'Resolve-DnsName lab.example -Type MX' },
    solution: { bash: ['dig +short lab.example MX'], cmd: ['nslookup -type=MX lab.example'], pwsh: ['Resolve-DnsName lab.example -Type MX'] },
  }),
  goal({
    id: 'term-19-dns-c',
    skill: 'net.dns',
    fixture: 'network-lab',
    goal: 'www.lab.example is an alias. Find the name it points to.',
    checks: [seen(String.raw`canonical name = lab\.example|CNAME\s+\d*\s*\w*\s*lab\.example|is an alias for lab\.example|Aliases:\s+www\.lab\.example|^lab\.example\.$`, 'the alias target is on screen')],
    question: choice('Which name does www.lab.example point to?', 'lab.example', ['mail.lab.example', 'ns1.lab.example']),
    misconceptions: [{ code: 'nslookup-interactive', text: 'nslookup without a name opens an interactive prompt; give the name on the same line.', when: { all: [{ commandRan: 'nslookup' }, { eventSeen: 'unsupported' }] } }],
    traps: [{ profiles: ALL_PROFILES, steps: ['nslookup'], misconception: 'nslookup-interactive' }],
    concept: 'A CNAME record makes one name an alias of another; lookups then follow the target.',
    partial: { bash: 'dig +short NAME CNAME prints the target.', cmd: 'nslookup NAME shows Name and Aliases.', pwsh: 'Resolve-DnsName NAME -Type CNAME.' },
    worked: { bash: 'dig +short www.lab.example CNAME', cmd: 'nslookup www.lab.example', pwsh: 'Resolve-DnsName www.lab.example -Type CNAME' },
    solution: { bash: ['dig +short www.lab.example CNAME'], cmd: ['nslookup www.lab.example'], pwsh: ['Resolve-DnsName www.lab.example -Type CNAME'] },
  }),
  goal({
    id: 'term-19-dns-e',
    skill: 'net.dns',
    fixture: 'network-lab',
    goal: 'Find the IPv4 address (the A record) of lab.example, and nothing else.',
    checks: [seen(String.raw`203\.0\.113\.10\b`, 'the IPv4 address is on screen')],
    question: ask('What is the IPv4 address of lab.example?', 'dnsValue', { name: 'lab.example', type: 'A' }, ['2001:db8::10', '192.0.2.53']),
    concept: 'DNS stores typed records: A for IPv4, AAAA for IPv6, MX for mail, CNAME for aliases.',
    partial: { bash: 'dig +short prints only the answer; put the record type after the name.', cmd: 'nslookup -type=A asks for IPv4 only.', pwsh: 'Resolve-DnsName -Type A.' },
    worked: { bash: 'dig +short lab.example A', cmd: 'nslookup -type=A lab.example', pwsh: 'Resolve-DnsName lab.example -Type A' },
    solution: { bash: ['dig +short lab.example A'], cmd: ['nslookup -type=A lab.example'], pwsh: ['Resolve-DnsName lab.example -Type A'] },
  }),
];

// ───────────────────────────── net.hosts ─────────────────────────────

const WIN_HOSTS = 'C:\\Windows\\System32\\drivers\\etc\\hosts';

const hosts: Scenario[] = [
  goal({
    id: 'term-19-hosts-a',
    skill: 'net.hosts',
    fixture: 'network-hosts',
    goal: 'lab.example moved: find the address this machine really uses.',
    checks: [seen(String.raw`192\.0\.2\.80\b`, 'the address programs use is on screen')],
    question: ask('Which address do programs on this machine use for lab.example?', 'resolvedAddress', { name: 'lab.example' }, ['203.0.113.10', '192.0.2.10']),
    misconceptions: [{ code: 'dns-tools-skip-hosts', text: 'dig and nslookup ask the DNS server directly and skip the hosts file, which programs read first.', when: { any: [{ commandRan: 'dig' }, { commandRan: 'nslookup' }, { commandRan: 'host' }] } }],
    traps: [
      { profiles: POSIX, steps: ['dig +short lab.example'], misconception: 'dns-tools-skip-hosts' },
      { profiles: WIN, steps: ['nslookup lab.example'], misconception: 'dns-tools-skip-hosts' },
    ],
    concept: 'Programs look in the hosts file before asking DNS: one stale line there wins over the real record.',
    partial: { bash: 'getent hosts asks the system resolver, hosts file included.', zsh: 'ping shows the address it resolved.', cmd: 'ping shows the address it resolved.', pwsh: 'Resolve-DnsName reads the hosts file first.' },
    worked: { bash: 'getent hosts lab.example', zsh: 'ping -c 1 lab.example', cmd: 'ping -n 1 lab.example', pwsh: 'Resolve-DnsName lab.example' },
    solution: { bash: ['getent hosts lab.example'], zsh: ['ping -c 1 lab.example'], cmd: ['ping -n 1 lab.example'], pwsh: ['Resolve-DnsName lab.example'] },
    confusion: { code: 'dns-tools-skip-hosts', text: 'dig and nslookup show the DNS answer, not what your programs connect to.' },
  }),
  goal({
    id: 'term-19-hosts-b',
    skill: 'net.hosts',
    fixture: 'network-hosts',
    goal: 'Find the hosts file line behind staging.lab.example.',
    checks: [seen(String.raw`192\.0\.2\.81\s+staging\.lab\.example`, 'the hosts line is on screen')],
    question: ask('Which address does the hosts file give staging.lab.example?', 'hostsAddress', { name: 'staging.lab.example' }, ['192.0.2.80', '203.0.113.10']),
    misconceptions: [{ code: 'hosts-not-in-dns', text: 'A hosts entry only exists on this machine: DNS (nslookup, dig) has never heard of the name.', when: { any: [{ commandRan: 'dig' }, { commandRan: 'nslookup' }] } }],
    traps: [{ profiles: ALL_PROFILES, steps: ['nslookup staging.lab.example'], misconception: 'hosts-not-in-dns' }],
    concept: 'The hosts file is a plain text list: address, then names, one entry per line.',
    partial: { bash: 'It lives in /etc/hosts.', cmd: 'It lives in %SystemRoot%\\System32\\drivers\\etc\\hosts.', pwsh: 'It lives in $env:SystemRoot\\System32\\drivers\\etc\\hosts.' },
    worked: { bash: 'cat /etc/hosts', cmd: 'type %SystemRoot%\\System32\\drivers\\etc\\hosts', pwsh: 'Get-Content $env:SystemRoot\\System32\\drivers\\etc\\hosts' },
    solution: { bash: ['cat /etc/hosts'], cmd: ['type %SystemRoot%\\System32\\drivers\\etc\\hosts'], pwsh: ['Get-Content $env:SystemRoot\\System32\\drivers\\etc\\hosts'] },
  }),
  goal({
    id: 'term-19-hosts-c',
    skill: 'net.hosts',
    fixture: 'network-hosts',
    goal: 'Ask DNS itself for lab.example, bypassing the hosts file.',
    checks: [seen(String.raw`203\.0\.113\.10\b`, 'the DNS answer is on screen')],
    question: ask('What does DNS answer for lab.example?', 'dnsValue', { name: 'lab.example', type: 'A' }, ['192.0.2.80', '192.0.2.81']),
    misconceptions: [{ code: 'hosts-file-wins', text: 'ping and Resolve-DnsName read the hosts file first, so they show the override, not the DNS answer.', when: { any: [{ commandRan: 'ping' }, { all: [{ commandRan: 'Resolve-DnsName', withoutFlag: '-DnsOnly' }] }] } }],
    traps: [
      { profiles: POSIX, steps: ['ping -c 1 lab.example'], misconception: 'hosts-file-wins' },
      { profiles: CMD, steps: ['ping -n 1 lab.example'], misconception: 'hosts-file-wins' },
      { profiles: PWSH, steps: ['Resolve-DnsName lab.example'], misconception: 'hosts-file-wins' },
    ],
    concept: 'DNS tools ask the server directly; comparing their answer with the system one reveals a hosts override.',
    partial: { bash: 'dig asks the DNS server directly.', cmd: 'nslookup asks the DNS server directly.', pwsh: 'Resolve-DnsName -DnsOnly skips the hosts file.' },
    worked: { bash: 'dig +short lab.example', cmd: 'nslookup lab.example', pwsh: 'Resolve-DnsName lab.example -DnsOnly' },
    solution: { bash: ['dig +short lab.example'], cmd: ['nslookup lab.example'], pwsh: ['Resolve-DnsName lab.example -DnsOnly'] },
  }),
  goal({
    id: 'term-19-hosts-d',
    skill: 'net.hosts',
    fixture: 'network-hosts-admin',
    profiles: WIN,
    chain: 'reset',
    goal: 'Add 203.0.113.50 newsrv.lab.example to the hosts file.',
    checks: [
      { kind: 'fileContains', path: WIN_HOSTS, text: '203.0.113.50 newsrv.lab.example', label: 'the new line is in the hosts file' },
      { kind: 'fileContains', path: WIN_HOSTS, text: '# Hosts file', label: 'the existing lines are still there' },
    ],
    misconceptions: [{ code: 'overwrote-hosts', text: 'A single > replaces the whole hosts file; >> appends one line.', when: { check: custom('localFileLacks', 'hosts lost its lines', { path: WIN_HOSTS, text: '# Hosts file' }) }, fatal: true }],
    traps: [
      { profiles: CMD, steps: ['echo 203.0.113.50 newsrv.lab.example> %SystemRoot%\\System32\\drivers\\etc\\hosts'], misconception: 'overwrote-hosts' },
      { profiles: PWSH, steps: ["echo '203.0.113.50 newsrv.lab.example' > $env:SystemRoot\\System32\\drivers\\etc\\hosts"], misconception: 'overwrote-hosts' },
    ],
    concept: 'Editing the hosts file needs an administrator prompt; appending keeps every existing entry.',
    partial: { bash: 'Append with >>.', cmd: 'echo LINE>> FILE appends.', pwsh: "'LINE' >> FILE appends." },
    worked: { bash: 'echo "203.0.113.50 newsrv.lab.example" | sudo tee -a /etc/hosts', cmd: 'echo 203.0.113.50 newsrv.lab.example>> %SystemRoot%\\System32\\drivers\\etc\\hosts', pwsh: "echo '203.0.113.50 newsrv.lab.example' >> $env:SystemRoot\\System32\\drivers\\etc\\hosts" },
    solution: { bash: [], cmd: ['echo 203.0.113.50 newsrv.lab.example>> %SystemRoot%\\System32\\drivers\\etc\\hosts'], pwsh: ["echo '203.0.113.50 newsrv.lab.example' >> $env:SystemRoot\\System32\\drivers\\etc\\hosts"] },
  }),
  goal({
    id: 'term-19-hosts-e',
    skill: 'net.hosts',
    fixture: 'network-hosts',
    profiles: POSIX,
    chain: 'reset',
    goal: 'With nano, add 203.0.113.50 newsrv.lab.example to /etc/hosts.',
    checks: [
      { kind: 'fileContains', path: '/etc/hosts', text: '203.0.113.50 newsrv.lab.example', label: 'the new line is in /etc/hosts' },
      { kind: 'fileContains', path: '/etc/hosts', text: 'staging.lab.example', label: 'the existing lines are still there' },
    ],
    misconceptions: [{ code: 'forgot-sudo', text: '/etc/hosts belongs to root: nano opened it, but writing needs sudo nano /etc/hosts.', when: { errorCode: 'permission-denied' } }],
    traps: [{ profiles: POSIX, steps: ['nano /etc/hosts', '203.0.113.50 newsrv.lab.example', '^O', ''], misconception: 'forgot-sudo' }],
    concept: 'System files can be read by everyone but written only with administrator rights.',
    partial: 'sudo nano /etc/hosts, type the line, ^O then Enter to write, ^X to exit.',
    worked: { bash: 'sudo nano /etc/hosts', cmd: 'notepad %SystemRoot%\\System32\\drivers\\etc\\hosts', pwsh: 'notepad $env:SystemRoot\\System32\\drivers\\etc\\hosts' },
    solution: { bash: ['sudo nano /etc/hosts', PW, '203.0.113.50 newsrv.lab.example', '^O', '', '^X'], cmd: [], pwsh: [] },
  }),
  goal({
    id: 'term-19-hosts-f',
    skill: 'net.hosts',
    fixture: 'network-hosts-admin',
    profiles: WIN,
    chain: 'reset',
    goal: 'With Notepad, add 203.0.113.50 newsrv.lab.example to hosts.',
    checks: [
      { kind: 'fileContains', path: WIN_HOSTS, text: '203.0.113.50 newsrv.lab.example', label: 'the new line is in the hosts file' },
      { kind: 'fileContains', path: WIN_HOSTS, text: '# Hosts file', label: 'the existing lines are still there' },
    ],
    misconceptions: [{ code: 'quit-without-saving', text: 'Notepad closed without saving: Ctrl+S first (or answer Save).', when: { all: [{ eventSeen: 'editor' }, { check: custom('localFileLacks', 'not saved', { path: WIN_HOSTS, text: 'newsrv' }) }] } }],
    traps: [{ profiles: WIN, steps: ['notepad C:\\Windows\\System32\\drivers\\etc\\hosts', '203.0.113.50 newsrv.lab.example', '^W', 'n'], misconception: 'quit-without-saving' }],
    concept: 'Notepad started from an elevated prompt runs elevated too, so it may save system files.',
    partial: { bash: 'This task is for Windows.', cmd: 'notepad %SystemRoot%\\System32\\drivers\\etc\\hosts, type the line, Ctrl+S, close.', pwsh: 'notepad $env:SystemRoot\\System32\\drivers\\etc\\hosts, type the line, Ctrl+S, close.' },
    worked: { bash: 'This task is for Windows.', cmd: 'notepad %SystemRoot%\\System32\\drivers\\etc\\hosts', pwsh: 'notepad $env:SystemRoot\\System32\\drivers\\etc\\hosts' },
    solution: {
      bash: [],
      cmd: ['notepad %SystemRoot%\\System32\\drivers\\etc\\hosts', '203.0.113.50 newsrv.lab.example', '^S', '^W'],
      pwsh: ['notepad $env:SystemRoot\\System32\\drivers\\etc\\hosts', '203.0.113.50 newsrv.lab.example', '^S', '^W'],
    },
  }),
];

// ───────────────────────────── http.download ─────────────────────────────

const download: Scenario[] = [
  goal({
    id: 'term-20-download-a',
    skill: 'http.download',
    fixture: 'network-lab',
    chain: 'reset',
    goal: 'Download https://lab.example/files/tool.txt and save it as tool.txt.',
    checks: [{ kind: 'fileContains', path: '~/tool.txt', text: 'lab tool 1.0', label: 'tool.txt was saved' }],
    misconceptions: [
      { code: 'curl-prints', text: 'curl prints the download on screen; -O saves it under its remote name (-o picks a name).', when: { all: [{ commandRan: 'curl', withoutFlag: '-O' }, { commandRan: 'curl', withoutFlag: '-o' }] }, only: POSIX },
      { code: 'curl-prints', text: 'curl.exe prints the download on screen; -O saves it under its remote name.', when: { any: [{ commandRan: 'curl', withoutFlag: '-O' }, { commandRan: 'curl.exe', withoutFlag: '-O' }] }, only: CMD },
      { code: 'iwr-without-outfile', text: 'Without -OutFile, Invoke-WebRequest only shows the response; -OutFile saves it.', when: { commandRan: 'Invoke-WebRequest', withoutFlag: '-OutFile' }, only: PWSH },
    ],
    traps: [
      { profiles: POSIX, steps: ['curl https://lab.example/files/tool.txt'], misconception: 'curl-prints' },
      { profiles: CMD, steps: ['curl https://lab.example/files/tool.txt'], misconception: 'curl-prints' },
      { profiles: PWSH, steps: ['Invoke-WebRequest https://lab.example/files/tool.txt'], misconception: 'iwr-without-outfile' },
    ],
    concept: 'A download tool either shows the response or writes it to a file: saving is an option.',
    partial: { bash: 'curl -O keeps the remote file name.', cmd: 'curl.exe -O keeps the remote file name.', pwsh: 'Invoke-WebRequest needs -OutFile.' },
    worked: { bash: 'curl -O https://lab.example/files/tool.txt', cmd: 'curl.exe -O https://lab.example/files/tool.txt', pwsh: 'Invoke-WebRequest -Uri https://lab.example/files/tool.txt -OutFile tool.txt' },
    solution: { bash: ['curl -O https://lab.example/files/tool.txt'], cmd: ['curl.exe -O https://lab.example/files/tool.txt'], pwsh: ['Invoke-WebRequest -Uri https://lab.example/files/tool.txt -OutFile tool.txt'] },
    confusion: { code: 'curl-prints', text: 'curl URL alone shows the file; it does not save it.' },
  }),
  goal({
    id: 'term-20-download-b',
    skill: 'http.download',
    fixture: 'network-lab',
    chain: 'reset',
    goal: 'Download http://lab.example/app.tar.gz, following the redirect.',
    checks: [{ kind: 'fileContains', path: '~/app.tar.gz', text: 'KataDex demo archive', label: 'app.tar.gz holds the archive' }],
    misconceptions: [{ code: 'redirect-not-followed', text: 'Without -L, curl saves the 301 redirect page instead of following it to the file.', when: { any: [{ commandRan: 'curl', withoutFlag: '-L' }, { commandRan: 'curl.exe', withoutFlag: '-L' }] } }],
    traps: [
      { profiles: POSIX, steps: ['curl -O http://lab.example/app.tar.gz'], misconception: 'redirect-not-followed' },
      { profiles: CMD, steps: ['curl.exe -O http://lab.example/app.tar.gz'], misconception: 'redirect-not-followed' },
    ],
    concept: 'A 301 or 302 answer says "the file is elsewhere"; a client must follow the Location header to get it.',
    partial: { bash: 'curl follows redirects only with -L.', cmd: 'curl.exe follows redirects only with -L.', pwsh: 'Invoke-WebRequest follows redirects by itself.' },
    worked: { bash: 'curl -LO http://lab.example/app.tar.gz', cmd: 'curl.exe -LO http://lab.example/app.tar.gz', pwsh: 'Invoke-WebRequest -Uri http://lab.example/app.tar.gz -OutFile app.tar.gz' },
    solution: { bash: ['curl -LO http://lab.example/app.tar.gz'], cmd: ['curl.exe -LO http://lab.example/app.tar.gz'], pwsh: ['Invoke-WebRequest -Uri http://lab.example/app.tar.gz -OutFile app.tar.gz'] },
    confusion: { code: 'redirect-not-followed', text: 'curl -O on a redirecting URL saves a small HTML page, not the file.' },
  }),
  goal({
    id: 'term-20-download-c',
    skill: 'http.download',
    fixture: 'network-lab',
    chain: 'reset',
    goal: 'Get https://lab.example/files/tool-2.0.txt; leave no file on failure.',
    checks: [{ kind: 'pathAbsent', path: '~/tool-2.0.txt', label: 'no error page was saved' }, seen(String.raw`\b404\b`, 'the 404 error is on screen')],
    question: { text: 'Which HTTP status code did the server return?', answer: { type: 'number', truth: { kind: 'custom', truth: 'network.httpStatus', params: { url: 'https://lab.example/files/tool-2.0.txt' } } } },
    misconceptions: [{ code: 'saved-error-page', text: 'Without -f, curl saves the 404 error page as if it were the file; -f makes it fail instead.', when: { check: { kind: 'pathExists', path: '~/tool-2.0.txt', label: 'error page saved' } }, fatal: false }],
    traps: [
      { profiles: POSIX, steps: ['curl -O https://lab.example/files/tool-2.0.txt'], misconception: 'saved-error-page' },
      { profiles: CMD, steps: ['curl.exe -O https://lab.example/files/tool-2.0.txt'], misconception: 'saved-error-page' },
    ],
    concept: 'An HTTP error still has a body; a script must check the status before keeping the file.',
    partial: { bash: 'curl -f turns HTTP errors into a failure.', cmd: 'curl.exe -f turns HTTP errors into a failure.', pwsh: 'Invoke-WebRequest fails on 404 by itself.' },
    worked: { bash: 'curl -fO https://lab.example/files/tool-2.0.txt', cmd: 'curl.exe -fO https://lab.example/files/tool-2.0.txt', pwsh: 'Invoke-WebRequest -Uri https://lab.example/files/tool-2.0.txt -OutFile tool-2.0.txt' },
    solution: { bash: ['curl -fO https://lab.example/files/tool-2.0.txt'], cmd: ['curl.exe -fO https://lab.example/files/tool-2.0.txt'], pwsh: ['Invoke-WebRequest -Uri https://lab.example/files/tool-2.0.txt -OutFile tool-2.0.txt'] },
  }),
];

// ───────────────────────────── http.headers ─────────────────────────────

const followed: MisconceptionRule = { code: 'followed-redirect', text: 'Following redirects (-L, or Invoke-WebRequest by default) shows the last answer, not the first one.', when: { any: [{ commandRan: 'curl', withFlag: '-L' }, { commandRan: 'curl.exe', withFlag: '-L' }, { commandRan: 'Invoke-WebRequest' }] } };
const bodyOnly: MisconceptionRule = { code: 'body-not-headers', text: 'curl shows only the body by default; -I asks for the headers (-i adds them before the body).', when: { any: [{ all: [{ commandRan: 'curl', withoutFlag: '-I' }, { commandRan: 'curl', withoutFlag: '-i' }] }, { all: [{ commandRan: 'curl.exe', withoutFlag: '-I' }, { commandRan: 'curl.exe', withoutFlag: '-i' }] }] } };

const headers: Scenario[] = [
  goal({
    id: 'term-20-headers-a',
    skill: 'http.headers',
    fixture: 'network-lab',
    goal: 'Show the first response of http://lab.example: what status?',
    checks: [seen(String.raw`^HTTP/\S+ 301|StatusCode\s*:\s*301`, 'the 301 status line is on screen')],
    question: { text: 'Which status code does http://lab.example answer?', answer: { type: 'number', truth: { kind: 'custom', truth: 'network.httpStatus', params: { url: 'http://lab.example/' } } } },
    misconceptions: [followed, bodyOnly],
    traps: [
      { profiles: POSIX, steps: ['curl -sL http://lab.example'], misconception: 'followed-redirect' },
      { profiles: CMD, steps: ['curl.exe http://lab.example'], misconception: 'body-not-headers' },
      { profiles: PWSH, steps: ['Invoke-WebRequest -Uri http://lab.example -Method Head'], misconception: 'followed-redirect' },
    ],
    concept: 'Status and headers come before the body; a redirect is a full answer of its own.',
    partial: { bash: 'curl -I shows the headers of the first answer.', cmd: 'curl.exe -I shows the headers of the first answer.', pwsh: 'In PowerShell 7, curl runs curl.exe: curl -I.' },
    worked: { bash: 'curl -I http://lab.example', cmd: 'curl.exe -I http://lab.example', pwsh: 'curl -I http://lab.example' },
    solution: { bash: ['curl -I http://lab.example'], cmd: ['curl.exe -I http://lab.example'], pwsh: ['curl -I http://lab.example'] },
    confusion: { code: 'followed-redirect', text: 'With redirects followed, the 301 disappears behind the final 200.' },
  }),
  goal({
    id: 'term-20-headers-b',
    skill: 'http.headers',
    fixture: 'network-lab',
    goal: 'Find which server software https://lab.example reports.',
    checks: [seen(String.raw`^server:\s*nginx`, 'the Server header is on screen', undefined, true)],
    question: choice('Which server software answers on lab.example?', 'nginx', ['Apache', 'IIS']),
    misconceptions: [bodyOnly],
    traps: [
      { profiles: POSIX, steps: ['curl https://lab.example'], misconception: 'body-not-headers' },
      { profiles: CMD, steps: ['curl.exe https://lab.example'], misconception: 'body-not-headers' },
      { profiles: PWSH, steps: ['curl https://lab.example'], misconception: 'body-not-headers' },
    ],
    concept: 'Headers describe the response: server, type, length, caching, redirects.',
    partial: { bash: 'curl -I prints only the headers.', cmd: 'curl.exe -I prints only the headers.', pwsh: 'curl -I (curl.exe) prints only the headers.' },
    worked: { bash: 'curl -I https://lab.example', cmd: 'curl.exe -I https://lab.example', pwsh: 'curl -I https://lab.example' },
    solution: { bash: ['curl -I https://lab.example'], cmd: ['curl.exe -I https://lab.example'], pwsh: ['curl -I https://lab.example'] },
  }),
  goal({
    id: 'term-20-headers-c',
    skill: 'http.headers',
    fixture: 'network-lab',
    goal: 'Find where https://lab.example/old-page redirects you.',
    checks: [seen(String.raw`^location:\s*/new-page`, 'the Location header is on screen', undefined, true)],
    question: ask('Where does /old-page redirect to?', 'redirectTarget', { url: 'https://lab.example/old-page' }, ['/old-page', '/']),
    misconceptions: [followed],
    traps: [
      { profiles: POSIX, steps: ['curl -L https://lab.example/old-page'], misconception: 'followed-redirect' },
      { profiles: CMD, steps: ['curl.exe -L https://lab.example/old-page'], misconception: 'followed-redirect' },
      { profiles: PWSH, steps: ['Invoke-WebRequest https://lab.example/old-page'], misconception: 'followed-redirect' },
    ],
    concept: 'A 3xx answer carries a Location header naming the next URL.',
    partial: { bash: 'curl -I shows Location without following it.', cmd: 'curl.exe -I shows Location without following it.', pwsh: 'curl -I (curl.exe) shows Location without following it.' },
    worked: { bash: 'curl -I https://lab.example/old-page', cmd: 'curl.exe -I https://lab.example/old-page', pwsh: 'curl -I https://lab.example/old-page' },
    solution: { bash: ['curl -I https://lab.example/old-page'], cmd: ['curl.exe -I https://lab.example/old-page'], pwsh: ['curl -I https://lab.example/old-page'] },
  }),
  goal({
    id: 'term-20-headers-e',
    skill: 'http.headers',
    fixture: 'network-lab',
    goal: 'Ask https://lab.example for its headers only: what status?',
    checks: [seen(String.raw`^HTTP/\S+ 200|^\s+200 \{`, 'the 200 status is on screen')],
    question: { text: 'Which status code does https://lab.example answer?', answer: { type: 'number', truth: { kind: 'custom', truth: 'network.httpStatus', params: { url: 'https://lab.example/' } } } },
    misconceptions: [bodyOnly],
    traps: [{ profiles: POSIX, steps: ['curl https://lab.example'], misconception: 'body-not-headers' }],
    concept: 'A HEAD request returns the status line and the headers, without the body.',
    partial: { bash: 'curl -I sends a HEAD request.', cmd: 'curl.exe -I sends a HEAD request.', pwsh: 'Invoke-WebRequest -Method Head, then pick StatusCode and Headers.' },
    worked: { bash: 'curl -I https://lab.example', cmd: 'curl.exe -I https://lab.example', pwsh: 'Invoke-WebRequest -Uri https://lab.example -Method Head | Select-Object StatusCode, Headers' },
    solution: { bash: ['curl -I https://lab.example'], cmd: ['curl.exe -I https://lab.example'], pwsh: ['Invoke-WebRequest -Uri https://lab.example -Method Head | Select-Object StatusCode, Headers'] },
  }),
];

// ───────────────────────────── http.cert ─────────────────────────────

const S_CLIENT = 'openssl s_client -connect lab.example:443 -servername lab.example';
const insecure: MisconceptionRule = { code: 'k-hides-problem', text: '-k (or -SkipCertificateCheck) turns the check off: the page loads, but the certificate problem is hidden, not fixed.', when: { any: [{ commandRan: 'curl', withFlag: '-k' }, { commandRan: 'curl.exe', withFlag: '-k' }, { commandRan: 'Invoke-WebRequest', withFlag: '-SkipCertificateCheck' }] }, fatal: true };

const cert: Scenario[] = [
  goal({
    id: 'term-20-cert-a',
    skill: 'http.cert',
    fixture: 'network-lab',
    goal: "Read the expiry date of lab.example's TLS certificate.",
    checks: [seen(String.raw`notAfter=Aug 29`, 'the expiry date is on screen', POSIX), seen(String.raw`NotAfter: Aug 29`, 'the expiry date is on screen', WIN)],
    question: ask('When does the certificate of lab.example expire?', 'certExpiry', { host: 'lab.example' }, ['2025-03-01', '2025-06-15']),
    misconceptions: [{ code: 's-client-waits', text: 's_client keeps the connection open and waits; < /dev/null closes it so x509 can read the certificate.', when: { check: custom('running', 'openssl still waiting') }, only: POSIX }],
    traps: [{ profiles: POSIX, steps: [S_CLIENT], misconception: 's-client-waits' }],
    concept: 'A server shows its certificate during the TLS handshake; its dates say when it is valid.',
    partial: { bash: 'Pipe s_client (fed < /dev/null) into openssl x509 -noout -dates.', cmd: 'openssl s_client prints NotBefore and NotAfter in the chain.', pwsh: 'openssl s_client prints NotBefore and NotAfter in the chain.' },
    worked: { bash: `${S_CLIENT} < /dev/null | openssl x509 -noout -subject -dates`, cmd: S_CLIENT, pwsh: S_CLIENT },
    solution: { bash: [`${S_CLIENT} < /dev/null | openssl x509 -noout -subject -dates`], cmd: [S_CLIENT], pwsh: [S_CLIENT] },
    confusion: { code: 's-client-waits', text: 'openssl s_client does not end by itself: it waits for input.' },
  }),
  goal({
    id: 'term-20-cert-b',
    skill: 'http.cert',
    fixture: 'network-lab',
    goal: 'Find out why https://old.lab.example fails, checks left on.',
    checks: [seen(String.raw`certificate has expired|SEC_E_CERT_EXPIRED`, 'the certificate error is on screen')],
    question: choice('Why does https://old.lab.example fail?', 'Its certificate has expired', ['The server is down', 'The page does not exist']),
    misconceptions: [insecure],
    traps: [
      { profiles: POSIX, steps: ['curl -k https://old.lab.example'], misconception: 'k-hides-problem' },
      { profiles: CMD, steps: ['curl.exe -k https://old.lab.example'], misconception: 'k-hides-problem' },
      { profiles: PWSH, steps: ['Invoke-WebRequest https://old.lab.example -SkipCertificateCheck'], misconception: 'k-hides-problem' },
    ],
    concept: 'A client refuses a certificate that is expired, not yet valid, or made for another name.',
    partial: { bash: 'curl prints the reason of a TLS failure.', cmd: 'curl.exe prints the Schannel reason.', pwsh: 'curl (curl.exe) prints the Schannel reason.' },
    worked: { bash: 'curl https://old.lab.example', cmd: 'curl.exe https://old.lab.example', pwsh: 'curl https://old.lab.example' },
    solution: { bash: ['curl https://old.lab.example'], cmd: ['curl.exe https://old.lab.example'], pwsh: ['curl https://old.lab.example'] },
    confusion: { code: 'k-hides-problem', text: '-k makes the error go away by not checking anything; anyone could then pose as the server.' },
  }),
  goal({
    id: 'term-20-cert-c',
    skill: 'http.cert',
    fixture: 'network-lab',
    profiles: POSIX,
    goal: "Print only the end date of lab.example's certificate.",
    checks: [seen(String.raw`^notAfter=`, 'the end date is on screen')],
    question: { text: 'Today is 2025-06-15. How many days are left before it expires?', answer: { type: 'number', truth: { kind: 'custom', truth: 'network.certDaysLeft', params: { host: 'lab.example' } } } },
    misconceptions: [{ code: 'startdate-not-enddate', text: '-startdate is when the certificate became valid; -enddate is when it expires.', when: { commandRan: 'openssl', withFlag: '-startdate' } }],
    traps: [{ profiles: POSIX, steps: [`${S_CLIENT} < /dev/null | openssl x509 -noout -startdate`], misconception: 'startdate-not-enddate' }],
    concept: 'notBefore and notAfter bound the validity of a certificate.',
    partial: 'openssl x509 -noout -enddate prints notAfter.',
    worked: { bash: `${S_CLIENT} < /dev/null | openssl x509 -noout -enddate`, cmd: S_CLIENT, pwsh: S_CLIENT },
    solution: { bash: [`${S_CLIENT} < /dev/null | openssl x509 -noout -enddate`], cmd: [], pwsh: [] },
  }),
  goal({
    id: 'term-20-cert-d',
    skill: 'http.cert',
    fixture: 'network-lab',
    goal: 'Connect to https://203.0.113.10 and find out why it is refused.',
    checks: [seen(String.raw`no alternative certificate subject name|SEC_E_WRONG_PRINCIPAL`, 'the name mismatch is on screen')],
    question: choice('Why is the connection refused?', 'The certificate is for lab.example, not for the address', ['The certificate has expired', 'Port 443 is closed']),
    misconceptions: [insecure],
    traps: [
      { profiles: POSIX, steps: ['curl -k https://203.0.113.10'], misconception: 'k-hides-problem' },
      { profiles: CMD, steps: ['curl.exe -k https://203.0.113.10'], misconception: 'k-hides-problem' },
      { profiles: PWSH, steps: ['Invoke-WebRequest https://203.0.113.10 -SkipCertificateCheck'], misconception: 'k-hides-problem' },
    ],
    concept: 'A certificate names the hosts it is valid for; the name you type must be one of them.',
    partial: { bash: 'curl explains the refusal.', cmd: 'curl.exe explains the refusal.', pwsh: 'curl (curl.exe) explains the refusal.' },
    worked: { bash: 'curl https://203.0.113.10', cmd: 'curl.exe https://203.0.113.10', pwsh: 'curl https://203.0.113.10' },
    solution: { bash: ['curl https://203.0.113.10'], cmd: ['curl.exe https://203.0.113.10'], pwsh: ['curl https://203.0.113.10'] },
  }),
];

// ───────────────────────────── http.checksum ─────────────────────────────

const GOOD = '7ab904864fd9d5000971be0fd41e7c73fdb8f3b391558b4b963df55fe1c47356';
const BAD = '18287b003c0bd6d4a033df275ceb95ae0467f7a426f6dd70c2a45a7fcccd834e';
const sha1Instead: MisconceptionRule = { code: 'sha1-not-sha256', text: 'The published sum is SHA-256 (64 hex digits); shasum and certutil default to SHA-1, which never matches it.', when: { any: [{ all: [{ commandRan: 'shasum', withoutFlag: '-a' }] }, { commandRan: 'sha1sum' }, { all: [{ commandRan: 'certutil' }, { check: seen(String.raw`^SHA1 hash`, 'SHA-1 computed') }] }, { commandRan: 'Get-FileHash', withFlag: '-Algorithm' }] } };
const checksumSolutions = {
  bash: ['sha256sum -c app.tar.gz.sha256'],
  zsh: ['shasum -a 256 -c app.tar.gz.sha256'],
  cmd: ['certutil -hashfile app.tar.gz SHA256', 'type app.tar.gz.sha256'],
  pwsh: ['Get-FileHash .\\app.tar.gz', 'Get-Content app.tar.gz.sha256'],
};
const sha1Traps: GoalTrap[] = [
  { profiles: BASH, steps: ['sha1sum app.tar.gz'], misconception: 'sha1-not-sha256' },
  { profiles: ZSH, steps: ['shasum app.tar.gz'], misconception: 'sha1-not-sha256' },
  { profiles: CMD, steps: ['certutil -hashfile app.tar.gz'], misconception: 'sha1-not-sha256' },
  { profiles: PWSH, steps: ['Get-FileHash .\\app.tar.gz -Algorithm SHA1'], misconception: 'sha1-not-sha256' },
];

const checksum: Scenario[] = [
  goal({
    id: 'term-20-checksum-a',
    skill: 'http.checksum',
    fixture: 'network-lab',
    start: '~/release',
    goal: 'Check app.tar.gz against the SHA-256 in app.tar.gz.sha256.',
    checks: [seen(String.raw`app\.tar\.gz: OK`, 'the check says OK', POSIX), seen(GOOD, 'the SHA-256 of the file is on screen', WIN, true)],
    question: choice('Does app.tar.gz match the published checksum?', 'Yes, every digit matches', ['No, they differ']),
    misconceptions: [sha1Instead],
    traps: sha1Traps,
    concept: 'A checksum is a fingerprint of the bytes: the same file always gives the same SHA-256.',
    partial: { bash: 'sha256sum -c reads the sums file and checks each file.', zsh: 'shasum -a 256 -c reads the sums file.', cmd: 'certutil -hashfile FILE SHA256, then compare.', pwsh: 'Get-FileHash uses SHA256 by default.' },
    worked: { bash: 'sha256sum -c app.tar.gz.sha256', zsh: 'shasum -a 256 -c app.tar.gz.sha256', cmd: 'certutil -hashfile app.tar.gz SHA256', pwsh: 'Get-FileHash .\\app.tar.gz' },
    solution: checksumSolutions,
    confusion: { code: 'sha1-not-sha256', text: 'Compare like with like: a SHA-1 sum never equals a SHA-256 one.' },
  }),
  goal({
    id: 'term-20-checksum-b',
    skill: 'http.checksum',
    fixture: 'network-lab',
    start: '~/mirror',
    goal: "Verify the mirror's app.tar.gz with the official checksum file.",
    checks: [seen(String.raw`app\.tar\.gz: FAILED`, 'the check says FAILED', POSIX), seen(BAD, 'the SHA-256 of the file is on screen', WIN, true)],
    question: choice('Can you trust the mirror copy?', 'No, its checksum differs from the published one', ['Yes, the sizes look the same']),
    misconceptions: [
      { code: 'compared-nothing', text: 'Reading the published sum is half the job: compute the hash of the file and compare.', when: { any: [{ commandRan: 'cat' }, { commandRan: 'type' }, { commandRan: 'Get-Content' }] } },
      { code: 'trusted-a-mismatch', text: 'One different digit means different bytes: a mismatch means do not use the file.', when: { answer: 'Yes, the sizes look the same' } },
    ],
    traps: [
      { profiles: POSIX, steps: ['cat app.tar.gz.sha256'], misconception: 'compared-nothing' },
      { profiles: CMD, steps: ['type app.tar.gz.sha256'], misconception: 'compared-nothing' },
      { profiles: PWSH, steps: ['Get-Content app.tar.gz.sha256'], misconception: 'compared-nothing' },
    ],
    concept: 'A mismatch means the bytes differ: corrupted or tampered, the file must not be used.',
    partial: { bash: 'sha256sum -c reports FAILED for a mismatch.', zsh: 'shasum -a 256 -c reports FAILED for a mismatch.', cmd: 'Compare certutil -hashfile … SHA256 with the .sha256 file.', pwsh: 'Compare Get-FileHash with the .sha256 file.' },
    worked: { bash: 'sha256sum -c app.tar.gz.sha256', zsh: 'shasum -a 256 -c app.tar.gz.sha256', cmd: 'certutil -hashfile app.tar.gz SHA256', pwsh: 'Get-FileHash .\\app.tar.gz' },
    solution: checksumSolutions,
  }),
  goal({
    id: 'term-20-checksum-c',
    skill: 'http.checksum',
    fixture: 'network-lab',
    chain: 'reset',
    goal: 'Download https://lab.example/app.tar.gz and its .sha256; verify it.',
    checks: [
      { kind: 'pathExists', path: '~/app.tar.gz', type: 'file', label: 'app.tar.gz downloaded' },
      seen(String.raw`app\.tar\.gz: OK`, 'the check says OK', POSIX),
      seen(GOOD, 'the SHA-256 of the file is on screen', WIN, true),
    ],
    misconceptions: [{ code: 'verify-needs-sums-file', text: 'The check needs the published .sha256 file next to the archive: download it too.', when: { errorCode: 'no-such-path' } }],
    traps: [
      { profiles: BASH, steps: ['curl -O https://lab.example/app.tar.gz', 'sha256sum -c app.tar.gz.sha256'], misconception: 'verify-needs-sums-file' },
      { profiles: ZSH, steps: ['curl -O https://lab.example/app.tar.gz', 'shasum -a 256 -c app.tar.gz.sha256'], misconception: 'verify-needs-sums-file' },
    ],
    concept: 'Verify after every download: fetch the published sum from the same project and compare.',
    partial: { bash: 'curl -O both files, then sha256sum -c.', zsh: 'curl -O both files, then shasum -a 256 -c.', cmd: 'curl.exe -O, then certutil -hashfile … SHA256.', pwsh: 'Invoke-WebRequest -OutFile, then Get-FileHash.' },
    worked: {
      bash: 'curl -O https://lab.example/app.tar.gz -O https://lab.example/app.tar.gz.sha256 && sha256sum -c app.tar.gz.sha256',
      zsh: 'curl -O https://lab.example/app.tar.gz -O https://lab.example/app.tar.gz.sha256 && shasum -a 256 -c app.tar.gz.sha256',
      cmd: 'curl.exe -O https://lab.example/app.tar.gz && certutil -hashfile app.tar.gz SHA256',
      pwsh: 'Invoke-WebRequest -Uri https://lab.example/app.tar.gz -OutFile app.tar.gz; Get-FileHash .\\app.tar.gz',
    },
    solution: {
      bash: ['curl -O https://lab.example/app.tar.gz', 'curl -O https://lab.example/app.tar.gz.sha256', 'sha256sum -c app.tar.gz.sha256'],
      zsh: ['curl -O https://lab.example/app.tar.gz', 'curl -O https://lab.example/app.tar.gz.sha256', 'shasum -a 256 -c app.tar.gz.sha256'],
      cmd: ['curl.exe -O https://lab.example/app.tar.gz', 'curl.exe -O https://lab.example/app.tar.gz.sha256', 'certutil -hashfile app.tar.gz SHA256'],
      pwsh: ['Invoke-WebRequest -Uri https://lab.example/app.tar.gz -OutFile app.tar.gz', 'Invoke-WebRequest -Uri https://lab.example/app.tar.gz.sha256 -OutFile app.tar.gz.sha256', 'Get-FileHash .\\app.tar.gz'],
    },
  }),
];

// ───────────────────────────── ssh.connect ─────────────────────────────

const connect: Scenario[] = [
  goal({
    id: 'term-19-connect-a',
    skill: 'ssh.connect',
    fixture: 'network-ssh-new',
    chain: 'reset',
    goal: 'Log in to lab.example as user, then come back.',
    checks: [custom('connected', 'you logged in to lab.example', { host: 'lab.example' }), custom('knownHost', 'lab.example is a known host', { host: 'lab.example' }), backHome],
    misconceptions: [{ code: 'refused-host-key', text: 'The first time, ssh asks you to confirm the server key; answering no stops the connection.', when: { check: seen('Host key verification failed', 'key refused') } }],
    traps: [{ profiles: ALL_PROFILES, steps: ['ssh user@lab.example', 'no'], misconception: 'refused-host-key' }],
    concept: 'ssh checks the server key on first contact and remembers it in known_hosts; exit ends the remote session.',
    partial: 'ssh user@host, answer yes to the key question, type the password, then exit.',
    worked: { bash: 'ssh user@lab.example   (yes, password, then exit)', cmd: 'ssh user@lab.example   (yes, password, then exit)', pwsh: 'ssh user@lab.example   (yes, password, then exit)' },
    solution: { bash: ['ssh user@lab.example', 'yes', PW, 'exit'], cmd: ['ssh user@lab.example', 'yes', PW, 'exit'], pwsh: ['ssh user@lab.example', 'yes', PW, 'exit'] },
    confusion: { code: 'refused-host-key', text: 'The yes/no question is about the server identity, not about your password.' },
  }),
  goal({
    id: 'term-19-connect-b',
    skill: 'ssh.connect',
    fixture: 'network-ssh',
    chain: 'reset',
    goal: 'Log in to backup.lab.example (ssh on port 2222), then come back.',
    checks: [custom('connected', 'you logged in to the backup server', { host: 'backup.lab.example' }), backHome],
    misconceptions: [{ code: 'ssh-capital-p', text: 'The port option of ssh is lowercase -p (scp uses -P).', when: { commandRan: 'ssh', withFlag: '-P' } }],
    traps: [{ profiles: ALL_PROFILES, steps: ['ssh -P 2222 user@backup.lab.example'], misconception: 'ssh-capital-p' }],
    concept: 'ssh connects to port 22 unless told otherwise.',
    partial: 'ssh -p PORT user@host.',
    worked: { bash: 'ssh -p 2222 user@backup.lab.example', cmd: 'ssh -p 2222 user@backup.lab.example', pwsh: 'ssh -p 2222 user@backup.lab.example' },
    solution: { bash: ['ssh -p 2222 user@backup.lab.example', PW, 'exit'], cmd: ['ssh -p 2222 user@backup.lab.example', PW, 'exit'], pwsh: ['ssh -p 2222 user@backup.lab.example', PW, 'exit'] },
    confusion: { code: 'ssh-capital-p', text: 'ssh -p and scp -P: same idea, different letter case.' },
  }),
  goal({
    id: 'term-19-connect-c',
    skill: 'ssh.connect',
    fixture: 'network-hostkey',
    chain: 'reset',
    goal: 'lab.example has a new key (see notes.txt): accept it, log in, return.',
    checks: [
      custom('knownHost', 'the new key of lab.example is known', { host: 'lab.example' }),
      custom('knownHostsKept', 'the other known hosts are kept', { keeps: 'git.lab.example' }),
      custom('connected', 'you logged in to lab.example', { host: 'lab.example' }),
      backHome,
    ],
    misconceptions: [{ code: 'deleted-known-hosts', text: 'Deleting known_hosts forgets every server you trusted; ssh-keygen -R removes only the changed one.', when: { check: custom('knownHostsLost', 'known_hosts emptied', { keeps: 'git.lab.example' }) }, fatal: true }],
    traps: [
      { profiles: POSIX, steps: ['rm ~/.ssh/known_hosts'], misconception: 'deleted-known-hosts' },
      { profiles: CMD, steps: ['del %USERPROFILE%\\.ssh\\known_hosts'], misconception: 'deleted-known-hosts' },
      { profiles: PWSH, steps: ['Remove-Item $env:USERPROFILE\\.ssh\\known_hosts'], misconception: 'deleted-known-hosts' },
    ],
    concept: 'A changed host key is either a reinstall or an attack: check the fingerprint with the admin, then replace only that entry.',
    partial: 'ssh-keygen -R HOST removes the old key of one host.',
    worked: { bash: 'ssh-keygen -R lab.example, then ssh user@lab.example', cmd: 'ssh-keygen -R lab.example, then ssh user@lab.example', pwsh: 'ssh-keygen -R lab.example, then ssh user@lab.example' },
    solution: {
      bash: ['ssh user@lab.example', 'cat notes.txt', 'ssh-keygen -R lab.example', 'ssh user@lab.example', 'yes', PW, 'exit'],
      cmd: ['ssh user@lab.example', 'type notes.txt', 'ssh-keygen -R lab.example', 'ssh user@lab.example', 'yes', PW, 'exit'],
      pwsh: ['ssh user@lab.example', 'Get-Content notes.txt', 'ssh-keygen -R lab.example', 'ssh user@lab.example', 'yes', PW, 'exit'],
    },
    confusion: { code: 'deleted-known-hosts', text: 'Do not delete known_hosts to silence the warning: remove the one entry after checking the fingerprint.' },
  }),
  goal({
    id: 'term-19-connect-d',
    skill: 'ssh.connect',
    fixture: 'network-ssh',
    goal: 'Print notes.txt from your home on lab.example, without a shell.',
    checks: [seen('Remote notes on lab\\.example', 'the remote file is on screen'), custom('noShell', 'no interactive session was opened', { host: 'lab.example' }), backHome],
    misconceptions: [{ code: 'opened-a-shell', text: 'ssh HOST COMMAND runs one command and returns; no need to log in, type it, and exit.', when: { check: custom('connected', 'opened a shell', { host: 'lab.example' }) } }],
    traps: [{ profiles: ALL_PROFILES, steps: ['ssh user@lab.example', 'cat notes.txt', 'exit'], misconception: 'opened-a-shell' }],
    concept: 'Words after the host are run on the server; their output comes back to your terminal.',
    partial: 'ssh user@host COMMAND.',
    worked: { bash: 'ssh user@lab.example cat notes.txt', cmd: 'ssh user@lab.example cat notes.txt', pwsh: 'ssh user@lab.example cat notes.txt' },
    solution: { bash: ['ssh user@lab.example cat notes.txt'], cmd: ['ssh user@lab.example cat notes.txt'], pwsh: ['ssh user@lab.example cat notes.txt'] },
  }),
];

// ───────────────────────────── ssh.keygen ─────────────────────────────

const keygen: Scenario[] = [
  goal({
    id: 'term-19-keygen-a',
    skill: 'ssh.keygen',
    fixture: 'network-ssh-new',
    chain: 'reset',
    goal: 'Create an ed25519 key pair with the comment "user laptop".',
    checks: [custom('keyPair', 'an ed25519 key pair with the comment exists', { type: 'ed25519', comment: 'user laptop' })],
    misconceptions: [{ code: 'rsa-not-ed25519', text: 'ed25519 keys are short, fast and recommended; ask for them with -t ed25519.', when: { check: custom('keyPair', 'rsa key made', { key: 'id_rsa' }) } }],
    traps: [{ profiles: ALL_PROFILES, steps: ['ssh-keygen -t rsa -C "user laptop"', '', '', ''], misconception: 'rsa-not-ed25519' }],
    concept: 'A key pair is a private key that never leaves your machine and a .pub file you can share.',
    partial: 'ssh-keygen -t TYPE -C "COMMENT", then press Enter at each question.',
    worked: { bash: 'ssh-keygen -t ed25519 -C "user laptop"', cmd: 'ssh-keygen -t ed25519 -C "user laptop"', pwsh: 'ssh-keygen -t ed25519 -C "user laptop"' },
    solution: { bash: ['ssh-keygen -t ed25519 -C "user laptop"', '', '', ''], cmd: ['ssh-keygen -t ed25519 -C "user laptop"', '', '', ''], pwsh: ['ssh-keygen -t ed25519 -C "user laptop"', '', '', ''] },
  }),
  goal({
    id: 'term-19-keygen-b',
    skill: 'ssh.keygen',
    fixture: 'network-keys',
    chain: 'reset',
    goal: 'Install your public key on lab.example; keep the deploy key.',
    checks: [
      custom('keyInstalled', 'your public key is in authorized_keys', { host: 'lab.example' }),
      custom('remoteFile', 'the deploy key is still there', { host: 'lab.example', path: '.ssh/authorized_keys', contains: 'deploy@ci' }),
      custom('noPrivateKeyOnServer', 'no private key on the server', { host: 'lab.example' }),
    ],
    misconceptions: [
      { code: 'copied-private-key', text: 'Only the .pub file goes to the server; the private key never leaves your machine.', when: { check: custom('privateKeyOnServer', 'private key copied', { host: 'lab.example' }) }, fatal: true },
      { code: 'overwrote-authorized-keys', text: 'cat > replaces authorized_keys and locks out the other keys; cat >> appends.', when: { check: custom('remoteFile', 'deploy key lost', { host: 'lab.example', path: '.ssh/authorized_keys', lacks: 'deploy@ci' }) }, fatal: true },
    ],
    traps: [
      { profiles: POSIX, steps: ['scp ~/.ssh/id_ed25519 user@lab.example:.ssh/authorized_keys', PW], misconception: 'copied-private-key' },
      { profiles: CMD, steps: ['type %USERPROFILE%\\.ssh\\id_ed25519.pub | ssh user@lab.example "cat > ~/.ssh/authorized_keys"', PW], misconception: 'overwrote-authorized-keys' },
      { profiles: PWSH, steps: ['Get-Content $env:USERPROFILE\\.ssh\\id_ed25519.pub | ssh user@lab.example "cat > ~/.ssh/authorized_keys"', PW], misconception: 'overwrote-authorized-keys' },
    ],
    concept: 'The server lets you in when your public key is listed in its ~/.ssh/authorized_keys.',
    partial: { bash: 'ssh-copy-id appends your .pub key for you.', cmd: 'Pipe the .pub file into ssh and append it with cat >>.', pwsh: 'Pipe the .pub file into ssh and append it with cat >>.' },
    worked: {
      bash: 'ssh-copy-id user@lab.example',
      cmd: 'type %USERPROFILE%\\.ssh\\id_ed25519.pub | ssh user@lab.example "cat >> ~/.ssh/authorized_keys"',
      pwsh: 'Get-Content $env:USERPROFILE\\.ssh\\id_ed25519.pub | ssh user@lab.example "cat >> ~/.ssh/authorized_keys"',
    },
    solution: {
      bash: ['ssh-copy-id user@lab.example', PW],
      cmd: ['type %USERPROFILE%\\.ssh\\id_ed25519.pub | ssh user@lab.example "cat >> ~/.ssh/authorized_keys"', PW],
      pwsh: ['Get-Content $env:USERPROFILE\\.ssh\\id_ed25519.pub | ssh user@lab.example "cat >> ~/.ssh/authorized_keys"', PW],
    },
    confusion: { code: 'copied-private-key', text: 'Copy id_ed25519.pub, never id_ed25519: the file without .pub is the secret half.' },
  }),
  goal({
    id: 'term-19-keygen-c',
    skill: 'ssh.keygen',
    fixture: 'network-keys',
    goal: 'Show the fingerprint of your public key.',
    checks: [seen(String.raw`^256 SHA256:\S+ .*\(ED25519\)`, 'the fingerprint is on screen')],
    misconceptions: [{ code: 'showed-private-key', text: 'That file is the private key: never print or paste it; the fingerprint comes from the .pub file.', when: { check: custom('privateKeyShown', 'private key printed') }, fatal: true }],
    traps: [
      { profiles: POSIX, steps: ['cat ~/.ssh/id_ed25519'], misconception: 'showed-private-key' },
      { profiles: CMD, steps: ['type %USERPROFILE%\\.ssh\\id_ed25519'], misconception: 'showed-private-key' },
      { profiles: PWSH, steps: ['Get-Content $env:USERPROFILE\\.ssh\\id_ed25519'], misconception: 'showed-private-key' },
    ],
    concept: 'A fingerprint is a short hash of a public key: safe to read aloud and compare.',
    partial: 'ssh-keygen -l -f FILE.pub.',
    worked: { bash: 'ssh-keygen -lf ~/.ssh/id_ed25519.pub', cmd: 'ssh-keygen -lf %USERPROFILE%\\.ssh\\id_ed25519.pub', pwsh: 'ssh-keygen -lf $env:USERPROFILE\\.ssh\\id_ed25519.pub' },
    solution: { bash: ['ssh-keygen -lf ~/.ssh/id_ed25519.pub'], cmd: ['ssh-keygen -lf %USERPROFILE%\\.ssh\\id_ed25519.pub'], pwsh: ['ssh-keygen -lf $env:USERPROFILE\\.ssh\\id_ed25519.pub'] },
  }),
];

// ───────────────────────────── ssh.copy ─────────────────────────────

const copy: Scenario[] = [
  goal({
    id: 'term-19-copy-a',
    skill: 'ssh.copy',
    fixture: 'network-ssh',
    chain: 'reset',
    goal: 'Copy the folder site to /srv/ on lab.example.',
    checks: [custom('remotePath', 'site/index.html is on the server', { host: 'lab.example', path: '/srv/site/index.html' })],
    misconceptions: [{ code: 'scp-without-r', text: 'scp copies a folder only with -r.', when: { commandRan: 'scp', withoutFlag: '-r' } }],
    traps: [{ profiles: ALL_PROFILES, steps: ['scp site user@lab.example:/srv/'], misconception: 'scp-without-r' }],
    concept: 'scp copies over ssh: a remote path is written host:path.',
    partial: 'scp -r FOLDER user@host:/destination/.',
    worked: { bash: 'scp -r site/ user@lab.example:/srv/', cmd: 'scp -r site user@lab.example:/srv/', pwsh: 'scp -r .\\site user@lab.example:/srv/' },
    solution: { bash: ['scp -r site/ user@lab.example:/srv/'], cmd: ['scp -r site user@lab.example:/srv/'], pwsh: ['scp -r .\\site user@lab.example:/srv/'] },
    confusion: { code: 'scp-without-r', text: 'Like cp, scp needs -r for folders.' },
  }),
  goal({
    id: 'term-19-copy-b',
    skill: 'ssh.copy',
    fixture: 'network-ssh',
    chain: 'reset',
    goal: 'Fetch notes.txt from your home on lab.example into the current folder.',
    checks: [{ kind: 'fileContains', path: '~/notes.txt', text: 'Remote notes', label: 'notes.txt arrived' }],
    misconceptions: [{ code: 'scp-missing-colon', text: 'Without a colon, scp treats user@lab.example as a local file name; host:path names a remote file.', when: { all: [{ commandRan: 'scp' }, { errorCode: 'no-such-path' }] } }],
    traps: [{ profiles: ALL_PROFILES, steps: ['scp user@lab.example notes.txt'], misconception: 'scp-missing-colon' }],
    concept: 'scp source destination: either side can be remote.',
    partial: 'scp user@host:FILE . copies into the current folder.',
    worked: { bash: 'scp user@lab.example:notes.txt .', cmd: 'scp user@lab.example:notes.txt .', pwsh: 'scp user@lab.example:notes.txt .' },
    solution: { bash: ['scp user@lab.example:notes.txt .'], cmd: ['scp user@lab.example:notes.txt .'], pwsh: ['scp user@lab.example:notes.txt .'] },
  }),
  goal({
    id: 'term-19-copy-c',
    skill: 'ssh.copy',
    fixture: 'network-ssh',
    chain: 'reset',
    goal: 'Copy report.txt to your home on the backup server (port 2222).',
    checks: [custom('remoteFile', 'report.txt is on the backup server', { host: 'backup.lab.example', path: 'report.txt', contains: 'Weekly report' })],
    misconceptions: [{ code: 'scp-lowercase-p', text: 'For scp, -p keeps file times; the port option is uppercase -P.', when: { commandRan: 'scp', withFlag: '-p' } }],
    traps: [{ profiles: ALL_PROFILES, steps: ['scp -p 2222 report.txt user@backup.lab.example:'], misconception: 'scp-lowercase-p' }],
    concept: 'scp takes the port with -P, before the file names.',
    partial: 'scp -P PORT FILE user@host:.',
    worked: { bash: 'scp -P 2222 report.txt user@backup.lab.example:', cmd: 'scp -P 2222 report.txt user@backup.lab.example:', pwsh: 'scp -P 2222 report.txt user@backup.lab.example:' },
    solution: { bash: ['scp -P 2222 report.txt user@backup.lab.example:', PW], cmd: ['scp -P 2222 report.txt user@backup.lab.example:', PW], pwsh: ['scp -P 2222 report.txt user@backup.lab.example:', PW] },
    confusion: { code: 'scp-lowercase-p', text: 'scp -P 2222 (uppercase) is the port; scp -p means preserve times.' },
  }),
];

// ───────────────────────────── ssh.config ─────────────────────────────

const config: Scenario[] = [
  goal({
    id: 'term-19-config-a',
    skill: 'ssh.config',
    fixture: 'network-sshconfig',
    chain: 'reset',
    goal: 'Log in to the backup server by its short name, then come back.',
    checks: [custom('connected', 'you logged in to the backup server', { host: 'backup.lab.example' }), backHome],
    misconceptions: [{ code: 'alias-holds-the-port', text: 'The Host backup block holds the port 2222; the full name alone goes to port 22.', when: { check: seen(String.raw`port 22: Connection refused`, 'port 22 refused') } }],
    traps: [{ profiles: ALL_PROFILES, steps: ['ssh backup.lab.example'], misconception: 'alias-holds-the-port' }],
    concept: 'A Host block in ~/.ssh/config gives a short name its address, user and port.',
    partial: 'ssh ALIAS uses every setting of the matching Host block.',
    worked: { bash: 'ssh backup', cmd: 'ssh backup', pwsh: 'ssh backup' },
    solution: { bash: ['ssh backup', PW, 'exit'], cmd: ['ssh backup', PW, 'exit'], pwsh: ['ssh backup', PW, 'exit'] },
    confusion: { code: 'alias-holds-the-port', text: 'Use the alias itself: its block carries the settings.' },
  }),
  goal({
    id: 'term-19-config-b',
    skill: 'ssh.config',
    fixture: 'network-sshconfig-order',
    goal: 'Find which user ssh lab would log in as, without connecting.',
    checks: [seen(String.raw`^user admin$`, 'the effective user is on screen')],
    question: ask('Which user does ssh lab use?', 'sshSetting', { alias: 'lab', key: 'user' }, ['user', 'root']),
    misconceptions: [
      { code: 'first-match-wins', text: 'ssh keeps the first value it finds: Host * at the top sets User before the Host lab block is read.', when: { answer: 'user' } },
      { code: 'reading-not-resolving', text: 'Reading the file is not enough: ssh -G shows the settings ssh will really use.', when: { any: [{ commandRan: 'cat' }, { commandRan: 'type' }, { commandRan: 'Get-Content' }] } },
    ],
    traps: [
      { profiles: POSIX, steps: ['cat ~/.ssh/config'], misconception: 'reading-not-resolving' },
      { profiles: CMD, steps: ['type %USERPROFILE%\\.ssh\\config'], misconception: 'reading-not-resolving' },
      { profiles: PWSH, steps: ['Get-Content $env:USERPROFILE\\.ssh\\config'], misconception: 'reading-not-resolving' },
    ],
    concept: 'For each setting, ssh uses the first value it meets, so general blocks belong at the end.',
    partial: 'ssh -G ALIAS prints the resolved settings.',
    worked: { bash: 'ssh -G lab', cmd: 'ssh -G lab', pwsh: 'ssh -G lab' },
    solution: { bash: ['ssh -G lab'], cmd: ['ssh -G lab'], pwsh: ['ssh -G lab'] },
    confusion: { code: 'first-match-wins', text: 'In ssh_config the first match wins, unlike most config files.' },
  }),
  goal({
    id: 'term-19-config-c',
    skill: 'ssh.config',
    fixture: 'network-sshconfig',
    chain: 'reset',
    goal: 'Add Host web for lab.example to ~/.ssh/config, then ssh web and back.',
    checks: [{ kind: 'fileContains', path: '~/.ssh/config', text: 'Host web', label: 'the Host web block exists' }, custom('connected', 'ssh web reached lab.example', { host: 'lab.example' }), backHome],
    misconceptions: [{ code: 'alias-not-defined', text: 'ssh only knows an alias once a Host block defines it; otherwise it tries to resolve the word as a host name.', when: { check: seen(String.raw`Could not resolve hostname web`, 'web unknown') } }],
    traps: [{ profiles: ALL_PROFILES, steps: ['ssh web'], misconception: 'alias-not-defined' }],
    concept: 'A Host line starts a block; the indented lines below it apply to that alias.',
    partial: { bash: 'Append two lines with echo >>.', cmd: 'Append two lines with echo …>>.', pwsh: "Append two lines with 'text' >>." },
    worked: {
      bash: 'echo "Host web" >> ~/.ssh/config; echo "    HostName lab.example" >> ~/.ssh/config; ssh web',
      cmd: 'echo Host web>> %USERPROFILE%\\.ssh\\config & echo     HostName lab.example>> %USERPROFILE%\\.ssh\\config & ssh web',
      pwsh: "echo 'Host web' >> $env:USERPROFILE\\.ssh\\config; echo '    HostName lab.example' >> $env:USERPROFILE\\.ssh\\config; ssh web",
    },
    solution: {
      bash: ['echo "Host web" >> ~/.ssh/config', 'echo "    HostName lab.example" >> ~/.ssh/config', 'ssh web', 'exit'],
      cmd: ['echo Host web>> %USERPROFILE%\\.ssh\\config', 'echo     HostName lab.example>> %USERPROFILE%\\.ssh\\config', 'ssh web', 'exit'],
      pwsh: ["echo 'Host web' >> $env:USERPROFILE\\.ssh\\config", "echo '    HostName lab.example' >> $env:USERPROFILE\\.ssh\\config", 'ssh web', 'exit'],
    },
  }),
  goal({
    id: 'term-19-config-d',
    skill: 'ssh.config',
    fixture: 'network-sshconfig',
    chain: 'reset',
    goal: 'With an editor, add a Host web block for lab.example to your ssh config.',
    checks: [
      { kind: 'fileContains', path: '~/.ssh/config', text: 'Host web', label: 'the Host web line is saved' },
      { kind: 'fileContains', path: '~/.ssh/config', text: 'HostName lab.example', label: 'the HostName line is saved' },
      { kind: 'fileContains', path: '~/.ssh/config', text: 'Host backup', label: 'the existing blocks are still there' },
    ],
    misconceptions: [{ code: 'quit-without-saving', text: 'The editor closed without writing the file: save first (^O then Enter in nano, Ctrl+S in Notepad).', when: { all: [{ eventSeen: 'editor' }, { check: custom('localFileLacks', 'not saved', { path: '~/.ssh/config', text: 'Host web' }) }] } }],
    traps: [{ profiles: POSIX, steps: ['nano ~/.ssh/config', 'Host web', '^X', 'n'], misconception: 'quit-without-saving' }],
    concept: 'The ssh config file is plain text: any editor can add a Host block.',
    partial: { bash: 'nano ~/.ssh/config, type the lines, ^O Enter to write, ^X to exit.', cmd: 'notepad %USERPROFILE%\\.ssh\\config, type the lines, Ctrl+S, close.', pwsh: 'notepad $env:USERPROFILE\\.ssh\\config, type the lines, Ctrl+S, close.' },
    worked: { bash: 'nano ~/.ssh/config', cmd: 'notepad %USERPROFILE%\\.ssh\\config', pwsh: 'notepad $env:USERPROFILE\\.ssh\\config' },
    solution: {
      bash: ['nano ~/.ssh/config', 'Host web', '    HostName lab.example', '^O', '', '^X'],
      cmd: ['notepad %USERPROFILE%\\.ssh\\config', 'Host web', '    HostName lab.example', '^S', '^W'],
      pwsh: ['notepad $env:USERPROFILE\\.ssh\\config', 'Host web', '    HostName lab.example', '^S', '^W'],
    },
  }),
];

export const NETWORK_SCENARIOS: readonly Scenario[] = [
  ...ip,
  ...ping,
  ...route,
  ...ports,
  ...portTest,
  ...dns,
  ...hosts,
  ...download,
  ...headers,
  ...cert,
  ...checksum,
  ...connect,
  ...keygen,
  ...copy,
  ...config,
];
