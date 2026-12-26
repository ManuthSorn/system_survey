'use client';

import { useEffect, useMemo, useRef } from 'react';
import { buildJsConfig, TemplateModel } from '@/lib/templateModel';

interface TemplateSandboxProps {
  model: TemplateModel;
  customJs: string;
}

const ALLOWED_EFFECTS = new Set(['fade', 'slide-left', 'slide-right', 'zoom', 'none']);

/**
 * Runs template custom JavaScript inside a sandboxed iframe with an opaque origin.
 * The script cannot access the parent DOM, localStorage, cookies, JWT tokens or admin APIs.
 * Errors are caught inside the sandbox and reported to the parent via postMessage only.
 */
export function TemplateSandbox({ model, customJs }: TemplateSandboxProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const source = useMemo(() => {
    if (!customJs.trim()) return '';
    const config = JSON.stringify(buildJsConfig(model)).replace(/</g, '\\u003c');
    const userCode = customJs.replace(/<\/script/gi, '<\\/script');
    const boot = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
</head><body><script>
window.SurveyTemplateConfig = ${config};
(function () {
  function report(type, message) {
    try { parent.postMessage({ source: 'sv-template-runtime', type: type, message: String(message || '') }, '*'); } catch (e) {}
  }
  window.SurveyTemplateBridge = {
    emit: function (name, payload) {
      var safeName = String(name || '').slice(0, 60);
      parent.postMessage({ source: 'sv-template-runtime', type: 'sv-effect', name: safeName, payload: payload && typeof payload === 'object' ? payload : {} }, '*');
    },
    animate: function (effect, options) {
      var safeEffect = String(effect || 'none');
      parent.postMessage({ source: 'sv-template-runtime', type: 'sv-effect', name: 'animate', payload: { effect: safeEffect, options: options || {} } }, '*');
    }
  };
  window.addEventListener('error', function (e) { report('error', e.message); });
  window.addEventListener('unhandledrejection', function (e) { report('error', e.reason); });
  try {
    ${userCode}
  } catch (err) {
    report('error', err && err.message ? err.message : err);
  }
})();
</script></body></html>`;
    return boot;
  }, [model, customJs]);

  useEffect(() => {
    if (!source) return;
    const handler = (event: MessageEvent) => {
      if (iframeRef.current?.contentWindow && event.source !== iframeRef.current.contentWindow) {
        return;
      }
      const data = event.data as
        | { source?: string; type?: string; message?: string; name?: string; payload?: Record<string, unknown> }
        | undefined;
      if (!data || data.source !== 'sv-template-runtime') return;
      if (data.type === 'error') {
        // Script errors are isolated and must never stop the respondent.
        console.warn('[Template sandbox]', data.message);
      }
      if (data.type === 'sv-effect' && data.name === 'animate') {
        const effect = String(data.payload?.effect || 'none');
        if (ALLOWED_EFFECTS.has(effect)) {
          window.dispatchEvent(new CustomEvent('sv-template-animate', { detail: { effect } }));
        }
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [source]);

  if (!source) return null;
  return (
    <iframe
      ref={iframeRef}
      sandbox="allow-scripts"
      srcDoc={source}
      title="Survey template script sandbox"
      aria-hidden="true"
      tabIndex={-1}
      style={{ display: 'none' }}
    />
  );
}
