/**
 * The simulated machine around the shell, as typed, immutable slices of `TerminalState.world`.
 *
 * Every slice is always present (initialised from `world-defaults.ts` and the fixture's optional `world`
 * section), so a scenario that never touches processes still has a coherent process table.
 * All data is fictional: account `user`, host `lab`, domain `lab.example`, documentation IP ranges
 * (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, 2001:db8::/32). Helpers live next to this file,
 * one module per slice; they are pure functions that return new slices.
 */

// ───────────────────────────── Environment ─────────────────────────────

export interface ShellVar {
  readonly value: string;
  /** Exported to child processes (POSIX `export`). Always true for cmd and for PowerShell `$env:`. */
  readonly exported: boolean;
}

export interface ShellOptions {
  /** -e: a failing command ends the shell (the session closes at the prompt). */
  readonly errexit?: boolean;
  /** -u: expanding an unset variable is an error. */
  readonly nounset?: boolean;
  /** -o pipefail: a pipeline fails when any of its commands fails. */
  readonly pipefail?: boolean;
}

export interface EnvSlice {
  /** Shell + environment variables (POSIX), environment variables (cmd, PowerShell `$env:`). */
  readonly vars: Readonly<Record<string, ShellVar>>;
  /** PowerShell-only variables (`$name = 'x'`). Case-insensitive names. */
  readonly psVars: Readonly<Record<string, string>>;
  /** User aliases: POSIX `alias ll='ls -l'` (replacement text), PowerShell `Set-Alias` (command name). */
  readonly aliases: Readonly<Record<string, string>>;
  /** PowerShell functions defined at the prompt (`function ll { Get-ChildItem -Force @args }`): name → body. */
  readonly functions?: Readonly<Record<string, string>>;
  /** Windows user environment in the registry (`setx`, `[Environment]::SetEnvironmentVariable(...,'User')`). */
  readonly userPersisted: Readonly<Record<string, string>>;
  /** PowerShell `$LASTEXITCODE`: exit code of the last native program, null until one ran. */
  readonly lastExitCode: number | null;
  /** bash/zsh options set at the prompt with `set -e`, `set -u`, `set -o pipefail` (absent: all off). */
  readonly options?: ShellOptions;
  /** Absolute path of the startup file a new session reads (`~/.bashrc`, `~/.zshrc`, `$PROFILE`), null for cmd. */
  readonly rcFile: string | null;
}

// ───────────────────────────── Identity ─────────────────────────────

export interface IdentitySlice {
  readonly user: string;
  readonly uid: number;
  readonly gid: number;
  /** Primary group first. */
  readonly groups: readonly string[];
  readonly host: string;
  /** Fully qualified host name. */
  readonly fqdn: string;
  /** The account may use sudo (member of `sudo` on Linux, `admin` on macOS). */
  readonly sudoAllowed: boolean;
  /** sudo timestamp: true after a password was accepted in this session (no second prompt). */
  readonly sudoCached: boolean;
  /** Windows: the console runs elevated (Administrator). */
  readonly elevated: boolean;
  /** Windows Developer Mode: symbolic links without elevation. */
  readonly developerMode: boolean;
}

// ───────────────────────────── Processes and jobs ─────────────────────────────

export type ProcState = 'R' | 'S' | 'T' | 'Z' | 'D' | 'I';

export interface Process {
  readonly pid: number;
  readonly ppid: number;
  readonly user: string;
  /** Short name (comm), e.g. `nginx`. */
  readonly name: string;
  /** Full command line. */
  readonly command: string;
  readonly cpu: number;
  readonly mem: number;
  /** Resident memory in KiB. */
  readonly rssKb: number;
  readonly state: ProcState;
  /** Start time `HH:mm` (fictional). */
  readonly start: string;
  readonly tty: string;
  /** TERM is handled gracefully: the process removes `lockFile` and exits. */
  readonly handlesTerm: boolean;
  /** Absolute path of a lock/pid file the process holds (removed on TERM, left stale on KILL). */
  readonly lockFile?: string;
  /** Owning systemd unit or Windows service. */
  readonly unit?: string;
  /** Job id when the process belongs to this shell's job table. */
  readonly jobId?: number;
  /** Windows: the program has a top-level window, so taskkill without /f can ask it to close. */
  readonly window?: boolean;
}

export interface Job {
  readonly id: number;
  readonly pid: number;
  readonly command: string;
  readonly state: 'running' | 'stopped' | 'done' | 'terminated' | 'killed';
  /** The terminal already printed the job's completion line. */
  readonly reported: boolean;
  /** Started with nohup: survives the end of the session; output goes to nohup.out. */
  readonly nohup: boolean;
}

export interface ProcSlice {
  readonly processes: readonly Process[];
  readonly jobs: readonly Job[];
  /** Next pid handed out (deterministic, increases by one). */
  readonly nextPid: number;
  /** Pid of a long-running foreground program, null when the shell is at its prompt. */
  readonly foreground: number | null;
  /** The shell's own pid (`$$`). */
  readonly shellPid: number;
  /** Pid of the most recent background job (`$!`), null before the first. */
  readonly lastBackgroundPid: number | null;
}

// ───────────────────────────── Services and logs ─────────────────────────────

export interface ServiceUnit {
  /** e.g. `nginx.service`. */
  readonly name: string;
  readonly description: string;
  readonly active: 'active' | 'inactive' | 'failed' | 'activating';
  readonly sub: 'running' | 'dead' | 'exited' | 'failed';
  readonly enabled: 'enabled' | 'disabled' | 'static' | 'masked';
  readonly mainPid: number | null;
  /** Executable started by the unit, e.g. `/usr/sbin/nginx -g daemon off;`. */
  readonly exec: string;
  /** `YYYY-MM-DD HH:mm:ss` of the last state change (fictional). */
  readonly since: string;
  readonly memoryMb?: number;
  /** Path of the unit file. */
  readonly unitFile: string;
}

export interface JournalEntry {
  /** `YYYY-MM-DD HH:mm:ss`. */
  readonly time: string;
  readonly host: string;
  /** Unit (`nginx.service`) or program name. */
  readonly unit: string;
  readonly ident: string;
  readonly pid: number | null;
  /** syslog priority 0 (emerg) … 7 (debug). */
  readonly priority: number;
  readonly message: string;
}

export interface WinService {
  readonly name: string;
  readonly displayName: string;
  readonly status: 'Running' | 'Stopped' | 'Paused' | 'StartPending' | 'StopPending';
  readonly startType: 'Automatic' | 'Manual' | 'Disabled';
  readonly pid: number | null;
}

export interface EventLogEntry {
  readonly index: number;
  readonly time: string;
  readonly log: 'System' | 'Application' | 'Security';
  readonly level: 'Information' | 'Warning' | 'Error' | 'Critical';
  readonly source: string;
  readonly eventId: number;
  readonly message: string;
}

export interface ServiceSlice {
  /** systemd units (Linux) / launchd jobs are not modelled separately: macOS answers use the same list. */
  readonly units: readonly ServiceUnit[];
  readonly journal: readonly JournalEntry[];
  readonly winServices: readonly WinService[];
  readonly eventLog: readonly EventLogEntry[];
}

// ───────────────────────────── Disk and system ─────────────────────────────

export interface Filesystem {
  readonly source: string;
  readonly fstype: string;
  readonly mount: string;
  /** Sizes in KiB (1K-blocks, as `df` prints them). */
  readonly sizeKb: number;
  readonly usedKb: number;
  /** Add the byte size of the session's VFS files under this mount to `usedKb`. */
  readonly includeVfs: boolean;
  /** Windows drive letter for this volume, when it is one. */
  readonly drive?: string;
  readonly label?: string;
}

export interface MemoryInfo {
  /** KiB, as /proc/meminfo reports. */
  readonly totalKb: number;
  readonly usedKb: number;
  readonly freeKb: number;
  readonly sharedKb: number;
  readonly buffCacheKb: number;
  readonly availableKb: number;
  readonly swapTotalKb: number;
  readonly swapUsedKb: number;
}

export interface OsInfo {
  readonly kernelName: string;
  readonly kernelRelease: string;
  readonly machine: string;
  readonly prettyName: string;
  readonly version: string;
  /** Windows build number, macOS build version. */
  readonly build: string;
}

export interface SystemSlice {
  /** The simulation's "now": fixed and fictional. `YYYY-MM-DD` and `HH:mm:ss`. */
  readonly now: { readonly date: string; readonly time: string };
  readonly bootTime: { readonly date: string; readonly time: string };
  readonly users: number;
  readonly loadAverage: readonly [number, number, number];
  readonly cpus: number;
  readonly cpuModel: string;
  readonly filesystems: readonly Filesystem[];
  readonly memory: MemoryInfo;
  readonly os: Readonly<Record<'linux' | 'macos' | 'windows', OsInfo>>;
}

// ───────────────────────────── Network ─────────────────────────────

export interface NetInterface {
  readonly name: string;
  /** Windows adapter alias, e.g. `Ethernet`. */
  readonly alias?: string;
  readonly mac: string;
  readonly mtu: number;
  readonly up: boolean;
  readonly ipv4: readonly { readonly address: string; readonly prefix: number }[];
  readonly ipv6: readonly { readonly address: string; readonly prefix: number }[];
  readonly loopback: boolean;
}

export interface Route {
  /** `default` or a CIDR, e.g. `192.0.2.0/24`. */
  readonly destination: string;
  readonly gateway: string | null;
  readonly iface: string;
  readonly metric: number;
}

export interface Socket {
  readonly proto: 'tcp' | 'udp';
  readonly localAddress: string;
  readonly localPort: number;
  readonly state: 'LISTEN' | 'ESTABLISHED' | 'UNCONN';
  readonly pid: number | null;
  readonly process: string | null;
}

export type DnsType = 'A' | 'AAAA' | 'MX' | 'CNAME' | 'TXT' | 'PTR' | 'NS';

export interface DnsRecord {
  readonly name: string;
  readonly type: DnsType;
  readonly value: string;
  readonly ttl: number;
  /** MX preference. */
  readonly priority?: number;
}

export interface NetHost {
  readonly name: string;
  readonly address: string;
  readonly reachable: boolean;
  /** Round-trip times in ms, used in order (cycled) by ping. */
  readonly latencies: readonly number[];
  /** Hops for traceroute, last one is the host itself when reachable. */
  readonly hops: readonly { readonly address: string; readonly name?: string; readonly ms: number | null }[];
  readonly openPorts: readonly number[];
}

export interface HttpEndpoint {
  /** Absolute URL, e.g. `https://lab.example/status`. */
  readonly url: string;
  readonly method?: 'GET' | 'HEAD' | 'POST';
  readonly status: number;
  readonly reason: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface TlsCertificate {
  readonly host: string;
  readonly subject: string;
  readonly issuer: string;
  /** `YYYY-MM-DD HH:mm:ss` UTC. */
  readonly notBefore: string;
  readonly notAfter: string;
  readonly serial: string;
  readonly sans: readonly string[];
  /** Obviously fake fingerprint. */
  readonly sha256Fingerprint: string;
}

export interface NetSlice {
  readonly interfaces: readonly NetInterface[];
  readonly routes: readonly Route[];
  readonly sockets: readonly Socket[];
  readonly dnsServer: string;
  readonly dns: readonly DnsRecord[];
  readonly hosts: readonly NetHost[];
  readonly http: readonly HttpEndpoint[];
  readonly certs: readonly TlsCertificate[];
}

// ───────────────────────────── Remote hosts ─────────────────────────────

export interface RemoteHostDef {
  /** Name used to connect, e.g. `lab.example`. */
  readonly name: string;
  readonly address: string;
  /** Short host name shown in the remote prompt. */
  readonly shortName: string;
  readonly user: string;
  /** Home-relative entries of the remote home (same format as fixtures). */
  readonly entries: Readonly<Record<string, string | null>>;
  readonly hostKeyType: 'ED25519';
  /** Obviously fake fingerprint, e.g. `SHA256:AAAAexampleHOSTKEYfingerprint`. */
  readonly hostKeyFingerprint: string;
}

/** What the local shell looked like before `ssh` switched to a remote host. */
export interface SavedContext {
  readonly host: string;
  readonly vfs: import('../types.ts').Vfs;
  readonly cwd: string;
  readonly prevCwd: string | null;
  readonly env: EnvSlice;
}

export interface RemoteSlice {
  readonly hosts: readonly RemoteHostDef[];
  /** VFS of each remote host once it has been visited (persisted between connections). */
  readonly vfsByHost: Readonly<Record<string, import('../types.ts').Vfs>>;
  /** Nested sessions, outermost first. Empty when the shell runs on the local machine. */
  readonly stack: readonly SavedContext[];
  /** Name of the host the shell currently runs on (`local` for the learner's machine). */
  readonly current: string;
}

// ───────────────────────────── Git ─────────────────────────────

/** Path (relative to the repository root, `/` separators) → file content. */
export type GitTree = Readonly<Record<string, string>>;

export interface GitCommit {
  readonly hash: string;
  readonly parents: readonly string[];
  readonly message: string;
  readonly author: string;
  /** `YYYY-MM-DD HH:mm:ss`. */
  readonly date: string;
  readonly tree: GitTree;
}

export interface GitRemote {
  readonly name: string;
  readonly url: string;
  readonly branches: Readonly<Record<string, string>>;
  readonly commits: Readonly<Record<string, GitCommit>>;
}

export interface GitStashEntry {
  readonly message: string;
  readonly base: string | null;
  readonly index: GitTree;
  readonly worktree: GitTree;
}

export interface GitRepo {
  /** Absolute path of the work tree in the owning host's VFS notation. */
  readonly root: string;
  /** Current branch name, or null when HEAD is detached. */
  readonly branch: string | null;
  /** Commit hash when detached. */
  readonly detachedAt: string | null;
  readonly branches: Readonly<Record<string, string>>;
  readonly commits: Readonly<Record<string, GitCommit>>;
  /** The staging area: full snapshot of what the next commit will contain. */
  readonly index: GitTree;
  readonly remotes: readonly GitRemote[];
  /** Local branch → `remote/branch` it tracks. */
  readonly upstream: Readonly<Record<string, string>>;
  readonly stash: readonly GitStashEntry[];
  readonly userName: string;
  readonly userEmail: string;
}

export interface GitSlice {
  readonly repos: readonly GitRepo[];
  /** Remote repositories reachable by URL (for `git clone`). */
  readonly servers: readonly GitRemote[];
}

// ───────────────────────────── Packages and containers ─────────────────────────────

export type PackageManager = 'apt' | 'brew' | 'winget' | 'pip' | 'npm';

export interface PackageInfo {
  readonly manager: PackageManager;
  readonly name: string;
  /** winget id, e.g. `Git.Git`. */
  readonly id?: string;
  readonly version: string;
  /** Newer version available from the repository, when any. */
  readonly latest?: string;
  readonly description: string;
  readonly installed: boolean;
  readonly sizeKb: number;
  readonly dependencies: readonly string[];
}

export interface PackageSlice {
  readonly catalog: readonly PackageInfo[];
  /** Index refreshed (`apt update`, `brew update`, `winget source update`). */
  readonly indexFresh: Readonly<Partial<Record<PackageManager, boolean>>>;
  /** Python virtual environments by absolute path, with their own pip packages. */
  readonly venvs: Readonly<Record<string, readonly PackageInfo[]>>;
  /** Absolute path of the active venv, null when none. */
  readonly activeVenv: string | null;
}

export interface Container {
  readonly id: string;
  readonly name: string;
  readonly image: string;
  readonly command: string;
  readonly status: 'running' | 'exited' | 'created' | 'paused';
  readonly exitCode: number | null;
  readonly created: string;
  /** e.g. `0.0.0.0:8080->80/tcp`. */
  readonly ports: readonly string[];
  readonly logs: readonly string[];
  /** Files inside the container (absolute paths), for `docker exec … cat`. */
  readonly files: Readonly<Record<string, string>>;
  /** Compose project that created it, if any. */
  readonly project?: string;
}

export interface ContainerImage {
  readonly repository: string;
  readonly tag: string;
  readonly id: string;
  readonly created: string;
  readonly sizeMb: number;
}

export interface ContainerSlice {
  readonly containers: readonly Container[];
  readonly images: readonly ContainerImage[];
  /** Images a `docker pull` can fetch (registry catalogue). */
  readonly registry: readonly ContainerImage[];
  /** Docker daemon reachable (false teaches "Cannot connect to the Docker daemon"). */
  readonly daemonRunning: boolean;
  /** Named volumes (`docker volume ls`, compose `volumes:`). */
  readonly volumes?: readonly Volume[];
}

export interface Volume {
  readonly name: string;
  readonly driver: 'local';
  /** Compose project that created it, if any. */
  readonly project?: string;
}

// ───────────────────────────── The whole world ─────────────────────────────

export interface World {
  readonly env: EnvSlice;
  readonly identity: IdentitySlice;
  readonly procs: ProcSlice;
  readonly services: ServiceSlice;
  readonly system: SystemSlice;
  readonly net: NetSlice;
  readonly remote: RemoteSlice;
  readonly git: GitSlice;
  readonly packages: PackageSlice;
  readonly containers: ContainerSlice;
}

export type WorldSliceName = keyof World;
