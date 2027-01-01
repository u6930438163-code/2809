/**
 * Exact Symbolic Algebra & Differentiation Engine (Zero Weights)
 * Uses BigInt rational arithmetic (p/q) for zero rounding error, AST simplification,
 * exact symbolic differentiation, and safe expression evaluation.
 */

export interface Rational {
  num: bigint;
  den: bigint;
}

export type Expr =
  | { kind: 'num'; value: Rational }
  | { kind: 'var'; name: string }
  | { kind: 'bin'; op: '+' | '-' | '*' | '/' | '^'; left: Expr; right: Expr };

function absBig(x: bigint): bigint {
  return x < 0n ? -x : x;
}

function gcdBig(a: bigint, b: bigint): bigint {
  let x = absBig(a);
  let y = absBig(b);
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export function rat(num: bigint, den = 1n): Rational {
  if (den === 0n) throw new Error('Dzielenie przez zero');
  if (num === 0n) return { num: 0n, den: 1n };
  const sign = den < 0n ? -1n : 1n;
  const n = num * sign;
  const d = absBig(den);
  const g = gcdBig(n, d);
  return { num: n / g, den: d / g };
}

export function formatRational(r: Rational): string {
  return r.den === 1n ? r.num.toString() : `${r.num}/${r.den}`;
}

export function rationalToNumber(r: Rational): number {
  return Number(r.num) / Number(r.den);
}

function numNode(n: bigint, d = 1n): Expr {
  return { kind: 'num', value: rat(n, d) };
}

function addRat(a: Rational, b: Rational): Rational {
  return rat(a.num * b.den + b.num * a.den, a.den * b.den);
}

function subRat(a: Rational, b: Rational): Rational {
  return rat(a.num * b.den - b.num * a.den, a.den * b.den);
}

function mulRat(a: Rational, b: Rational): Rational {
  return rat(a.num * b.num, a.den * b.den);
}

function divRat(a: Rational, b: Rational): Rational {
  if (b.num === 0n) throw new Error('Dzielenie przez zero');
  return rat(a.num * b.den, a.den * b.num);
}

function powRat(base: Rational, exp: Rational): Rational | null {
  if (exp.den !== 1n) return null;
  const e = exp.num;
  if (e === 0n) return rat(1n, 1n);
  if (absBig(e) > 256n) return null;
  if (e < 0n) {
    if (base.num === 0n) throw new Error('Zero do potęgi ujemnej');
    return powRat(rat(base.den, base.num), rat(-e, 1n));
  }
  let resNum = 1n;
  let resDen = 1n;
  let bNum = base.num;
  let bDen = base.den;
  let k = e;
  while (k > 0n) {
    if ((k & 1n) === 1n) {
      resNum *= bNum;
      resDen *= bDen;
    }
    k >>= 1n;
    if (k > 0n) {
      bNum *= bNum;
      bDen *= bDen;
    }
  }
  return rat(resNum, resDen);
}

function parseDecimalToRat(raw: string): Rational {
  if (!raw.includes('.')) return rat(BigInt(raw), 1n);
  const [intPart, fracPart] = raw.split('.');
  const scale = 10n ** BigInt(fracPart.length);
  return rat(BigInt(`${intPart}${fracPart}`), scale);
}

interface Token {
  type: 'num' | 'var' | 'op' | 'lparen' | 'rparen';
  value: string;
}

function tokenizeMath(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < input.length && /[0-9.]/.test(input[j])) j += 1;
      tokens.push({ type: 'num', value: input.slice(i, j) });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < input.length && /[A-Za-z0-9_]/.test(input[j])) j += 1;
      tokens.push({ type: 'var', value: input.slice(i, j) });
      i = j;
      continue;
    }
    if ('+-*/^'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen', value: ch });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ch });
      i += 1;
      continue;
    }
    throw new Error(`Nieznany znak w wyrażeniu: "${ch}"`);
  }
  return tokens;
}

export function parseExpression(input: string): Expr {
  const tokens = tokenizeMath(input);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseAdd(): Expr {
    let left = parseMul();
    while (peek()?.type === 'op' && (peek()!.value === '+' || peek()!.value === '-')) {
      const op = consume()!.value as '+' | '-';
      const right = parseMul();
      left = { kind: 'bin', op, left, right };
    }
    return left;
  }

  function parseMul(): Expr {
    let left = parsePow();
    while (true) {
      const next = peek();
      if (next?.type === 'op' && (next.value === '*' || next.value === '/')) {
        const op = consume()!.value as '*' | '/';
        const right = parsePow();
        left = { kind: 'bin', op, left, right };
      } else if (next && (next.type === 'var' || next.type === 'lparen')) {
        // Implicit multiplication: 3x or 2(x+1)
        const right = parsePow();
        left = { kind: 'bin', op: '*', left, right };
      } else {
        break;
      }
    }
    return left;
  }

  function parsePow(): Expr {
    const base = parseUnary();
    if (peek()?.type === 'op' && peek()!.value === '^') {
      consume();
      const exp = parsePow();
      return { kind: 'bin', op: '^', left: base, right: exp };
    }
    return base;
  }

  function parseUnary(): Expr {
    if (peek()?.type === 'op' && peek()!.value === '-') {
      consume();
      return { kind: 'bin', op: '*', left: numNode(-1n), right: parseUnary() };
    }
    if (peek()?.type === 'op' && peek()!.value === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): Expr {
    const tok = consume();
    if (!tok) throw new Error('Nieoczekiwany koniec wyrażenia');
    if (tok.type === 'num') return { kind: 'num', value: parseDecimalToRat(tok.value) };
    if (tok.type === 'var') return { kind: 'var', name: tok.value };
    if (tok.type === 'lparen') {
      const inner = parseAdd();
      const close = consume();
      if (!close || close.type !== 'rparen') throw new Error('Brak zamykającego nawiasu ")"');
      return inner;
    }
    throw new Error(`Nieoczekiwany token: "${tok.value}"`);
  }

  if (tokens.length === 0) throw new Error('Puste wyrażenie');
  const ast = parseAdd();
  if (pos < tokens.length) {
    throw new Error(`Nadmiarowy token: "${tokens[pos].value}"`);
  }
  return ast;
}

function isNum(e: Expr, n: bigint, d = 1n): boolean {
  return e.kind === 'num' && e.value.num === n && e.value.den === d;
}

export function simplifyExpr(expr: Expr): Expr {
  if (expr.kind !== 'bin') return expr;
  const left = simplifyExpr(expr.left);
  const right = simplifyExpr(expr.right);

  if (left.kind === 'num' && right.kind === 'num') {
    if (expr.op === '+') return { kind: 'num', value: addRat(left.value, right.value) };
    if (expr.op === '-') return { kind: 'num', value: subRat(left.value, right.value) };
    if (expr.op === '*') return { kind: 'num', value: mulRat(left.value, right.value) };
    if (expr.op === '/') return { kind: 'num', value: divRat(left.value, right.value) };
    if (expr.op === '^') {
      const p = powRat(left.value, right.value);
      if (p) return { kind: 'num', value: p };
    }
  }

  switch (expr.op) {
    case '+':
      if (isNum(left, 0n)) return right;
      if (isNum(right, 0n)) return left;
      break;
    case '-':
      if (isNum(right, 0n)) return left;
      if (formatExpr(left) === formatExpr(right)) return numNode(0n);
      break;
    case '*':
      if (isNum(left, 0n) || isNum(right, 0n)) return numNode(0n);
      if (isNum(left, 1n)) return right;
      if (isNum(right, 1n)) return left;
      // Fold constant * (constant * x)
      if (left.kind === 'num' && right.kind === 'bin' && right.op === '*' && right.left.kind === 'num') {
        return simplifyExpr({
          kind: 'bin',
          op: '*',
          left: { kind: 'num', value: mulRat(left.value, right.left.value) },
          right: right.right,
        });
      }
      if (right.kind === 'num' && left.kind !== 'num') {
        return simplifyExpr({ kind: 'bin', op: '*', left: right, right: left });
      }
      break;
    case '/':
      if (isNum(right, 0n)) throw new Error('Dzielenie przez zero');
      if (isNum(left, 0n)) return numNode(0n);
      if (isNum(right, 1n)) return left;
      break;
    case '^':
      if (isNum(right, 0n)) return numNode(1n);
      if (isNum(right, 1n)) return left;
      if (isNum(left, 0n)) return numNode(0n);
      if (isNum(left, 1n)) return numNode(1n);
      break;
  }

  return { kind: 'bin', op: expr.op, left, right };
}

export function differentiateExpr(expr: Expr, variable = 'x'): Expr {
  if (expr.kind === 'num') return numNode(0n);
  if (expr.kind === 'var') return numNode(expr.name === variable ? 1n : 0n);

  const u = expr.left;
  const v = expr.right;
  const du = differentiateExpr(u, variable);
  const dv = differentiateExpr(v, variable);

  switch (expr.op) {
    case '+':
    case '-':
      return simplifyExpr({ kind: 'bin', op: expr.op, left: du, right: dv });
    case '*':
      return simplifyExpr({
        kind: 'bin',
        op: '+',
        left: simplifyExpr({ kind: 'bin', op: '*', left: du, right: v }),
        right: simplifyExpr({ kind: 'bin', op: '*', left: u, right: dv }),
      });
    case '/':
      return simplifyExpr({
        kind: 'bin',
        op: '/',
        left: simplifyExpr({
          kind: 'bin',
          op: '-',
          left: simplifyExpr({ kind: 'bin', op: '*', left: du, right: v }),
          right: simplifyExpr({ kind: 'bin', op: '*', left: u, right: dv }),
        }),
        right: simplifyExpr({ kind: 'bin', op: '^', left: v, right: numNode(2n) }),
      });
    case '^':
      if (v.kind === 'num') {
        return simplifyExpr({
          kind: 'bin',
          op: '*',
          left: simplifyExpr({
            kind: 'bin',
            op: '*',
            left: v,
            right: simplifyExpr({
              kind: 'bin',
              op: '^',
              left: u,
              right: { kind: 'num', value: subRat(v.value, rat(1n)) },
            }),
          }),
          right: du,
        });
      }
      throw new Error('Symboliczna pochodna f(x)^g(x) wykracza poza wielomiany/potęgi wymierne');
  }
}

export function evaluateExpr(expr: Expr, env: Readonly<Record<string, Rational>> = {}): Rational {
  if (expr.kind === 'num') return expr.value;
  if (expr.kind === 'var') {
    const val = env[expr.name];
    if (!val) throw new Error(`Brak wartości dla zmiennej "${expr.name}"`);
    return val;
  }
  const l = evaluateExpr(expr.left, env);
  const r = evaluateExpr(expr.right, env);
  switch (expr.op) {
    case '+':
      return addRat(l, r);
    case '-':
      return subRat(l, r);
    case '*':
      return mulRat(l, r);
    case '/':
      return divRat(l, r);
    case '^': {
      const p = powRat(l, r);
      if (!p) throw new Error('Wykładnik musi być liczbą całkowitą (<= 256)');
      return p;
    }
  }
}

function precedence(op: Expr extends never ? never : '+' | '-' | '*' | '/' | '^'): number {
  if (op === '+' || op === '-') return 1;
  if (op === '*' || op === '/') return 2;
  return 3;
}

export function formatExpr(expr: Expr, parentPrec = 0): string {
  if (expr.kind === 'num') return formatRational(expr.value);
  if (expr.kind === 'var') return expr.name;
  const prec = precedence(expr.op);
  const leftStr = formatExpr(expr.left, prec);
  const rightStr = formatExpr(expr.right, prec + (expr.op === '-' || expr.op === '/' ? 1 : 0));
  const body =
    expr.op === '*' && expr.left.kind === 'num' && expr.right.kind === 'var'
      ? `${leftStr}*${rightStr}`
      : `${leftStr} ${expr.op} ${rightStr}`;
  return prec < parentPrec ? `(${body})` : body;
}

export function analyzeMathExpression(
  input: string,
  variable = 'x',
  xValue?: number,
): {
  parsed: string;
  simplified: string;
  derivative: string;
  evaluated?: { exact: string; approx: number } | null;
} {
  const ast = parseExpression(input);
  const simplified = simplifyExpr(ast);
  let derivative = '—';
  try {
    derivative = formatExpr(simplifyExpr(differentiateExpr(simplified, variable)));
  } catch (err) {
    derivative = err instanceof Error ? `(${err.message})` : '—';
  }

  let evaluated: { exact: string; approx: number } | null = null;
  if (xValue !== undefined && Number.isFinite(xValue)) {
    try {
      const exactRat = evaluateExpr(simplified, { [variable]: parseDecimalToRat(String(xValue)) });
      evaluated = { exact: formatRational(exactRat), approx: rationalToNumber(exactRat) };
    } catch {
      evaluated = null;
    }
  }

  return {
    parsed: formatExpr(ast),
    simplified: formatExpr(simplified),
    derivative,
    evaluated,
  };
}
