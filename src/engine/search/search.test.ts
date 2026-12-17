import { describe, expect, it } from 'vitest';
import { buildIndex } from './index.ts';
import { search, looksLikeSyntax, profileLabel } from './search.ts';
import { normalizeText, syntaxForm, tokenize, damerauLevenshtein } from './normalize.ts';
import { canonicalTokens } from './synonyms.ts';
import { FIXTURE_SKILLS } from './search.fixture.ts';
import { skill as skillSchema } from '../../content/schema.ts';

const index = buildIndex(FIXTURE_SKILLS);
const top = (q: string, opts?: Parameters<typeof search>[2]) => search(index, q, opts).results[0];

describe('normalize', () => {
  it('strips accents, lowercases, maps typographic apostrophes', () => {
    expect(normalizeText('Sélectionner le mot précédent')).toBe('selectionner le mot precedent');
    expect(normalizeText('retrouver la commande d’avant')).toBe("retrouver la commande d'avant");
    expect(normalizeText('  je   suis  OÙ ')).toBe('je suis ou');
  });
  it('syntaxForm keeps case and punctuation and compacts chords', () => {
    expect(syntaxForm('Get-Location')).toBe('Get-Location');
    expect(syntaxForm('cd ..')).toBe('cd ..');
    expect(syntaxForm('Option + Shift + ←')).toBe('Option+Shift+←');
    expect(syntaxForm('Ctrl+Shift+Left')).toBe('Ctrl+Shift+Left');
  });
  it('tokenizer keeps .., -1, /N and chords whole and splits apostrophes', () => {
    expect(tokenize('cd ..')).toEqual(['cd', '..']);
    expect(tokenize('ls -1')).toEqual(['ls', '-1']);
    expect(tokenize('dir /b')).toEqual(['dir', '/b']);
    expect(tokenize('Ctrl + Shift + Left')).toEqual(['Ctrl+Shift+Left']);
    expect(tokenize("la commande d'avant")).toEqual(['la', 'commande', 'd', 'avant']);
  });
  it('damerau-levenshtein handles transpositions', () => {
    expect(damerauLevenshtein('location', 'locaiton')).toBe(1);
    expect(damerauLevenshtein('get-locaton', 'get-location')).toBe(1);
    expect(damerauLevenshtein('abc', 'abc')).toBe(0);
  });
  it('synonyms fold bilingual words to one canonical token', () => {
    expect(canonicalTokens('go up one folder')).toEqual(canonicalTokens("remonter d'un dossier").slice(0, 1).concat(['one', '__folder']));
    expect(canonicalTokens('where am I')).toEqual(['__whereami']);
    expect(canonicalTokens('je suis où')).toEqual(['__whereami']);
  });
});

describe('fixture validity', () => {
  it('every fixture skill passes the content schema', () => {
    for (const s of FIXTURE_SKILLS) expect(skillSchema.safeParse(s).success, s.id).toBe(true);
  });
});

describe('required French queries', () => {
  it("remonter d'un dossier → parent directory", () => {
    const r = top("remonter d'un dossier", { profile: 'linux-bash' });
    expect(r?.skillId).toBe('terminal.nav.parent');
    expect(r?.matchKind).toBe('exact-intent');
    expect(r?.answer?.answer).toBe('cd ..');
  });
  it('je suis ou (no accent) → where am I on cmd.exe', () => {
    const r = top('je suis ou', { profile: 'windows-cmd' });
    expect(r?.skillId).toBe('terminal.nav.where');
    expect(r?.profileLabel).toBe('cmd.exe');
    expect(r?.answer?.answer).toBe('cd');
  });
  it('je suis où (accent) → where am I on PowerShell', () => {
    const r = top('je suis où', { profile: 'windows-pwsh' });
    expect(r?.skillId).toBe('terminal.nav.where');
    expect(r?.profileLabel).toBe('PowerShell 7');
    expect(r?.answer?.answer).toBe('Get-Location');
  });
  it("retrouver la commande d'avant → history recall", () => {
    expect(top("retrouver la commande d’avant")?.skillId).toBe('terminal.history.recall');
  });
  it('selectionner le mot precedent → word-back selection', () => {
    const r = top('selectionner le mot precedent', { profile: 'macos' });
    expect(r?.skillId).toBe('keyboard.select.word-back');
    expect(r?.answer?.answer).toBe('Option + Shift + ←');
  });
  it('voir toutes mes fenetres → window overview on Windows 11', () => {
    const r = top('voir toutes mes fenetres', { profile: 'windows11' });
    expect(r?.skillId).toBe('trackpad.windows.overview');
    expect(r?.profileLabel).toBe('Windows 11');
  });
  it('deux doigts ça fait quoi → two-finger disambiguation', () => {
    const r = top('deux doigts ça fait quoi');
    expect(r?.skillId).toBe('trackpad.gestures.two-finger');
    expect(r?.disambiguation).toContain('pinch');
  });
  it('où tourne mon serveur de fichiers → locate service host', () => {
    const r = top('où tourne mon serveur de fichiers');
    expect(r?.skillId).toBe('infra.locate.service-host');
    expect(r?.profileLabel).toBe('Infrastructure lab');
  });
  it('trois alertes ça fait trois incidents → event/alert/case concept', () => {
    const r = top('trois alertes ça fait trois incidents');
    expect(r?.skillId).toBe('soc.concept.event-alert-case');
    expect(r?.profileLabel).toBe('SOC lab');
  });
});

describe('English equivalents', () => {
  it.each([
    ['go up one folder', 'terminal.nav.parent'],
    ['where am I', 'terminal.nav.where'],
    ['previous command', 'terminal.history.recall'],
    ['select previous word', 'keyboard.select.word-back'],
    ['see all my windows', 'trackpad.windows.overview'],
  ])('%s → %s', (q, id) => {
    const res = search(index, q);
    expect(res.interpretedAs).toBe('intent');
    expect(res.results[0]?.skillId).toBe(id);
    expect(res.results[0]?.matchKind).toBe('exact-intent');
  });
});

describe('literal syntax', () => {
  it('cd .. → parent, interpreted as syntax', () => {
    const res = search(index, 'cd ..');
    expect(res.interpretedAs).toBe('syntax');
    expect(res.results[0]?.skillId).toBe('terminal.nav.parent');
    expect(res.results[0]?.matchKind).toBe('syntax');
    expect(res.results[0]?.matchedText).toBe('cd ..');
  });
  it('Get-Location → where am I with case preserved', () => {
    const res = search(index, 'Get-Location');
    expect(res.results[0]?.skillId).toBe('terminal.nav.where');
    expect(res.results[0]?.matchedText).toBe('Get-Location');
    expect(res.results[0]?.profileLabel).toBe('PowerShell 7');
  });
  it('ls -1 → list one per line', () => {
    expect(top('ls -1')?.skillId).toBe('terminal.list.one-per-line');
  });
  it('Option + Shift + ← → word-back, also with compact spelling', () => {
    expect(top('Option + Shift + ←')?.skillId).toBe('keyboard.select.word-back');
    expect(top('Option+Shift+←')?.skillId).toBe('keyboard.select.word-back');
    expect(top('Ctrl + Shift + Left')?.skillId).toBe('keyboard.select.word-back');
  });
  it('typo Get-Locaton → prefix or fuzzy match on Get-Location', () => {
    const r = top('Get-Locaton');
    expect(r?.skillId).toBe('terminal.nav.where');
    expect(['prefix', 'fuzzy']).toContain(r?.matchKind);
  });
  it('a prefix of a cmdlet matches', () => {
    const r = top('Get-Loc');
    expect(r?.skillId).toBe('terminal.nav.where');
    expect(r?.matchKind).toBe('prefix');
  });
  it('looksLikeSyntax detects options, dots, chords and cmdlets but not sentences', () => {
    expect(looksLikeSyntax('ls -1', index)).toBe(true);
    expect(looksLikeSyntax('cd ..', index)).toBe(true);
    expect(looksLikeSyntax('Ctrl+Z', index)).toBe(true);
    expect(looksLikeSyntax('Get-ChildItem', index)).toBe(true);
    expect(looksLikeSyntax('pwd', index)).toBe(true);
    expect(looksLikeSyntax('où suis-je', index)).toBe(false);
    expect(looksLikeSyntax('go up one folder', index)).toBe(false);
  });
});

describe('unknown and ambiguous queries', () => {
  it('make coffee → no results, suggestions offered, nothing substituted', () => {
    const res = search(index, 'make coffee');
    expect(res.results).toEqual([]);
    expect(res.suggestions.length).toBeGreaterThan(0);
    expect(res.suggestions.length).toBeLessThanOrEqual(5);
  });
  it('unknown syntax → no results plus syntax suggestions', () => {
    const res = search(index, 'frobnicate --now');
    expect(res.results).toEqual([]);
    expect(res.interpretedAs).toBe('syntax');
    expect(res.suggestions.length).toBeGreaterThan(0);
  });
  it('go back → several skills, each with a disambiguation', () => {
    const res = search(index, 'go back');
    const ids = res.results.map((r) => r.skillId);
    expect(ids).toEqual(expect.arrayContaining(['terminal.nav.parent', 'terminal.nav.previous', 'keyboard.vim.undo', 'trackpad.history.back']));
    for (const r of res.results.slice(0, 4)) expect(r.disambiguation).toBeTruthy();
  });
  it('revenir en arrière → the same ambiguity in French', () => {
    const ids = search(index, 'revenir en arrière').results.map((r) => r.skillId);
    expect(ids).toEqual(expect.arrayContaining(['terminal.nav.parent', 'terminal.nav.previous', 'keyboard.vim.undo', 'trackpad.history.back']));
  });
  it('empty query → nothing', () => {
    expect(search(index, '   ')).toEqual({ results: [], suggestions: [], interpretedAs: 'intent' });
  });
});

describe('profiles, ranking and determinism', () => {
  it('switching the profile changes the top result label and answer', () => {
    expect(top('where am i', { profile: 'linux-bash' })?.profileLabel).toBe('Bash');
    expect(top('where am i', { profile: 'macos-zsh' })?.profileLabel).toBe('zsh');
    expect(top('where am i', { profile: 'windows-pwsh' })?.answer?.answer).toBe('Get-Location');
  });
  it('other profiles remain visible with their label', () => {
    const res = search(index, 'see all my windows', { profile: 'linux-bash' });
    expect(res.results[0]?.skillId).toBe('trackpad.windows.overview');
    expect(res.results[0]?.profileLabel).toBe('macOS');
    expect(res.results[0]?.applicableProfiles).not.toContain('kde');
  });
  it('an unsupported profile is shown with its explicit note', () => {
    const r = top('see all my windows', { profile: 'kde' });
    expect(r?.profileLabel).toBe('KDE Plasma');
    expect(r?.answer?.unsupported).toBeTruthy();
  });
  it('current profile boosts results within the same tier', () => {
    const bash = search(index, 'go back', { profile: 'linux-bash' }).results;
    const mac = search(index, 'go back', { profile: 'macos' }).results;
    expect(['terminal.nav.parent', 'terminal.nav.previous']).toContain(bash[0]?.skillId);
    expect(['keyboard.vim.undo', 'trackpad.history.back']).toContain(mac[0]?.skillId);
  });
  it('exact matches rank ahead of fuzzy ones', () => {
    const res = search(index, 'previous command');
    expect(res.results[0]?.skillId).toBe('terminal.history.recall');
    for (const r of res.results.slice(1)) expect(r.score).toBeLessThan(res.results[0]!.score);
  });
  it('is deterministic and respects limit', () => {
    const a = search(index, 'go back', { limit: 2 });
    const b = search(index, 'go back', { limit: 2 });
    expect(a).toEqual(b);
    expect(a.results).toHaveLength(2);
  });
  it('tie-breaks by skill id', () => {
    const res = search(index, 'revenir en arrière');
    const tied = res.results.filter((r) => r.score === res.results[0]!.score).map((r) => r.skillId);
    expect([...tied].sort()).toEqual(tied);
  });
  it('exports every profile label', () => {
    expect(profileLabel('windows-cmd')).toBe('cmd.exe');
    expect(profileLabel('kde')).toBe('KDE Plasma');
    expect(profileLabel('infra-lab')).toBe('Infrastructure lab');
  });
});

describe('synonym scope', () => {
  it('"where am I" stays a terminal question even when a browser skill says "location bar"', async () => {
    const { allSkills } = await import('@/content/catalog');
    const { buildIndex } = await import('./index.ts');
    const r = search(buildIndex(allSkills), 'where am i', { profile: 'macos' });
    expect(r.results[0]?.skillId).toBe('terminal.nav.where-am-i');
  });
});
