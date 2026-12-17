/**
 * Tiny hash router. Hash routes work on any static host (GitHub Pages project subpaths included)
 * and never contain free text: only public catalog IDs.
 */
import { useEffect, useState } from 'react';
import type { DestinationId, DesktopProfileId, ShellProfileId, TrackId } from '@/engine/shared/types';
import { DESKTOP_PROFILES, SHELL_PROFILES, TRACKS } from '@/engine/shared/types';

export type Route =
  | { kind: 'home' }
  | { kind: 'terminal'; profile?: ShellProfileId; lessonId?: string }
  | { kind: 'input'; device: 'keyboard' | 'trackpad'; profile?: DesktopProfileId; lessonId?: string }
  | { kind: 'code'; lang?: 'python' | 'sql'; kata?: string }
  | { kind: 'infra'; view?: 'rack' | 'network' | 'virtualization' | 'services' | 'evidence' | 'mission'; id?: string; kata?: string }
  | { kind: 'soc'; caseId?: string; activity?: 'discover' | 'investigate' | 'decide' | 'handover'; kata?: string }
  | { kind: 'skill'; skillId: string; profile?: string }
  | { kind: 'review' }
  | { kind: 'essentials' }
  | { kind: 'map' }
  | { kind: 'progress' }
  | { kind: 'mission' }
  | { kind: 'dex'; track?: TrackId }
  | { kind: 'notfound'; path: string };

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function segs(path: string): string[] {
  return path
    .split('/')
    .filter(Boolean)
    .map(decodeURIComponent)
    .filter((s) => SAFE_SEGMENT.test(s));
}

function isShellProfile(s: string | undefined): s is ShellProfileId {
  return !!s && (SHELL_PROFILES as readonly string[]).includes(s);
}
function isDesktopProfile(s: string | undefined): s is DesktopProfileId {
  return !!s && (DESKTOP_PROFILES as readonly string[]).includes(s);
}

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '') || '/';
  const s = segs(path);
  const [a, b, c, d] = s;
  if (!a) return { kind: 'home' };
  switch (a) {
    case 'terminal': {
      const r: Route = { kind: 'terminal' };
      if (isShellProfile(b)) r.profile = b;
      const lessonId = c === 'lesson' ? d : undefined;
      if (lessonId) r.lessonId = lessonId;
      return r;
    }
    case 'input': {
      const device = b === 'trackpad' ? 'trackpad' : 'keyboard';
      const r: Route = { kind: 'input', device };
      if (isDesktopProfile(c)) r.profile = c;
      if (d) r.lessonId = d;
      return r;
    }
    case 'code': {
      const r: Route = { kind: 'code' };
      if (b === 'python' || b === 'sql') r.lang = b;
      if (c === 'kata' && d && SAFE_SEGMENT.test(d)) r.kata = d;
      return r;
    }
    case 'infra': {
      const views = ['rack', 'network', 'virtualization', 'services', 'evidence', 'mission'] as const;
      const r: Route = { kind: 'infra' };
      if (b === 'kata') {
        if (c && SAFE_SEGMENT.test(c)) r.kata = c;
        return r;
      }
      if (b && (views as readonly string[]).includes(b)) r.view = b as (typeof views)[number];
      if (c) r.id = c;
      return r;
    }
    case 'soc': {
      const acts = ['discover', 'investigate', 'decide', 'handover'] as const;
      const r: Route = { kind: 'soc' };
      if (b === 'kata') {
        if (c && SAFE_SEGMENT.test(c)) r.kata = c;
        return r;
      }
      if (b) r.caseId = b;
      if (c && (acts as readonly string[]).includes(c)) r.activity = c as (typeof acts)[number];
      return r;
    }
    case 'skill':
      if (!b) return { kind: 'notfound', path };
      return c ? { kind: 'skill', skillId: b, profile: c } : { kind: 'skill', skillId: b };
    case 'review':
      return { kind: 'review' };
    case 'essentials':
      return { kind: 'essentials' };
    case 'map':
      return { kind: 'map' };
    case 'progress':
      return { kind: 'progress' };
    case 'mission':
      return { kind: 'mission' };
    case 'dex': {
      const r: Route = { kind: 'dex' };
      if (b && (TRACKS as readonly string[]).includes(b)) r.track = b as TrackId;
      return r;
    }
    default:
      return { kind: 'notfound', path };
  }
}

export function routeToPath(r: Route): string {
  switch (r.kind) {
    case 'home':
      return '/';
    case 'terminal':
      return '/terminal' + (r.profile ? `/${r.profile}` : '') + (r.lessonId ? `/lesson/${r.lessonId}` : '');
    case 'input':
      return `/input/${r.device}` + (r.profile ? `/${r.profile}` : '') + (r.lessonId ? `/${r.lessonId}` : '');
    case 'code':
      return '/code' + (r.lang ? `/${r.lang}` : '') + (r.lang && r.kata ? `/kata/${r.kata}` : '');
    case 'infra':
      if (r.kata) return `/infra/kata/${r.kata}`;
      return '/infra' + (r.view ? `/${r.view}` : '') + (r.id ? `/${r.id}` : '');
    case 'soc':
      if (r.kata) return `/soc/kata/${r.kata}`;
      return '/soc' + (r.caseId ? `/${r.caseId}` : '') + (r.activity ? `/${r.activity}` : '');
    case 'skill':
      return `/skill/${r.skillId}` + (r.profile ? `/${r.profile}` : '');
    case 'review':
      return '/review';
    case 'essentials':
      return '/essentials';
    case 'map':
      return '/map';
    case 'progress':
      return '/progress';
    case 'mission':
      return '/mission';
    case 'dex':
      return r.track ? `/dex/${r.track}` : '/dex';
    case 'notfound':
      return r.path;
  }
}

export function href(r: Route): string {
  return '#' + routeToPath(r);
}

export function navigate(r: Route, opts?: { replace?: boolean }): void {
  const h = href(r);
  if (opts?.replace) window.history.replaceState(null, '', h);
  else window.location.hash = h;
  if (opts?.replace) window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function destinationOfRoute(r: Route): DestinationId | null {
  switch (r.kind) {
    case 'terminal':
      return 'terminal';
    case 'input':
      return 'input';
    case 'code':
      return 'code';
    case 'infra':
      return 'infra';
    case 'soc':
      return 'soc';
    default:
      return null;
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
