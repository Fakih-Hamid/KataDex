/**
 * Language statements typed at the prompt, registered into the interpreter through `hooks.ts`
 * (the interpreter cannot import the families):
 *
 * - bash/zsh: `for … in …; do …; done`, `if …; then …; fi`, `while`/`until … do … done` run in the
 *   current shell with the script runner (`script.ts`).
 * - cmd.exe: `for %I in (…) do …`, `for /f "…" %a in (…) do …` and `if exist|defined|errorlevel … ( … ) else ( … )`
 *   with the batch runner.
 * - PowerShell: expressions, assignments and statements (`pwsh-lang.ts`).
 */
import { registerLanguageHooks } from '../../hooks.ts';
import { expandPercentVars } from '../../parser.ts';
import { getVar as envGet } from '../../world/env.ts';
import { pwshFunctionHook, pwshStatementHook } from './pwsh-lang.ts';
import { POSIX_COMPOUND, promptOptionsActive, runCmdForAtPrompt, runCmdIfAtPrompt, runPosixAtPrompt, scriptFileCommand } from './script.ts';

registerLanguageHooks({
  statement(run, def, line) {
    const text = line.trim();
    if (run.dialect === 'bash' || run.dialect === 'zsh') {
      if (!POSIX_COMPOUND.test(text) && !promptOptionsActive(run)) return false;
      runPosixAtPrompt(run, text);
      return true;
    }
    if (run.dialect === 'cmd') {
      const quiet = text.startsWith('@') ? text.slice(1).trimStart() : text;
      const doubled = /^for\s+(\/\w+\s+("[^"]*"\s+)?)?(%%[a-zA-Z])\s/i.exec(quiet);
      if (doubled) {
        // %%f belongs in .cmd files; at the prompt cmd.exe rejects it.
        const message = `${doubled[3] ?? '%%f'} was unexpected at this time.`;
        run.err(`${message}\n`);
        run.error('syntax-error', message);
        run.status = 255;
        return true;
      }
      const isIf = /^if\s+(\/i\s+)?(not\s+)?(exist|defined|errorlevel)\s/i.test(quiet);
      if (!isIf && !/^for\s+(\/f\s+("[^"]*"\s+)?)?%[a-zA-Z]\s+in\s*\(/i.test(quiet)) return false;
      // %NAME% is expanded once over the whole line, before the loop runs (as cmd.exe parses it).
      const expanded = expandPercentVars(text, (name) => {
        const upper = name.toUpperCase();
        if (upper === 'CD' || upper === 'ERRORLEVEL' || upper === 'DATE' || upper === 'TIME') return run.getVar(name);
        return envGet(run.env, name, true)?.value;
      });
      if ('unsupported' in expanded) {
        run.events.push({ type: 'unsupported', reason: expanded.unsupported, span: expanded.span });
        return true;
      }
      if (isIf) runCmdIfAtPrompt(run, expanded.line);
      else runCmdForAtPrompt(run, expanded.line);
      return true;
    }
    return pwshStatementHook(run, def, line);
  },
  pwshFunction: pwshFunctionHook,
  scriptFile: scriptFileCommand,
});
