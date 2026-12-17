/** Syntax tree of the teaching subset. Every node carries its 1-based source line. */

export type Expr =
  | { t: 'int'; line: number; v: bigint }
  | { t: 'float'; line: number; v: number }
  | { t: 'str'; line: number; v: string }
  | { t: 'fstr'; line: number; parts: readonly FPart[] }
  | { t: 'const'; line: number; v: 'True' | 'False' | 'None' }
  | { t: 'name'; line: number; id: string }
  | { t: 'bin'; line: number; op: string; l: Expr; r: Expr }
  | { t: 'unary'; line: number; op: '-' | '+' | 'not' | '~'; e: Expr }
  | { t: 'bool'; line: number; op: 'and' | 'or'; values: readonly Expr[] }
  | { t: 'cmp'; line: number; left: Expr; ops: readonly string[]; rights: readonly Expr[] }
  | { t: 'call'; line: number; fn: Expr; args: readonly Expr[]; kwargs: readonly { name: string; value: Expr }[] }
  | { t: 'attr'; line: number; obj: Expr; name: string }
  | { t: 'sub'; line: number; obj: Expr; index: Expr }
  | { t: 'slice'; line: number; lower: Expr | null; upper: Expr | null; step: Expr | null }
  | { t: 'list'; line: number; items: readonly Expr[] }
  | { t: 'tuple'; line: number; items: readonly Expr[]; parens: boolean }
  | { t: 'dict'; line: number; keys: readonly Expr[]; values: readonly Expr[] }
  | { t: 'listcomp'; line: number; elt: Expr; gens: readonly Gen[]; gen: boolean }
  | { t: 'dictcomp'; line: number; key: Expr; value: Expr; gens: readonly Gen[] }
  | { t: 'ifexp'; line: number; test: Expr; body: Expr; orelse: Expr }
  | { t: 'lambda'; line: number; params: readonly Param[]; body: Expr }
  /** `*xs` inside a call's arguments. */
  | { t: 'star'; line: number; e: Expr };

export type FPart = string | { expr: Expr; conv: 'r' | 's' | 'a' | null; spec: readonly FPart[] | null; debug: string | null };

export interface Gen {
  target: Expr;
  iter: Expr;
  ifs: readonly Expr[];
}

export interface Param {
  name: string;
  default: Expr | null;
}

export interface Handler {
  line: number;
  types: Expr | null;
  name: string | null;
  body: readonly Stmt[];
}

export type Stmt =
  | { t: 'expr'; line: number; e: Expr }
  | { t: 'assign'; line: number; targets: readonly Expr[]; value: Expr }
  | { t: 'aug'; line: number; target: Expr; op: string; value: Expr }
  | { t: 'if'; line: number; test: Expr; body: readonly Stmt[]; orelse: readonly Stmt[]; elif: boolean }
  | { t: 'while'; line: number; test: Expr; body: readonly Stmt[]; orelse: readonly Stmt[] }
  | { t: 'for'; line: number; target: Expr; iter: Expr; body: readonly Stmt[]; orelse: readonly Stmt[] }
  | { t: 'break'; line: number }
  | { t: 'continue'; line: number }
  | { t: 'pass'; line: number }
  | { t: 'def'; line: number; name: string; params: readonly Param[]; body: readonly Stmt[]; endLine: number }
  | { t: 'return'; line: number; value: Expr | null }
  | { t: 'try'; line: number; body: readonly Stmt[]; handlers: readonly Handler[]; orelse: readonly Stmt[]; finalbody: readonly Stmt[] }
  | { t: 'raise'; line: number; exc: Expr | null }
  | { t: 'global'; line: number; names: readonly string[] }
  | { t: 'del'; line: number; targets: readonly Expr[] }
  | { t: 'assert'; line: number; test: Expr; msg: Expr | null }
  | { t: 'class'; line: number; name: string; bases: readonly Expr[]; body: readonly Stmt[] }
  /** `import a, b as c` (dotted names kept whole). */
  | { t: 'import'; line: number; names: readonly { module: string; asname: string | null }[] }
  /** `from m import a, b as c`; `names` is null for `from m import *`. */
  | { t: 'from'; line: number; module: string; names: readonly { name: string; asname: string | null }[] | null };

export interface Module {
  body: readonly Stmt[];
}
