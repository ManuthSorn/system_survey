'use client';

import { useState } from 'react';
import { Pencil } from 'lucide-react';
import { RichTextEditor, type RichTextEditorSaveValue } from './RichTextEditor';

export interface RichTextEditButtonProps {
  /** Modal heading and accessible label. */
  title: string;
  /** Button text; defaults to "Edit Text". */
  label?: string;
  html?: string;
  plain?: string;
  translationsHtml?: Record<string, string>;
  translationsPlain?: Record<string, string>;
  defaultLanguage?: string;
  supportedLanguages?: string[];
  /** Current builder language ('default' or a language code). */
  initialLanguage?: string;
  canEdit?: boolean;
  questionnaireId?: string;
  className?: string;
  onSave: (value: RichTextEditorSaveValue) => void;
}

/**
 * Standard "Edit Text" button + rich editor modal used across builder fields.
 * Each button opens an independent editor with live preview, language tabs,
 * visual/source sync and paste cleanup.
 */
export function RichTextEditButton({
  title,
  label = 'Edit Text',
  html,
  plain,
  translationsHtml,
  translationsPlain,
  defaultLanguage = 'en',
  supportedLanguages = [],
  initialLanguage = 'default',
  canEdit = true,
  questionnaireId,
  className = '',
  onSave,
}: RichTextEditButtonProps) {
  const [open, setOpen] = useState(false);

  if (!canEdit) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={`Edit ${title.toLowerCase()} with formatting`}
        className={`inline-flex shrink-0 items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100 ${className}`}
      >
        <Pencil className="h-3 w-3" />
        {label}
      </button>
      {open && (
        <RichTextEditor
          title={title}
          html={html || ''}
          plain={plain || ''}
          translationsHtml={translationsHtml}
          translationsPlain={translationsPlain}
          defaultLanguage={defaultLanguage}
          supportedLanguages={supportedLanguages}
          initialLanguage={initialLanguage}
          canEdit={canEdit}
          questionnaireId={questionnaireId}
          onSave={(value) => {
            onSave(value);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
