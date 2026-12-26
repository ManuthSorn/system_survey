'use client';

import { Globe } from 'lucide-react';
import { isValidLanguageCode, LANGUAGES, LanguageCode, useLanguage } from '@/lib/i18n';

interface LanguageSelectorProps {
  value?: LanguageCode;
  onChange?: (lang: LanguageCode) => void;
  allowedCodes?: string[];
  compact?: boolean;
}

export function LanguageSelector({
  value,
  onChange,
  allowedCodes,
  compact = false,
}: LanguageSelectorProps) {
  const { language, setLanguage, t } = useLanguage();
  const activeValue = value ?? language;
  const handleChange = onChange ?? setLanguage;

  const options =
    allowedCodes && allowedCodes.length > 0
      ? LANGUAGES.filter((l) => allowedCodes.includes(l.code))
      : LANGUAGES;

  const displayOptions = options.length > 0 ? options : LANGUAGES;

  return (
    <div className="inline-flex items-center gap-1.5">
      <Globe className="h-4 w-4 text-slate-500 shrink-0" />
      <select
        aria-label={t('common.language')}
        value={activeValue}
        onChange={(e) => {
          if (isValidLanguageCode(e.target.value)) {
            handleChange(e.target.value);
          }
        }}
        className={`rounded-md border border-slate-200 bg-white text-slate-700 focus:border-indigo-500 focus:outline-none ${
          compact ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5 text-sm'
        }`}
      >
        {displayOptions.map((lang) => (
          <option key={lang.code} value={lang.code}>
            {lang.nativeName}
          </option>
        ))}
      </select>
    </div>
  );
}
