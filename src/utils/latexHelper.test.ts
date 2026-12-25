import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeLatexDelimiters, SAFE_KATEX_OPTIONS } from './latexHelper.ts';

test('SAFE_KATEX_OPTIONS enforces hardened KaTeX settings', () => {
  assert.equal(SAFE_KATEX_OPTIONS.trust, false);
  assert.equal(SAFE_KATEX_OPTIONS.throwOnError, false);
  assert.equal(SAFE_KATEX_OPTIONS.strict, 'ignore');
});

test('converts inline \\(...\\) and trims inner whitespace for remark-math', () => {
  const input = 'Energia to \\( E = mc^2 \\) oraz \\(v = \\frac{ds}{dt}\\).';
  const out = normalizeLatexDelimiters(input);
  assert.equal(out, 'Energia to $E = mc^2$ oraz $v = \\frac{ds}{dt}$.');
});

test('converts display \\[...\\] into standalone $$ block math', () => {
  const input = 'Równanie vis-viva:\n\\[ v^2 = \\mu \\left(\\frac{2}{r} - \\frac{1}{a}\\right) \\]\nKoniec.';
  const out = normalizeLatexDelimiters(input);
  assert.ok(out.includes('\n\n$$\nv^2 = \\mu \\left(\\frac{2}{r} - \\frac{1}{a}\\right)\n$$\n\n'));
  assert.ok(out.includes('Równanie vis-viva:'));
  assert.ok(out.includes('Koniec.'));
});

test('leaves existing $...$ and $$...$$ and currency amounts untouched', () => {
  const input = 'Koszt: $5 i $10. Wzór: $a^2 + b^2 = c^2$ oraz $$\\int_0^1 x\\,dx = \\frac{1}{2}$$.';
  assert.equal(normalizeLatexDelimiters(input), input);
});

test('preserves fenced code blocks and inline code spans verbatim', () => {
  const input = [
    'Poza kodem: \\( x + 1 \\)',
    'Inline code: `\\( not_math \\)` i `\\[ also_not_math \\]`',
    '```tex',
    '\\[ E = mc^2 \\]',
    '\\( a + b \\)',
    '```',
    'Po bloku: \\( y = 2x \\)',
  ].join('\n');

  const out = normalizeLatexDelimiters(input);
  assert.ok(out.includes('Poza kodem: $x + 1$'));
  assert.ok(out.includes('`\\( not_math \\)`'));
  assert.ok(out.includes('`\\[ also_not_math \\]`'));
  assert.ok(out.includes('```tex\n\\[ E = mc^2 \\]\n\\( a + b \\)\n```'));
  assert.ok(out.includes('Po bloku: $y = 2x$'));
});

test('handles escaped delimiters and empty input gracefully', () => {
  assert.equal(normalizeLatexDelimiters(''), '');
  assert.equal(normalizeLatexDelimiters('\\\\( raw \\\\)'), '\\\\( raw \\\\)');
  assert.equal(normalizeLatexDelimiters('\\\\[ raw \\\\]'), '\\\\[ raw \\\\]');
});

test('does not let unclosed delimiter swallow following paragraphs', () => {
  const input = 'Pierwszy \\( niekompletny\n\nDrugi akapit \\( ok \\).';
  const out = normalizeLatexDelimiters(input);
  assert.ok(out.includes('Pierwszy \\( niekompletny'));
  assert.ok(out.includes('Drugi akapit $ok$.'));
});

test('expands standalone single-line $$...$$ into display math block', () => {
  const input = 'Wzór:\n\n$$\\hat{f}(\\xi) = \\int f(x)e^{-2\\pi i x\\xi}dx$$\n\nKoniec.';
  const out = normalizeLatexDelimiters(input);
  assert.ok(out.includes('$$\n\\hat{f}(\\xi) = \\int f(x)e^{-2\\pi i x\\xi}dx\n$$'));
});
