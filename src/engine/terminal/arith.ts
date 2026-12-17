/**
 * bash/zsh arithmetic expansion `$(( … ))`: integers, variables (with or without $), + - * / % **,
 * comparisons, && || !, unary minus and parentheses. Assignments (`i++`, `+=`, `=`), the ternary
 * operator and bit operators are not simulated: the parser reports them before anything runs.
 */

const TOKEN = /\s*(\d+|\$?[A-Za-z_]\w*|\*\*|<=|>=|==|!=|&&|\|\||[-+*/%()<>!])/y;

/** The tokens of `expr`, or undefined when it uses something outside the simulated subset. */
export function arithTokens(expr: string): string[] | undefined {
  const out: string[] = [];
  TOKEN.lastIndex = 0;
  let i = 0;
  while (i < expr.length) {
    if (/^\s*$/.test(expr.slice(i))) break;
    TOKEN.lastIndex = i;
    const m = TOKEN.exec(expr);
    if (!m) return undefined;
    out.push(m[1] ?? '');
    i = TOKEN.lastIndex;
  }
  // ++ / -- and assignments change variables: not simulated.
  for (let k = 0; k + 1 < out.length; k += 1) if ((out[k] === '+' && out[k + 1] === '+') || (out[k] === '-' && out[k + 1] === '-')) return undefined;
  return out;
}

/** Evaluate `expr` with integer arithmetic. Returns undefined on a syntax error or a division by 0. */
export function evalArith(expr: string, getVar: (name: string) => string | undefined): number | undefined {
  const toks = arithTokens(expr);
  if (!toks) return undefined;
  let pos = 0;
  const peek = () => toks[pos];
  const value = (name: string): number => {
    const raw = (getVar(name.replace(/^\$/, '')) ?? '').trim();
    if (raw === '') return 0;
    if (/^-?\d+$/.test(raw)) return Number(raw);
    // bash evaluates a variable holding an expression; keep it to plain names here.
    return /^[A-Za-z_]\w*$/.test(raw) ? value(raw) : NaN;
  };
  const BIN: readonly (readonly string[])[] = [['||'], ['&&'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']];
  const apply = (op: string, a: number, b: number): number => {
    switch (op) {
      case '||': return a !== 0 || b !== 0 ? 1 : 0;
      case '&&': return a !== 0 && b !== 0 ? 1 : 0;
      case '==': return a === b ? 1 : 0;
      case '!=': return a !== b ? 1 : 0;
      case '<': return a < b ? 1 : 0;
      case '>': return a > b ? 1 : 0;
      case '<=': return a <= b ? 1 : 0;
      case '>=': return a >= b ? 1 : 0;
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return b === 0 ? NaN : Math.trunc(a / b);
      case '%': return b === 0 ? NaN : a % b;
      default: return NaN;
    }
  };
  const level = (n: number): number => {
    if (n === BIN.length) return power();
    let left = level(n + 1);
    while (peek() !== undefined && BIN[n]!.includes(peek()!)) {
      const op = toks[pos++]!;
      left = apply(op, left, level(n + 1));
    }
    return left;
  };
  const power = (): number => {
    const base = unary();
    if (peek() === '**') {
      pos += 1;
      return base ** power();
    }
    return base;
  };
  const unary = (): number => {
    const t = peek();
    if (t === '-') {
      pos += 1;
      return -unary();
    }
    if (t === '+') {
      pos += 1;
      return unary();
    }
    if (t === '!') {
      pos += 1;
      return unary() === 0 ? 1 : 0;
    }
    if (t === '(') {
      pos += 1;
      const v = level(0);
      if (peek() !== ')') return NaN;
      pos += 1;
      return v;
    }
    pos += 1;
    if (t === undefined) return NaN;
    if (/^\d+$/.test(t)) return Number(t);
    if (/^\$?[A-Za-z_]\w*$/.test(t)) return value(t);
    return NaN;
  };
  if (toks.length === 0) return 0;
  const result = level(0);
  if (pos !== toks.length || !Number.isFinite(result)) return undefined;
  return result;
}
