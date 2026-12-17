import { describe, expect, it } from 'vitest';
import { buildFixtureVfs, homeRelative } from './fixtures.ts';
import { canonicalize, lookup, mkdir, parentPath, pathEquals, resolvePath, splitPath, writeFile } from './vfs.ts';

describe('virtual filesystem · paths', () => {
  const linux = buildFixtureVfs('linux-bash', 'home-variant');
  const mac = buildFixtureVfs('macos-zsh', 'home-basic');
  const win = buildFixtureVfs('windows-cmd', 'home-variant');

  it('resolves dot and double-dot segments and repeated slashes', () => {
    expect(resolvePath(linux, '/home/user/Documents', '..')).toEqual({ ok: true, path: '/home/user' });
    expect(resolvePath(linux, '/home/user/Documents', './../Photos/.')).toEqual({ ok: true, path: '/home/user/Photos' });
    expect(resolvePath(linux, '/home/user', 'Documents//notes.txt')).toEqual({ ok: true, path: '/home/user/Documents/notes.txt' });
    expect(resolvePath(linux, '/', '..')).toEqual({ ok: true, path: '/' });
    expect(resolvePath(linux, '/home/user', '/etc/../home')).toEqual({ ok: true, path: '/home' });
  });

  it('expands ~ only when asked', () => {
    expect(resolvePath(linux, '/home/user/Photos', '~/Documents', { tilde: true })).toEqual({ ok: true, path: '/home/user/Documents' });
    expect(resolvePath(linux, '/home/user/Photos', '~', { tilde: true })).toEqual({ ok: true, path: '/home/user' });
    expect(resolvePath(linux, '/home/user/Photos', '~')).toEqual({ ok: true, path: '/home/user/Photos/~' });
  });

  it('accepts both Windows separators and the C: drive', () => {
    expect(resolvePath(win, 'C:\\Users\\user', '..\\user/Documents')).toEqual({ ok: true, path: 'C:\\Users\\user\\Documents' });
    expect(resolvePath(win, 'C:\\Users\\user', 'C:/Users/user/Photos')).toEqual({ ok: true, path: 'C:\\Users\\user\\Photos' });
    expect(resolvePath(win, 'C:\\Users\\user', '\\')).toEqual({ ok: true, path: 'C:\\' });
    expect(resolvePath(win, 'C:\\Users\\user', 'c:\\')).toEqual({ ok: true, path: 'C:\\' });
    expect(resolvePath(win, 'C:\\Users\\user', 'D:\\x')).toEqual({ ok: false, reason: 'unknown-drive', drive: 'D' });
    expect(splitPath('C:folder', 'windows')).toEqual({ absolute: false, drive: 'C', segments: ['folder'] });
  });

  it('is case-sensitive on Linux and case-insensitive on macOS and Windows, preserving display case', () => {
    expect(lookup(linux, '/home/user/documents')).toBeUndefined();
    expect(lookup(linux, '/home/user/Documents')?.node.name).toBe('Documents');
    expect(lookup(mac, '/Users/user/documents')?.canonicalPath).toBe('/Users/user/Documents');
    expect(canonicalize(win, 'c:\\users\\USER\\my notes')).toBe('C:\\Users\\user\\My notes');
    expect(pathEquals(win, 'C:\\Users\\user\\PHOTOS', 'C:\\Users\\user\\Photos')).toBe(true);
    expect(pathEquals(linux, '/home/user/PHOTOS', '/home/user/Photos')).toBe(false);
  });

  it('builds the fixture homes', () => {
    expect(lookup(linux, '/home/user/Reports/app.log')?.node.kind).toBe('file');
    expect(lookup(linux, '/home/user/My notes/todo.txt')?.node.kind).toBe('file');
    expect(lookup(linux, '/home/user/Archive')?.node.kind).toBe('dir');
    expect(lookup(mac, '/Users/user/Photos/lac.jpg')?.node.kind).toBe('file');
    expect(lookup(mac, '/Users/user/Reports')).toBeUndefined();
    expect(homeRelative('windows-pwsh', '~/My notes')).toBe('C:\\Users\\user\\My notes');
    expect(homeRelative('macos-zsh', '~')).toBe('/Users/user');
  });

  it('mutates immutably', () => {
    const made = mkdir(linux, '/home/user/Archive/2025');
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(lookup(made.vfs, '/home/user/Archive/2025')?.node.kind).toBe('dir');
    expect(lookup(linux, '/home/user/Archive/2025')).toBeUndefined();
    expect(mkdir(linux, '/home/user/Documents')).toEqual({ ok: false, error: 'exists' });
    expect(mkdir(linux, '/home/user/Missing/x')).toEqual({ ok: false, error: 'no-parent' });
    expect(writeFile(linux, '/home/user/Documents/notes.txt/x', '')).toEqual({ ok: false, error: 'parent-not-dir' });
    expect(parentPath('C:\\Users\\user', 'windows')).toBe('C:\\Users');
    expect(parentPath('C:\\', 'windows')).toBe('C:\\');
  });
});
