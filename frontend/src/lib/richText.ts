import DOMPurify from 'dompurify';
import type { SurveySystemText } from './types';

/**
 * Frontend rich-text helpers.
 *
 * The backend sanitizes and stores HTML; the client sanitizes again before
 * rendering (defense in depth) and converts HTML to plain text for fallbacks,
 * placeholders and script-facing values.
 */

export const RICH_TEXT_MAX_LENGTH = 700000;

const COLOR_RE =
  /^(?:#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\(\s*\d{1,3}(?:deg)?\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-z]{3,20})$/i;
const FONT_FAMILY_RE = /^[a-zA-Z0-9\s,'"\-_.]{1,300}$/;
const SIZE_RE = /^\d+(?:\.\d+)?(?:px|pt|em|rem|%|vh|vw)?$/i;
const LINE_HEIGHT_RE = /^(?:\d+(?:\.\d+)?(?:px|pt|em|rem|%)?|normal)$/i;
const ALIGN_RE = /^(?:left|center|right|justify)$/i;

const ALLOWED_TAGS = [
  'p',
  'br',
  'div',
  'span',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'strike',
  'del',
  'mark',
  'a',
  'img',
  'ul',
  'ol',
  'li',
  'sup',
  'sub',
  'h1',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'code',
  'pre',
];

const ALLOWED_ATTR = [
  'style',
  'href',
  'target',
  'rel',
  'title',
  'src',
  'alt',
  'width',
  'height',
  'start',
  'data-color',
];

const STYLE_PROPS: Record<string, RegExp> = {
  color: COLOR_RE,
  'background-color': COLOR_RE,
  'font-family': FONT_FAMILY_RE,
  'font-size': SIZE_RE,
  'line-height': LINE_HEIGHT_RE,
  'text-align': ALIGN_RE,
};

function filterStyle(value: string): string {
  const kept: string[] = [];
  for (const decl of value.split(';')) {
    const idx = decl.indexOf(':');
    if (idx < 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    const re = STYLE_PROPS[prop];
    if (!re || !val || !re.test(val)) continue;
    if (/url\s*\(|expression\s*\(|javascript:/i.test(val)) continue;
    kept.push(`${prop}: ${val}`);
  }
  return kept.join('; ');
}

function isSafeLink(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (/^\s*(?:javascript|vbscript|data):/i.test(trimmed)) return false;
  if (/^(?:https?:|mailto:|tel:)/i.test(trimmed)) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (trimmed.startsWith('#')) return true;
  return false;
}

function isSafeImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (/^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,/i.test(trimmed)) return true;
  return false;
}

let hooksInstalled = false;
function ensurePurifierHooks(): void {
  if (hooksInstalled || typeof window === 'undefined') return;
  hooksInstalled = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (!(node instanceof Element)) return;
    const tag = node.tagName.toLowerCase();
    const style = node.getAttribute('style');
    if (style) {
      const filtered = filterStyle(style);
      if (filtered) node.setAttribute('style', filtered);
      else node.removeAttribute('style');
    }
    if (tag === 'a') {
      const href = node.getAttribute('href') || '';
      if (!isSafeLink(href)) node.removeAttribute('href');
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer nofollow');
    }
    if (tag === 'img') {
      const src = node.getAttribute('src') || '';
      if (!isSafeImageSrc(src)) {
        node.parentNode?.removeChild(node);
        return;
      }
      node.removeAttribute('style');
    }
  });
}

function sanitizeFallback(input: string): string {
  return input
    .slice(0, RICH_TEXT_MAX_LENGTH)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|iframe|object|embed|textarea|option|noscript|svg|math)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|svg|math|form|input|button|meta|link|base)[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(?:href|src)\s*=\s*(["'])\s*(?:javascript|vbscript|data:text\/html):[^"']*\1/gi, '')
    .replace(/\sstyle\s*=\s*(["'])([\s\S]*?)\1/gi, (_m, _q, styles: string) => {
      const filtered = filterStyle(styles);
      return filtered ? ` style="${filtered}"` : '';
    })
    .trim();
}

/** Sanitize untrusted HTML into the supported rich-text subset. */
export function sanitizeRichHtml(input: unknown): string {
  if (typeof input !== 'string') return '';
  const raw = input.trim();
  if (!raw) return '';
  const limited = raw.slice(0, RICH_TEXT_MAX_LENGTH);
  if (typeof window === 'undefined') {
    return sanitizeFallback(limited);
  }
  ensurePurifierHooks();
  return DOMPurify.sanitize(limited, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'textarea', 'button', 'select', 'meta', 'link', 'base', 'svg', 'math'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'class', 'id'],
    ALLOW_UNKNOWN_PROTOCOLS: false,
    KEEP_CONTENT: true,
  }).trim();
}

/** Clean pasted Word/web HTML: keep semantic formatting, drop external layout. */
export function cleanPastedHtml(input: string): string {
  if (!input) return '';
  if (typeof window === 'undefined') {
    return sanitizeFallback(input.replace(/style\s*=\s*"[^"]*"/gi, '').replace(/class\s*=\s*"[^"]*"/gi, ''));
  }
  try {
    const doc = new DOMParser().parseFromString(input, 'text/html');
    doc.querySelectorAll('script, style, meta, link, xml, o\\:p, w\\:sdt, v\\:imagedata').forEach((el) => el.remove());
    const walk = (parent: Element) => {
      const children = Array.from(parent.childNodes);
      for (const node of children) {
        if (node.nodeType === Node.COMMENT_NODE) {
          node.remove();
          continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const el = node as HTMLElement;
        const tag = el.tagName.toLowerCase();
        walk(el);

        if (tag === 'img') {
          const src = el.getAttribute('src') || '';
          if (!/^https?:\/\//i.test(src) && !(src.startsWith('/') && !src.startsWith('//'))) {
            el.remove();
            continue;
          }
          Array.from(el.attributes).forEach((a) => {
            if (!['src', 'alt', 'width', 'height'].includes(a.name.toLowerCase())) el.removeAttribute(a.name);
          });
          continue;
        }
        if (tag === 'a') {
          const href = el.getAttribute('href') || '';
          if (!isSafeLink(href)) {
            el.replaceWith(...Array.from(el.childNodes));
            continue;
          }
          Array.from(el.attributes).forEach((a) => {
            if (!['href', 'title'].includes(a.name.toLowerCase())) el.removeAttribute(a.name);
          });
          el.setAttribute('target', '_blank');
          el.setAttribute('rel', 'noopener noreferrer nofollow');
          continue;
        }

        const style = el.getAttribute('style') || '';
        const lowerTag = tag;
        const hasBold = /font-weight\s*:\s*(?:bold|[6-9]00)/i.test(style) || lowerTag === 'b' || lowerTag === 'strong';
        const hasItalic = /font-style\s*:\s*italic/i.test(style) || lowerTag === 'i' || lowerTag === 'em';
        const hasUnderline = /text-decoration(?:-line)?\s*:[^;]*underline/i.test(style) || lowerTag === 'u';
        const hasStrike = /text-decoration(?:-line)?\s*:[^;]*line-through/i.test(style) || lowerTag === 's' || lowerTag === 'strike' || lowerTag === 'del';

        // Strip all layout attributes/classes from pasted content.
        Array.from(el.attributes).forEach((a) => el.removeAttribute(a.name));

        if (['span', 'div', 'p', 'font'].includes(tag)) {
          if (tag === 'div' || tag === 'p') {
            const p = doc.createElement('p');
            while (el.firstChild) p.appendChild(el.firstChild);
            let wrapped: Node = p;
            if (hasBold) {
              const s = doc.createElement('strong');
              s.appendChild(wrapped);
              wrapped = s;
            }
            if (hasItalic) {
              const s = doc.createElement('em');
              s.appendChild(wrapped);
              wrapped = s;
            }
            if (hasUnderline) {
              const s = doc.createElement('u');
              s.appendChild(wrapped);
              wrapped = s;
            }
            if (hasStrike) {
              const s = doc.createElement('s');
              s.appendChild(wrapped);
              wrapped = s;
            }
            el.replaceWith(wrapped);
            continue;
          }
          // span/font: unwrap with semantic formatting wrappers when styled
          if (hasBold || hasItalic || hasUnderline || hasStrike) {
            let inner: Node = doc.createDocumentFragment();
            while (el.firstChild) inner.appendChild(el.firstChild);
            const wrap = (node: Node, tagName: string) => {
              const w = doc.createElement(tagName);
              w.appendChild(node);
              return w;
            };
            let wrapped: Node = inner;
            if (hasBold) wrapped = wrap(wrapped, 'strong');
            if (hasItalic) wrapped = wrap(wrapped, 'em');
            if (hasUnderline) wrapped = wrap(wrapped, 'u');
            if (hasStrike) wrapped = wrap(wrapped, 's');
            el.replaceWith(wrapped);
          } else {
            el.replaceWith(...Array.from(el.childNodes));
          }
          continue;
        }
        // Unwrap unsupported containers but keep their children.
        if (!['p', 'br', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'sup', 'sub', 'blockquote', 'code', 'pre', 'h1', 'h2', 'h3', 'h4'].includes(tag)) {
          if (tag === 'h5' || tag === 'h6') {
            el.replaceWith(...Array.from(el.childNodes));
          } else {
            el.replaceWith(...Array.from(el.childNodes));
          }
        }
      }
    };
    walk(doc.body);
    return sanitizeRichHtml(doc.body.innerHTML);
  } catch {
    return sanitizeRichHtml(input);
  }
}

function decodeEntities(input: string): string {
  const named: Record<string, string> = {
    nbsp: ' ',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    ndash: '–',
    mdash: '—',
    hellip: '…',
  };
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(Math.min(code, 0x10ffff)) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(Math.min(code, 0x10ffff)) : '';
    })
    .replace(/&([a-z]+);/gi, (m, name: string) => named[name.toLowerCase()] ?? m);
}

/** Convert rich HTML to readable plain text (single string with line breaks). */
export function richHtmlToPlainText(input: unknown): string {
  if (typeof input !== 'string' || !input.trim()) return '';
  const withBreaks = input
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote|pre|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(withBreaks)
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Strip HTML tags for plain-text outputs while preserving literal "<" text. */
export function stripRichText(input: unknown): string {
  if (typeof input !== 'string') return '';
  if (!/<[a-z!/][^>]*>/i.test(input) && !/&(?:[a-z]+|#\d+|#x[0-9a-f]+);/i.test(input)) {
    return input;
  }
  return richHtmlToPlainText(input);
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Turn legacy plain text into safe editor HTML, preserving line breaks. */
export function plainToHtml(plain: string | undefined | null): string {
  if (!plain) return '';
  const lines = String(plain).split(/\r?\n/);
  if (lines.length === 1) {
    return `<p>${escapeHtml(lines[0])}</p>`;
  }
  return lines.map((line) => `<p>${line ? escapeHtml(line) : '<br>'}</p>`).join('');
}

/** Remove empty editor scaffolding such as <p></p> or <p><br></p>. */
export function normalizeCleanHtml(raw: string | undefined | null): string {
  const clean = sanitizeRichHtml(raw || '');
  if (!clean) return '';
  const hasContent = richHtmlToPlainText(clean).length > 0 || /<img\b/i.test(clean);
  return hasContent ? clean : '';
}

export function derivedPlainFromHtml(cleanHtml: string): string {
  const plain = richHtmlToPlainText(cleanHtml);
  if (plain) return plain;
  return /<img\b/i.test(cleanHtml) ? 'Image' : '';
}

export function hasRichHtml(html: string | undefined | null, plain?: string | null): boolean {
  if (!html || !html.trim()) return false;
  const clean = sanitizeRichHtml(html);
  if (!clean) return false;
  if (html.trim() === (plain || '').trim()) return false;
  return true;
}

/**
 * Pick an HTML/plain pair for one field. Translation HTML if present wins,
 * then translation plain text, then base HTML, then base plain text.
 */
export function pickRichPair(params: {
  html?: string | null;
  plain?: string | null;
  translationHtml?: string | null;
  translationPlain?: string | null;
}): { html: string; plain: string } {
  const transHtml = params.translationHtml?.trim();
  if (transHtml) {
    return {
      html: transHtml,
      plain: params.translationPlain?.trim() || richHtmlToPlainText(transHtml),
    };
  }
  const transPlain = params.translationPlain?.trim();
  if (transPlain) return { html: '', plain: transPlain };
  const baseHtml = params.html?.trim() || '';
  if (baseHtml) {
    return { html: baseHtml, plain: params.plain?.trim() || richHtmlToPlainText(baseHtml) };
  }
  return { html: '', plain: params.plain || '' };
}

/**
 * Pick the localized HTML/plain pair for a field. HTML if present wins for the
 * matching language; otherwise the localized plain text; otherwise the base
 * HTML; otherwise the base plain text.
 */
export function pickLocalizedRich(params: {
  html?: string | null;
  plain?: string | null;
  translations?: Record<string, string | undefined> | null;
  translationsHtml?: Record<string, string | undefined> | null;
  language?: string | null;
}): { html: string; plain: string } {
  const lang = params.language || '';
  return pickRichPair({
    html: params.html,
    plain: params.plain,
    translationHtml: lang ? params.translationsHtml?.[lang] : '',
    translationPlain: lang ? params.translations?.[lang] : '',
  });
}

/** Resolve a survey-level system text override for one language. */
export function resolveSystemTextOverride(
  systemText: SurveySystemText | undefined,
  key: string,
  language?: string | null
): { html: string; plain: string } | null {
  const entry = systemText?.[key];
  if (!entry) return null;
  const picked = pickLocalizedRich({
    html: entry.html,
    plain: entry.text,
    translations: entry.translations,
    translationsHtml: entry.translationsHtml,
    language,
  });
  if (!picked.html.trim() && !picked.plain.trim()) return null;
  return picked;
}

const PIPED_TOKEN_RE =
  /\{(\d+)(?:\.([a-zA-Z_$][a-zA-Z0-9_$]*))?\}|\{([a-zA-Z_$][a-zA-Z0-9_$]*)(?:\.([a-zA-Z_$][a-zA-Z0-9_$]*))?\}/g;

/**
 * Resolve piped variables inside HTML text nodes only (never inside tags or
 * attributes), escaping resolved values so answers cannot inject markup.
 */
export function resolvePipedHtml(
  html: string,
  resolveToken: (token: string) => string
): string {
  if (!html || !html.includes('{')) return html;
  const parts = html.split(/(<[^>]*>)/g);
  return parts
    .map((part) => {
      if (!part || part.startsWith('<')) return part;
      return part.replace(PIPED_TOKEN_RE, (token) => escapeHtml(resolveToken(token)));
    })
    .join('');
}

/** Resolve piped variables in plain text. */
export function resolvePipedPlain(
  text: string,
  resolveToken: (token: string) => string
): string {
  if (!text || !text.includes('{')) return text;
  return text.replace(PIPED_TOKEN_RE, (token) => resolveToken(token));
}

/**
 * Rewrite rich HTML image sources for rendering: use cached offline data URLs
 * when available, otherwise resolve API media paths to the API origin.
 */
export function rewriteRichHtmlImages(
  html: string,
  cachedBySrc: Record<string, string>,
  resolveUrl: (url: string) => string
): string {
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    return tag.replace(/\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i, (match, _quoted, dq, sq) => {
      const src = (dq ?? sq ?? '').trim();
      if (!src || src.startsWith('data:') || src.startsWith('blob:')) return match;
      const replacement = cachedBySrc[src] || resolveUrl(src);
      return `src="${replacement.replace(/"/g, '&quot;')}"`;
    });
  });
}

export function extractRichHtmlImageSources(html: string): string[] {
  const srcs = new Set<string>();
  const re = /\bsrc\s*=\s*("([^"]*)"|'([^']*)')/gi;
  let tagMatch: RegExpExecArray | null;
  const imgRe = /<img\b[^>]*>/gi;
  while ((tagMatch = imgRe.exec(html))) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(tagMatch[0]))) {
      const src = (m[2] ?? m[3] ?? '').trim();
      if (src && !src.startsWith('data:') && !src.startsWith('blob:')) srcs.add(src);
    }
  }
  return Array.from(srcs);
}

/** Collect every rich HTML string inside a survey definition for offline media. */
export function collectRichTextHtmlStrings(definition: unknown): string[] {
  const out: string[] = [];
  const visit = (value: unknown): void => {
    if (!value) return;
    if (typeof value === 'string') {
      if (/<img\b/i.test(value)) out.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (typeof value === 'object') {
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (key === 'imageUrl' || key === 'yesImageUrl' || key === 'noImageUrl' || key === 'heatmapImageUrl') continue;
        visit(child);
      }
    }
  };
  visit(definition);
  return out;
}
