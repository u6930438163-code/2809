export const SAFE_KATEX_OPTIONS = {
  throwOnError: false,
  strict: 'ignore' as const,
  trust: false,
};

/**
 * Safely converts LaTeX bracket delimiters (`\[...\]` and `\(...\)`) into
 * remark-math compatible `$$...$$` and `$...$` delimiters while leaving
 * fenced code blocks and inline code spans untouched.
 */
export function normalizeLatexDelimiters(markdown: string): string {
  if (!markdown) return '';
  if (!markdown.includes('\\[') && !markdown.includes('\\(') && !markdown.includes('$$')) {
    return markdown;
  }

  // Split out fenced code blocks (``` or ~~~) and inline code spans (`...`).
  const codePattern = /(^|\n)([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2\3[ \t]*(?=\n|$)|(`+)[^`\n]+\4/g;

  let result = '';
  let lastIndex = 0;

  for (const match of markdown.matchAll(codePattern)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      result += transformMathOutsideCode(markdown.slice(lastIndex, start));
    }
    result += match[0];
    lastIndex = start + match[0].length;
  }

  if (lastIndex < markdown.length) {
    result += transformMathOutsideCode(markdown.slice(lastIndex));
  }

  return result;
}

function transformMathOutsideCode(text: string): string {
  // 1) Block math: \[ ... \] -> standalone $$ ... $$ block
  // Ensure we do not convert double-escaped \\[ ... \\]
  const withBlocks = text.replace(
    /(?<!\\)\\\[([\s\S]+?)(?<!\\)\\\]/g,
    (_full, inner: string) => {
      const trimmed = inner.trim();
      if (!trimmed) return _full;
      return `\n\n$$\n${trimmed}\n$$\n\n`;
    }
  );

  // 2) Single-line standalone $$ ... $$ -> multi-line $$ block so remark-math renders display math box
  const withStandaloneDisplay = withBlocks.replace(
    /(^|\n)[ \t]*\$\$([^\n$]+?)\$\$[ \t]*(?=\n|$)/g,
    (_full, lead: string, inner: string) => {
      const trimmed = inner.trim();
      if (!trimmed) return _full;
      return `${lead}$$\n${trimmed}\n$$`;
    }
  );

  // 3) Inline math: \( ... \) -> $...$ (remark-math requires no leading/trailing space inside single $)
  // Avoid crossing paragraph breaks (\n\n) so stray delimiters never swallow whole messages.
  return withStandaloneDisplay.replace(
    /(?<!\\)\\\(((?:(?!\n\n)[\s\S])+?)(?<!\\)\\\)/g,
    (_full, inner: string) => {
      const trimmed = inner.trim();
      if (!trimmed) return _full;
      return `$${trimmed}$`;
    }
  );
}
