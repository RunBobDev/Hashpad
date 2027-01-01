/**
 * `$inline$` and `$$block$$` math (SPEC §7.2), as far as the *parser* is
 * concerned. This file finds math and marks it; `preview/math.ts` is what turns
 * a mark into typeset output.
 *
 * **Two rules rather than a dependency.** `markdown-it-texmath` and
 * `markdown-it-katex` both exist, and SPEC §2.5 asks a dependency to say why
 * nothing lighter will do. Nothing lighter is needed: the delimiters are two
 * characters and the difficulty is entirely in the edge cases below, which are
 * the tests either way. `rules/` already holds four hand-written rules for the
 * same reason.
 *
 * **What this emits is a placeholder, not math**, and that is the checkpoint's
 * central decision (design §4.29). KaTeX's output carries its geometry in
 * inline `style` attributes, which `render.ts`'s sanitiser strips -- so math
 * rendered here would arrive in the pane as pretty nonsense. Instead the rule
 * emits an element that survives sanitisation untouched and holds the
 * expression as its own text, and the pane fills it in afterwards.
 *
 * The happy side effect is that the fallback is free: until KaTeX loads, or if
 * it never does, what you see is the LaTeX source rather than a blank.
 */
// See sourceline.ts for why this imports `MarkdownIt`/`StateInline`/`StateBlock`
// as named types from the package root rather than a `markdown-it/lib/...`
// subpath.
import type { MarkdownIt, StateBlock, StateInline } from 'markdown-it';
import { sourceLineAttr } from './sourceline';

const DOLLAR = 0x24;

/**
 * Is the `$` at `pos` escaped by a backslash?
 *
 * Counts the run rather than looking at one character, because `\\$` is an
 * escaped backslash followed by a live `$`. Getting this wrong makes math
 * silently stop working after any line that ends in a backslash.
 */
function escaped(src: string, pos: number): boolean {
  let backslashes = 0;
  while (pos - backslashes > 0 && src.charCodeAt(pos - backslashes - 1) === 0x5c) backslashes++;
  return backslashes % 2 === 1;
}

/**
 * **The rule that keeps prices out of the parser.** `I paid $5 and $10` has two
 * dollar signs with text between them, which is a perfectly good math span as
 * far as the delimiters are concerned.
 *
 * Three guards, all of them borrowed from how this is conventionally done
 * rather than invented, and each with a case in the tests:
 *
 * - the opening `$` is not followed by whitespace, so `$ x$` is not math;
 * - the closing `$` is not preceded by whitespace, so `$x $` is not math;
 * - the closing `$` is not followed by a digit, which is what rejects `$5 and
 *   $10` specifically -- the run ends at `$1`, and `0` follows.
 *
 * An empty span (`$$` with nothing between, as inline) is rejected by the first
 * guard for free.
 *
 * **A dollar that cannot close ends the search**, rather than being stepped
 * over: it cannot be part of an equation either. Stepping over it made one long
 * broken equation of `$5 and $10, so $x$`, from the price to the last dollar.
 */
function closingDollar(src: string, start: number, max: number, run: number): number {
  for (let pos = start; pos < max; pos++) {
    if (src.charCodeAt(pos) !== DOLLAR || escaped(src, pos)) continue;

    // A `$$` close must be matched by a `$$` open and vice versa, or `$$x$`
    // would close one short and leave a stray delimiter in the text.
    let length = 0;
    while (pos + length < max && src.charCodeAt(pos + length) === DOLLAR) length++;
    if (length !== run) {
      pos += length - 1;
      continue;
    }

    if (/\s/.test(src[pos - 1] ?? '')) return -1;
    if (/[0-9]/.test(src[pos + run] ?? '')) return -1;
    return pos;
  }
  return -1;
}

/**
 * Where the `$…$` or `$$…$$` that opens at `pos` ends, closing dollars
 * included, or null when it is not math. The editor's grammar asks this too
 * (editor/math.ts).
 */
export function inlineMathEnd(src: string, pos: number, max: number): number | null {
  if (src.charCodeAt(pos) !== DOLLAR || escaped(src, pos)) return null;

  let run = 0;
  while (pos + run < max && src.charCodeAt(pos + run) === DOLLAR) run++;
  // Three or more is not a delimiter this rule knows, and consuming it would
  // eat the text after it.
  if (run > 2) return null;

  const start = pos + run;
  if (/\s/.test(src[start] ?? '')) return null;

  const close = closingDollar(src, start, max, run);
  return close === -1 ? null : close + run;
}

function mathInline(state: StateInline, silent: boolean): boolean {
  const { src, pos } = state;
  const end = inlineMathEnd(src, pos, state.posMax);
  if (end === null) return false;

  if (!silent) {
    const run = src.startsWith('$$', pos) ? 2 : 1;
    const token = state.push(run === 2 ? 'math_block_inline' : 'math_inline', '', 0);
    token.content = src.slice(pos + run, end - run);
    token.markup = '$'.repeat(run);
  }
  state.pos = end;
  return true;
}

/**
 * Whether a line opens a `$$` block: `'line'` when it holds the whole equation
 * (`$$ x = 1 $$`), `'block'` when the equation is on the lines below. Shared
 * with the editor's grammar, like `inlineMathEnd`.
 *
 * A second `$$` inside makes it two equations in a sentence (`$$a$$ and $$b$$`),
 * which is the inline rule's.
 */
export function mathBlockOpening(line: string): 'line' | 'block' | null {
  const text = line.trim();
  if (!text.startsWith('$$')) return null;
  const rest = text.slice(2).trim();
  if (rest === '') return 'block';
  return rest.length > 2 && rest.indexOf('$$') === rest.length - 2 ? 'line' : null;
}

/**
 * `$$` on a line of its own, with the expression on the lines between.
 *
 * A *block* rule rather than letting the inline one handle it, because only a
 * block rule can span lines -- and because a display equation is a paragraph in
 * its own right rather than something inside one.
 *
 * `$$x$$` written on a single line never reaches here: the inline rule claims
 * it first, and marks it display anyway (`math_block_inline`). That is the
 * behaviour people expect from every other editor that does this.
 */
function mathBlock(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  const open = state.bMarks[startLine]! + state.tShift[startLine]!;
  const openMax = state.eMarks[startLine]!;
  if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
  const text = state.src.slice(open, openMax);
  const opening = mathBlockOpening(text);
  if (opening === null) return false;
  if (silent) return true;

  // `$$ x = 1 $$` typed alone. Handled here rather than left to the inline
  // rule so it renders as a display equation rather than inside a paragraph.
  if (opening === 'line') {
    const token = state.push('math_block', '', 0);
    token.content = text.trim().slice(2, -2).trim();
    token.markup = '$$';
    token.map = [startLine, startLine + 1];
    state.line = startLine + 1;
    return true;
  }

  let line = startLine;
  let closed = false;
  while (++line < endLine) {
    const from = state.bMarks[line]! + state.tShift[line]!;
    const text = state.src.slice(from, state.eMarks[line]!).trim();

    // **A blank line ends the search, unclosed**, and this is the guard that
    // matters in a real document. Scanning to the next `$$` anywhere at all
    // sounds harmless and is not: in a document that already contains
    // equations, typing an opening `$$` swallows everything between here and
    // the *next equation*, however far away that is. Measured on a fixture with
    // nine sections -- one stray `$$` ate seven diagrams, eight code fences and
    // six headings.
    //
    // Display math never needs a blank line inside it; `\begin{aligned}` and
    // friends are newline-separated, not paragraph-separated. So this bounds
    // the damage to the paragraph being typed, which is the most a half-written
    // equation should ever affect.
    if (text === '') break;
    // Out of the list item or quote it started in, as a fence would be.
    if (state.sCount[line]! < state.blkIndent) break;
    if (text === '$$') {
      closed = true;
      break;
    }
  }
  // **An unterminated block is not math.** Returning false hands the `$$` back
  // to the paragraph rule, so a half-typed equation reads as the text it
  // currently is rather than swallowing the rest of the document -- which is
  // the state it spends most of its life in while you are writing it.
  if (!closed) return false;

  const token = state.push('math_block', '', 0);
  token.content = state.getLines(startLine + 1, line, state.blkIndent, false).trim();
  token.markup = '$$';
  token.map = [startLine, line + 1];
  state.line = line + 1;
  return true;
}

/**
 * The classes `preview/math.ts` looks for. Exported so the two files cannot
 * disagree about the contract between them, and so the tests can assert on a
 * name rather than a literal.
 */
export const MATH_INLINE_CLASS = 'preview-math';
export const MATH_DISPLAY_CLASS = 'preview-math-display';

export function mathPlugin(md: MarkdownIt): void {
  // Before `escape`, so `\$` is still an escape and this rule never sees it --
  // `escaped()` above covers the same ground from the other direction, for the
  // `$` characters this rule reaches on its own.
  md.inline.ruler.before('escape', 'hashpad_math_inline', mathInline);
  // Before `fence`, so a `$$` block is not mistaken for anything else. After
  // nothing in particular otherwise; it claims only lines starting `$$`.
  md.block.ruler.before('fence', 'hashpad_math_block', mathBlock, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  });

  // The expression goes in as *text*, which markdown-it escapes for us. That is
  // what makes `$a < b$` safe without a second escaping pass here, and what
  // lets `preview/math.ts` read the original back with `textContent`.
  md.renderer.rules.math_inline = (tokens, index) =>
    `<span class="${MATH_INLINE_CLASS}">${md.utils.escapeHtml(tokens[index]!.content)}</span>`;

  // **The anchor is carried by hand**, because this renderer writes its own
  // HTML and markdown-it only renders attributes for tokens it renders itself.
  // A display equation is a block with a `map`, so `sourceLinePlugin` stamps
  // one -- and dropping it made every `$$` block a hole in the scroll-sync map,
  // which is a tall hole in exactly the place the tallest blocks are.
  md.renderer.rules.math_block = (tokens, index) => {
    const token = tokens[index]!;
    return (
      `<div class="${MATH_DISPLAY_CLASS}"${sourceLineAttr(md, token)}>` +
      `${md.utils.escapeHtml(token.content)}</div>\n`
    );
  };
  // `$$x$$` inside a paragraph. A `<div>` inside a `<p>` is invalid HTML and
  // the browser closes the paragraph around it, so this one stays a span and
  // takes the display class as a modifier instead.
  md.renderer.rules.math_block_inline = (tokens, index) =>
    `<span class="${MATH_INLINE_CLASS} ${MATH_DISPLAY_CLASS}">${md.utils.escapeHtml(
      tokens[index]!.content,
    )}</span>`;
}
