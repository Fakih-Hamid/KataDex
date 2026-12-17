/**
 * Docker containers, images and a minimal compose-file reader. Container ids are deterministic
 * (SHA-256 of the name and image, 12 hex digits shown).
 */
import { sha256 } from '../sha256.ts';
import type { Container, ContainerImage, ContainerSlice, Volume } from './types.ts';

export function findContainer(slice: ContainerSlice, ref: string): Container | undefined {
  return slice.containers.find((c) => c.name === ref || (ref.length >= 3 && c.id.startsWith(ref)));
}

export function findImage(slice: ContainerSlice, ref: string): ContainerImage | undefined {
  const [repo, tag = 'latest'] = ref.split(':');
  return slice.images.find((i) => i.repository === repo && i.tag === tag) ?? slice.images.find((i) => i.id.startsWith(ref));
}

export function containerId(name: string, image: string): string {
  return sha256(`container ${name} ${image}`).slice(0, 64);
}

export function setContainerStatus(slice: ContainerSlice, ref: string, status: Container['status'], exitCode: number | null = null): ContainerSlice | undefined {
  const c = findContainer(slice, ref);
  if (!c) return undefined;
  return { ...slice, containers: slice.containers.map((x) => (x.id === c.id ? { ...x, status, exitCode } : x)) };
}

export function addContainer(slice: ContainerSlice, c: Omit<Container, 'id'> & { id?: string }): { slice: ContainerSlice; container: Container } {
  const container: Container = { ...c, id: c.id ?? containerId(c.name, c.image) };
  return { slice: { ...slice, containers: [...slice.containers.filter((x) => x.name !== c.name), container] }, container };
}

export function removeContainer(slice: ContainerSlice, ref: string): ContainerSlice | undefined {
  const c = findContainer(slice, ref);
  if (!c) return undefined;
  return { ...slice, containers: slice.containers.filter((x) => x.id !== c.id) };
}

/** `docker pull`: copy the image from the registry catalogue. */
export function pullImage(slice: ContainerSlice, ref: string): { slice: ContainerSlice; image: ContainerImage } | undefined {
  const [repo, tag = 'latest'] = ref.split(':');
  const image = slice.registry.find((i) => i.repository === repo && i.tag === tag);
  if (!image) return undefined;
  if (slice.images.some((i) => i.id === image.id)) return { slice, image };
  return { slice: { ...slice, images: [...slice.images, image] }, image };
}

export interface ComposeService {
  readonly name: string;
  readonly image: string;
  readonly ports: readonly string[];
  readonly environment: readonly string[];
  readonly dependsOn: readonly string[];
}

/**
 * Read the subset of compose YAML the fixtures use: `services:` → name → `image`, `ports` (list),
 * `environment` (list), `depends_on` (list). Anything else is ignored; malformed input yields [].
 */
export function parseCompose(text: string): ComposeService[] {
  const lines = text.split('\n');
  const services: { name: string; image: string; ports: string[]; environment: string[]; dependsOn: string[] }[] = [];
  let inServices = false;
  let current: (typeof services)[number] | undefined;
  let listKey: 'ports' | 'environment' | 'dependsOn' | null = null;
  for (const raw of lines) {
    const line = raw.replace(/\s+#.*$/, '');
    if (line.trim() === '') continue;
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();
    if (indent === 0) {
      inServices = trimmed === 'services:';
      current = undefined;
      continue;
    }
    if (!inServices) continue;
    if (indent === 2 && trimmed.endsWith(':')) {
      current = { name: trimmed.slice(0, -1), image: '', ports: [], environment: [], dependsOn: [] };
      services.push(current);
      listKey = null;
      continue;
    }
    if (!current) continue;
    const kv = /^([a-z_]+):\s*(.*)$/.exec(trimmed);
    if (indent === 4 && kv) {
      const key = kv[1];
      const value = (kv[2] ?? '').replace(/^["']|["']$/g, '');
      listKey = key === 'ports' ? 'ports' : key === 'environment' ? 'environment' : key === 'depends_on' ? 'dependsOn' : null;
      if (key === 'image') current.image = value;
      continue;
    }
    if (trimmed.startsWith('- ') && listKey) current[listKey].push(trimmed.slice(2).replace(/^["']|["']$/g, ''));
  }
  return services;
}

// ───────────────────────────── volumes (tools family) ─────────────────────────────

/**
 * Named volumes. `world/types.ts` has no field for them yet, so they live as an extra `volumes` key on
 * the containers slice (fixtures may set it; createWorld keeps unknown keys of a slice override).
 */
export type { Volume } from './types.ts';

export function volumesOf(slice: ContainerSlice): readonly Volume[] {
  return slice.volumes ?? [];
}

export function withVolumes(slice: ContainerSlice, volumes: readonly Volume[]): ContainerSlice {
  return { ...slice, volumes };
}

export interface ComposeServiceFull extends ComposeService {
  /** `build:` value when the image is built from a folder. */
  readonly build?: string;
  /** `name:path` or `./host:path` entries. */
  readonly volumes: readonly string[];
  readonly command?: string;
}

export interface ComposeFile {
  readonly services: readonly ComposeServiceFull[];
  /** Top-level named volumes. */
  readonly volumes: readonly string[];
}

/**
 * The compose subset the fixtures use: `services:` → name → `image`, `build`, `command`, `ports`,
 * `environment`, `depends_on`, `volumes` (lists), and top-level `volumes:` names. Anything else is ignored.
 */
export function parseComposeFile(text: string): ComposeFile {
  const services: { name: string; image: string; build?: string; command?: string; ports: string[]; environment: string[]; dependsOn: string[]; volumes: string[] }[] = [];
  const volumes: string[] = [];
  let section: 'services' | 'volumes' | null = null;
  let current: (typeof services)[number] | undefined;
  let listKey: 'ports' | 'environment' | 'dependsOn' | 'volumes' | null = null;
  const unquote = (v: string) => v.trim().replace(/^["']|["']$/g, '');
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').replace(/\r$/, '');
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();
    if (indent === 0) {
      section = trimmed === 'services:' ? 'services' : trimmed === 'volumes:' ? 'volumes' : null;
      current = undefined;
      continue;
    }
    if (section === 'volumes') {
      if (indent === 2 && trimmed.endsWith(':')) volumes.push(trimmed.slice(0, -1));
      continue;
    }
    if (section !== 'services') continue;
    if (indent === 2 && trimmed.endsWith(':')) {
      current = { name: trimmed.slice(0, -1), image: '', ports: [], environment: [], dependsOn: [], volumes: [] };
      services.push(current);
      listKey = null;
      continue;
    }
    if (!current) continue;
    const kv = /^([a-z_]+):\s*(.*)$/.exec(trimmed);
    if (indent === 4 && kv) {
      const key = kv[1];
      const value = unquote(kv[2] ?? '');
      listKey = key === 'ports' ? 'ports' : key === 'environment' ? 'environment' : key === 'depends_on' ? 'dependsOn' : key === 'volumes' ? 'volumes' : null;
      if (key === 'image') current.image = value;
      if (key === 'build') current.build = value;
      if (key === 'command') current.command = value;
      continue;
    }
    if (trimmed.startsWith('- ') && listKey) current[listKey].push(unquote(trimmed.slice(2)));
  }
  return { services, volumes };
}

/** Services in start order (dependencies first; ties keep file order). */
export function startOrder(services: readonly ComposeServiceFull[]): ComposeServiceFull[] {
  const out: ComposeServiceFull[] = [];
  const visit = (s: ComposeServiceFull, seen: Set<string>) => {
    if (out.includes(s) || seen.has(s.name)) return;
    seen.add(s.name);
    for (const d of s.dependsOn) {
      const dep = services.find((x) => x.name === d);
      if (dep) visit(dep, seen);
    }
    out.push(s);
  };
  for (const s of services) visit(s, new Set());
  return out;
}
