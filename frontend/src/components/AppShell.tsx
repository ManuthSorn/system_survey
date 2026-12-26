'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Braces, ClipboardList, FolderKanban, LogOut, Palette, ShieldCheck, Users } from 'lucide-react';
import { clearAuthSession, getStoredUser } from '@/lib/api';
import { useLanguage } from '@/lib/i18n';
import { AuthUser } from '@/lib/types';
import { LanguageSelector } from './LanguageSelector';
import { ThemeToggle } from './ThemeToggle';

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { t } = useLanguage();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const u = getStoredUser();
    if (!u) {
      router.replace('/login');
    } else {
      setUser(u);
      setChecked(true);
    }
  }, [router]);

  if (!checked || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        {t('common.loadingWorkspace')}
      </div>
    );
  }

  const handleLogout = () => {
    clearAuthSession();
    router.push('/login');
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <Link href="/projects" className="flex items-center gap-2 font-semibold text-slate-900">
              <ClipboardList className="h-5 w-5 text-indigo-600" />
              <span>{t('app.name')}</span>
            </Link>
            <nav className="flex items-center gap-1 text-sm">
              <Link
                href="/projects"
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                  pathname.startsWith('/projects') || pathname.startsWith('/questionnaires')
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <FolderKanban className="h-4 w-4" />
                {t('nav.projects')}
              </Link>
              <Link
                href="/templates"
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                  pathname.startsWith('/templates')
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Palette className="h-4 w-4" />
                Survey Templates
              </Link>
              <Link
                href="/public-functions"
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                  pathname.startsWith('/public-functions')
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Braces className="h-4 w-4" />
                Public Functions
              </Link>
              {user.role === 'SUPER_ADMIN' && (
                <>
                  <Link
                    href="/admin/users"
                    className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                      pathname.startsWith('/admin/users')
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Users className="h-4 w-4" />
                    {t('nav.users')}
                  </Link>
                  <Link
                    href="/admin/audit-logs"
                    className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                      pathname.startsWith('/admin/audit-logs')
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <ShieldCheck className="h-4 w-4" />
                    {t('nav.auditLogs')}
                  </Link>
                </>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <ThemeToggle />
            <LanguageSelector compact />
            <div className="hidden text-right sm:block">
              <div className="text-sm font-medium text-slate-800">{user.name}</div>
              <div className="text-xs text-slate-500">{user.role.replace('_', ' ')}</div>
            </div>
            <button
              onClick={handleLogout}
              className="flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">{t('nav.signOut')}</span>
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
