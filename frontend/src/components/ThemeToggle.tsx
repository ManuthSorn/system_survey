'use client';

import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

const STORAGE_KEY = 'sv-theme';

export function ThemeToggle({ className = '' }: { className?: string }) {
  const [dark, setDark] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    setDark(document.documentElement.classList.contains('dark'));
    const onThemeChange = (event: Event) => {
      const detail = (event as CustomEvent<{ dark?: boolean }>).detail;
      setDark(typeof detail?.dark === 'boolean' ? detail.dark : document.documentElement.classList.contains('dark'));
    };
    window.addEventListener('sv-theme-change', onThemeChange);
    return () => window.removeEventListener('sv-theme-change', onThemeChange);
  }, []);

  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem(STORAGE_KEY, next ? 'dark' : 'light');
    } catch {
      // Ignore storage failures (private mode / disabled storage).
    }
    setDark(next);
    window.dispatchEvent(new CustomEvent('sv-theme-change', { detail: { dark: next } }));
  };

  return (
    <button
      type="button"
      onClick={toggle}
      title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      aria-pressed={mounted ? dark : undefined}
      className={`rounded-md border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-100 ${className}`}
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}
