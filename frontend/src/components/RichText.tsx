'use client';

import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties, ElementType, ReactNode } from 'react';
import { getCachedMediaDataUrl, resolveApiMediaUrl } from '@/lib/offlineCache';
import {
  extractRichHtmlImageSources,
  resolvePipedHtml,
  resolvePipedPlain,
  rewriteRichHtmlImages,
  sanitizeRichHtml,
} from '@/lib/richText';

interface RichTextProps {
  /** Sanitized/untrusted rich HTML; sanitized again before rendering. */
  html?: string | null;
  /** Plain-text fallback (used when no HTML exists). */
  text?: string | null;
  /** Element wrapper tag, defaults to div. */
  as?: ElementType;
  /** Render as inline content (unwraps paragraph wrappers) for buttons/labels. */
  inline?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Resolve one piped token like "{Q1}" to a display value. */
  resolveToken?: (token: string) => string;
  fallback?: ReactNode;
  id?: string;
  title?: string;
}

/**
 * Shared rich-text renderer used by the builder preview and the live survey.
 * Template/theme styles apply as defaults; only inline rich formatting stored
 * for this text overrides individual spans.
 */
export function RichText({
  html,
  text,
  as: Tag = 'div',
  inline = false,
  className = '',
  style,
  resolveToken,
  fallback,
  id,
  title,
}: RichTextProps) {
  const safeHtml = useMemo(() => {
    const raw = html || '';
    if (!raw.trim()) return '';
    const piped = resolveToken ? resolvePipedHtml(raw, resolveToken) : raw;
    return sanitizeRichHtml(piped);
  }, [html, resolveToken]);

  const syncHtml = useMemo(() => {
    if (!safeHtml) return '';
    const srcs = extractRichHtmlImageSources(safeHtml);
    if (srcs.length === 0) return safeHtml;
    return rewriteRichHtmlImages(safeHtml, {}, resolveApiMediaUrl);
  }, [safeHtml]);

  const [offlineResult, setOfflineResult] = useState<{ source: string; html: string } | null>(null);

  useEffect(() => {
    if (!safeHtml) return;
    const srcs = extractRichHtmlImageSources(safeHtml);
    if (srcs.length === 0) return;
    let cancelled = false;
    const cached: Record<string, string> = {};
    Promise.all(
      srcs.map(async (src) => {
        try {
          const data = await getCachedMediaDataUrl(src);
          if (data && data.startsWith('data:')) cached[src] = data;
        } catch {
          // ignore offline cache lookup failures
        }
      })
    ).then(() => {
      if (cancelled) return;
      const hasAny = Object.keys(cached).length > 0;
      setOfflineResult({
        source: safeHtml,
        html: hasAny ? rewriteRichHtmlImages(safeHtml, cached, resolveApiMediaUrl) : syncHtml,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [safeHtml, syncHtml]);

  const renderedHtml =
    offlineResult && offlineResult.source === safeHtml ? offlineResult.html : syncHtml;

  const finalHtml = inline
    ? renderedHtml.replace(/<\/?(?:p|div)(?:\s[^>]*)?>/gi, '')
    : renderedHtml;

  if (!finalHtml) {
    const plain = resolveToken && text ? resolvePipedPlain(text, resolveToken) : text || '';
    if (!plain && fallback === undefined) return null;
    return (
      <Tag
        id={id}
        title={title}
        className={`${className} whitespace-pre-wrap`.trim()}
        style={style}
      >
        {plain || fallback}
      </Tag>
    );
  }

  return (
    <Tag
      id={id}
      title={title}
      className={`rich-text-content ${className}`.trim()}
      style={style}
      dangerouslySetInnerHTML={{ __html: finalHtml }}
    />
  );
}
