import sanitizeHtml from 'sanitize-html';
import {
  QuestionDef,
  QuestionnaireDefinition,
  QuestionOption,
  RichTextOverride,
  SectionDef,
  SurveySystemText,
} from '../types/survey';

/**
 * Rich-text storage and sanitization helpers.
 *
 * Rich text is stored as sanitized HTML in companion `*Html` fields while the
 * legacy plain-text fields remain the canonical source for scripts, logic,
 * exports and fallback rendering. Every HTML value is sanitized and its plain
 * mirror is kept in sync before a definition is stored or returned.
 */

export const RICH_TEXT_MAX_LENGTH = 700000;

const COLOR_RE =
  /^(?:#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\(\s*\d{1,3}(?:deg)?\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-z]{3,20})$/i;
const FONT_FAMILY_RE = /^[a-zA-Z0-9\s,'"\-_.]{1,300}$/;
const SIZE_RE = /^\d+(?:\.\d+)?(?:px|pt|em|rem|%|vh|vw)?$/i;
const LINE_HEIGHT_RE = /^(?:\d+(?:\.\d+)?(?:px|pt|em|rem|%)?|normal)$/i;
const ALIGN_RE = /^(?:left|center|right|justify)$/i;

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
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
  ],
  allowedAttributes: {
    '*': ['style'],
    a: ['href', 'target', 'rel', 'title'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    ol: ['start'],
    mark: ['data-color'],
  },
  allowedStyles: {
    '*': {
      color: [COLOR_RE],
      'background-color': [COLOR_RE],
      'font-family': [FONT_FAMILY_RE],
      'font-size': [SIZE_RE],
      'line-height': [LINE_HEIGHT_RE],
      'text-align': [ALIGN_RE],
    },
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: {
    a: ['http', 'https', 'mailto', 'tel'],
    img: ['http', 'https', 'data'],
  },
  allowedSchemesAppliedToAttributes: ['href', 'src'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript'],
  transformTags: {
    a: (tagName, attribs) => {
      const href = (attribs.href || '').trim();
      const safeHref = /^\s*(?:javascript|vbscript|data):/i.test(href) ? '' : href;
      return {
        tagName,
        attribs: {
          ...(safeHref ? { href: safeHref } : {}),
          ...(attribs.title ? { title: attribs.title } : {}),
          target: '_blank',
          rel: 'noopener noreferrer nofollow',
        },
      };
    },
    img: (tagName, attribs) => {
      const src = (attribs.src || '').trim();
      const allowedSrc =
        /^https?:\/\//i.test(src) ||
        /^\/[^/]/.test(src) ||
        /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,/i.test(src)
          ? src
          : '';
      if (!allowedSrc) {
        return { tagName: 'span', attribs: {} };
      }
      return {
        tagName,
        attribs: {
          src: allowedSrc,
          ...(attribs.alt ? { alt: attribs.alt } : {}),
          ...(attribs.title ? { title: attribs.title } : {}),
          ...(attribs.width && /^\d{1,4}$/.test(attribs.width) ? { width: attribs.width } : {}),
          ...(attribs.height && /^\d{1,4}$/.test(attribs.height) ? { height: attribs.height } : {}),
        },
      };
    },
  },
};

function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(Math.min(code, 0x10ffff)) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(Math.min(code, 0x10ffff)) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

/** Sanitize untrusted HTML into the supported rich-text subset. */
export function sanitizeRichHtml(input: unknown): string {
  if (typeof input !== 'string') return '';
  const raw = input.trim();
  if (!raw) return '';
  const clean = sanitizeHtml(raw.slice(0, RICH_TEXT_MAX_LENGTH), SANITIZE_OPTIONS).trim();
  if (!clean) return '';
  // Drop empty editor scaffolding such as <p></p> or <p><br></p>.
  if (!richHtmlToPlainText(clean).length && !hasImageTag(clean)) return '';
  return clean;
}

/** Convert rich HTML to a readable single plain-text string. */
export function richHtmlToPlainText(input: unknown): string {
  if (typeof input !== 'string' || !input.trim()) return '';
  const withBreaks = input
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote|pre|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ');
  const decoded = decodeEntities(withBreaks)
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return decoded;
}

/**
 * Strip rich HTML features for exports/reports. Plain strings that merely
 * contain a literal `<` (e.g. "less than 5") are preserved.
 */
export function stripRichText(input: unknown): string {
  if (typeof input !== 'string') return '';
  if (!/<[a-z!/][^>]*>/i.test(input) && !/&(?:[a-z]+|#\d+|#x[0-9a-f]+);/i.test(input)) {
    return input;
  }
  return richHtmlToPlainText(input);
}

function hasImageTag(html: string): boolean {
  return /<img\b/i.test(html);
}

function syncPair(
  record: Record<string, unknown>,
  plainKey: string,
  htmlKey: string,
  fallbackPlain = ''
): void {
  const hasHtml = Object.prototype.hasOwnProperty.call(record, htmlKey);
  const rawHtml = record[htmlKey];
  if (!hasHtml || rawHtml === undefined || rawHtml === null || rawHtml === '') {
    delete record[htmlKey];
    return;
  }
  if (typeof rawHtml !== 'string') {
    delete record[htmlKey];
    return;
  }
  const clean = sanitizeRichHtml(rawHtml);
  if (!clean) {
    delete record[htmlKey];
    return;
  }
  record[htmlKey] = clean;
  const existing = typeof record[plainKey] === 'string' ? (record[plainKey] as string) : fallbackPlain;
  const derived = richHtmlToPlainText(clean);
  record[plainKey] = derived || existing || (hasImageTag(clean) ? 'Image' : '');
}

function syncTranslationMaps(
  record: Record<string, unknown>,
  plainKey: string,
  htmlKey: string
): void {
  const rawHtmlMap = record[htmlKey];
  if (!rawHtmlMap || typeof rawHtmlMap !== 'object' || Array.isArray(rawHtmlMap)) {
    delete record[htmlKey];
    return;
  }
  const existingPlain =
    record[plainKey] && typeof record[plainKey] === 'object' && !Array.isArray(record[plainKey])
      ? { ...(record[plainKey] as Record<string, string>) }
      : {};
  const nextHtml: Record<string, string> = {};
  for (const [lang, rawHtml] of Object.entries(rawHtmlMap as Record<string, unknown>)) {
    if (typeof rawHtml !== 'string') continue;
    const clean = sanitizeRichHtml(rawHtml);
    if (!clean) continue;
    nextHtml[lang] = clean;
    const derived = richHtmlToPlainText(clean);
    existingPlain[lang] = derived || existingPlain[lang] || (hasImageTag(clean) ? 'Image' : '');
  }
  if (Object.keys(nextHtml).length > 0) {
    record[htmlKey] = nextHtml;
    record[plainKey] = existingPlain;
  } else {
    delete record[htmlKey];
  }
}

function sanitizeOption(opt: QuestionOption): void {
  if (!opt || typeof opt !== 'object') return;
  const rec = opt as unknown as Record<string, unknown>;
  syncPair(rec, 'label', 'labelHtml');
  syncTranslationMaps(rec, 'translations', 'translationsHtml');
}

function sanitizeRule(rule: Record<string, unknown>): void {
  syncPair(rule, 'message', 'messageHtml', '');
  syncTranslationMaps(rule, 'messageTranslations', 'messageTranslationsHtml');
}

function sanitizeSpecialAnswers(list: unknown): void {
  if (!Array.isArray(list)) return;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    syncPair(rec, 'label', 'labelHtml');
    syncTranslationMaps(rec, 'translations', 'translationsHtml');
  }
}

function sanitizeQuestion(q: QuestionDef): void {
  if (!q || typeof q !== 'object') return;
  const rec = q as unknown as Record<string, unknown>;
  syncPair(rec, 'label', 'labelHtml');
  syncPair(rec, 'helpText', 'helpTextHtml');
  for (const opt of q.options || []) sanitizeOption(opt);
  for (const row of q.gridRows || []) sanitizeOption(row);
  for (const col of q.gridColumns || []) sanitizeOption(col);
  sanitizeSpecialAnswers(q.specialAnswers);

  if (q.translations && typeof q.translations === 'object') {
    for (const trans of Object.values(q.translations)) {
      if (!trans || typeof trans !== 'object') continue;
      const trec = trans as unknown as Record<string, unknown>;
      syncPair(trec, 'label', 'labelHtml');
      syncPair(trec, 'helpText', 'helpTextHtml');
    }
  }

  if (q.validation && typeof q.validation === 'object') {
    const vrec = q.validation as unknown as Record<string, unknown>;
    syncPair(vrec, 'customErrorMessage', 'customErrorMessageHtml');
    syncTranslationMaps(vrec, 'customErrorTranslations', 'customErrorTranslationsHtml');
    if (Array.isArray(q.validation.rules)) {
      for (const rule of q.validation.rules) {
        if (rule && typeof rule === 'object') sanitizeRule(rule as unknown as Record<string, unknown>);
      }
    }
  }
}

function sanitizeSection(section: SectionDef): void {
  if (!section || typeof section !== 'object') return;
  const rec = section as unknown as Record<string, unknown>;
  syncPair(rec, 'title', 'titleHtml');
  syncPair(rec, 'description', 'descriptionHtml');
  if (section.translations && typeof section.translations === 'object') {
    for (const trans of Object.values(section.translations)) {
      if (!trans || typeof trans !== 'object') continue;
      const trec = trans as unknown as Record<string, unknown>;
      syncPair(trec, 'title', 'titleHtml');
      syncPair(trec, 'description', 'descriptionHtml');
    }
  }
  if (Array.isArray(section.validationRules)) {
    for (const rule of section.validationRules) {
      if (rule && typeof rule === 'object') sanitizeRule(rule as unknown as Record<string, unknown>);
    }
  }
  if (Array.isArray(section.questions)) {
    for (const q of section.questions) sanitizeQuestion(q);
  }
}

function sanitizeSystemTextEntry(entry: RichTextOverride): void {
  const rec = entry as unknown as Record<string, unknown>;
  syncPair(rec, 'text', 'html');
  syncTranslationMaps(rec, 'translations', 'translationsHtml');
}

function sanitizeSystemText(systemText: SurveySystemText): void {
  for (const [key, entry] of Object.entries(systemText)) {
    if (!entry || typeof entry !== 'object') {
      delete systemText[key];
      continue;
    }
    sanitizeSystemTextEntry(entry);
    if (!entry.html && !entry.text && !entry.translationsHtml && !entry.translations) {
      delete systemText[key];
    }
  }
}

/**
 * Sanitize every rich-text field in a questionnaire definition and sync plain
 * mirrors. Safe to call repeatedly; mutates and returns the definition.
 */
export function sanitizeQuestionnaireDefinition<T extends QuestionnaireDefinition>(definition: T): T {
  if (!definition || typeof definition !== 'object') return definition;
  const rec = definition as unknown as Record<string, unknown>;

  // Survey-level welcome / thank-you text. Default title/description/thank-you
  // plain strings live on the questionnaire row; only HTML is stored here.
  for (const htmlKey of ['titleHtml', 'descriptionHtml', 'thankYouHtml']) {
    const raw = rec[htmlKey];
    if (typeof raw === 'string') {
      const clean = sanitizeRichHtml(raw);
      if (clean) rec[htmlKey] = clean;
      else delete rec[htmlKey];
    } else {
      delete rec[htmlKey];
    }
  }
  syncTranslationMaps(rec, 'titleTranslations', 'titleTranslationsHtml');
  syncTranslationMaps(rec, 'descriptionTranslations', 'descriptionTranslationsHtml');
  syncTranslationMaps(rec, 'thankYouTranslations', 'thankYouTranslationsHtml');

  if (definition.systemText && typeof definition.systemText === 'object') {
    sanitizeSystemText(definition.systemText);
  }

  if (definition.scoring && typeof definition.scoring === 'object') {
    const srec = definition.scoring as unknown as Record<string, unknown>;
    syncPair(srec, 'passMessage', 'passMessageHtml');
    syncPair(srec, 'failMessage', 'failMessageHtml');
  }

  if (Array.isArray(definition.sections)) {
    for (const section of definition.sections) sanitizeSection(section);
  }
  return definition;
}

/** Resolve a possibly-localized rich override to an HTML/plain pair. */
export function pickRichOverride(
  entry: RichTextOverride | undefined,
  language: string | undefined,
  fallback = ''
): { plain: string; html: string } {
  if (!entry) return { plain: fallback, html: '' };
  const lang = language || '';
  const langHtml = lang ? entry.translationsHtml?.[lang]?.trim() : '';
  if (langHtml) return { plain: entry.translations?.[lang] || richHtmlToPlainText(langHtml), html: langHtml };
  const langText = lang ? entry.translations?.[lang]?.trim() : '';
  if (langText) return { plain: langText, html: '' };
  if (entry.html?.trim()) return { plain: entry.text || richHtmlToPlainText(entry.html), html: entry.html };
  if (entry.text?.trim()) return { plain: entry.text, html: '' };
  return { plain: fallback, html: '' };
}

/** Resolve a system-text override for one language; empty when not overridden. */
export function resolveSystemText(
  systemText: SurveySystemText | undefined,
  key: keyof SurveySystemText | string,
  language?: string
): { plain: string; html: string } | null {
  const entry = systemText?.[key];
  if (!entry) return null;
  const picked = pickRichOverride(entry, language, '');
  if (!picked.plain.trim() && !picked.html.trim()) return null;
  return picked;
}
