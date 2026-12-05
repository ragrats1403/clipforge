'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons';

const api = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
type SessionIdentity = { user: { displayName: string; emailVerifiedAt?: string | null }; session: { assurance?: string }; mfaEnrolled: boolean; workspaces: Array<{ role: string; workspace: { id: string; name: string } }> };

export function StatusBadge({ status }: { status: string }) {
  const tone = ['READY', 'COMPLETED'].includes(status) ? 'success' : ['FAILED', 'REJECTED'].includes(status) ? 'danger' : ['RUNNING', 'PROCESSING', 'UPLOADING'].includes(status) ? 'active' : ['CANCELLED'].includes(status) ? 'muted' : 'neutral';
  
  return <span className={`status status-${tone}`}><span className="status-dot" />{status.replaceAll('_', ' ')}</span>;
}

export function EmptyState({ icon = 'sparkles', title, body, action }: { icon?: Parameters<typeof Icon>[0]['name']; title: string; body: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon"><Icon name={icon} /></span><h3>{title}</h3><p>{body}</p>{action}</div>;
}

export function AppShell({ children, workspace, user = 'Creator', dev = false, onWorkspaceResolved }: { children: ReactNode; workspace?: string; user?: string; dev?: boolean; onWorkspaceResolved?: ((workspaceId: string) => void) | undefined }) {
  const pathname = usePathname(), [open, setOpen] = useState(false), [accountOpen, setAccountOpen] = useState(false), [identity, setIdentity] = useState<SessionIdentity | null>(null), [logoutPending, setLogoutPending] = useState(false), [logoutError, setLogoutError] = useState(''), accountRef = useRef<HTMLDivElement>(null), logoutRef = useRef<HTMLButtonElement>(null);
  const [mobile, setMobile] = useState(false), navRef = useRef<HTMLElement>(null), menuRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { const media = matchMedia('(max-width:900px)'), change = () => setMobile(media.matches); change(); media.addEventListener('change', change); return () => media.removeEventListener('change', change) }, []);
  useEffect(() => { if (!open || !mobile) return; const before = document.body.style.overflow; document.body.style.overflow = 'hidden'; const elements = () => Array.from(navRef.current?.querySelectorAll<HTMLElement>('a,button:not([disabled])') ?? []); elements()[0]?.focus(); const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !navRef.current?.querySelector('.account-menu')) { event.preventDefault(); setOpen(false) } if (event.key === 'Tab') { const all = elements(), first = all[0], last = all.at(-1); if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() } } }; addEventListener('keydown', key); return () => { document.body.style.overflow = before; removeEventListener('keydown', key); menuRef.current?.focus() } }, [open, mobile]);
  
  const selected = identity?.workspaces.find(item => item.workspace.id === workspace) ?? identity?.workspaces.find(item => item.workspace.id === localStorageSafe('clip-workspace')) ?? identity?.workspaces[0];
  const resolvedWorkspace = workspace || selected?.workspace.id || '', resolvedUser = dev ? user : identity?.user.displayName ?? user;
  const suffix = resolvedWorkspace ? `?workspace=${encodeURIComponent(resolvedWorkspace)}${dev ? `&user=${encodeURIComponent(resolvedUser)}` : ''}` : '';
  const restore = useCallback(async () => { if (dev) return; const response = await fetch(`${api}/auth/me`, { credentials: 'include' }); if (response.status === 401) { location.replace('/login'); return; } if (!response.ok) throw new Error('Unable to restore your session.'); const value = await response.json() as SessionIdentity; if (value.session.assurance === 'MFA_REQUIRED') { location.replace(!value.user.emailVerifiedAt ? '/verify-email' : value.mfaEnrolled ? '/auth/verify-2fa' : '/auth/setup-2fa'); return } setIdentity(value); const saved = localStorageSafe('clip-workspace'), resolved = value.workspaces.some(item => item.workspace.id === workspace) ? workspace : value.workspaces.some(item => item.workspace.id === saved) ? saved : value.workspaces[0]?.workspace.id ?? ''; if (resolved) { localStorage.setItem('clip-workspace', resolved); onWorkspaceResolved?.(resolved); } }, [dev, workspace, onWorkspaceResolved]);
  
  useEffect(() => { void restore().catch(() => setLogoutError('Unable to restore your session.')); const pageshow = (event: PageTransitionEvent) => { if (event.persisted) void restore() }; addEventListener('pageshow', pageshow); return () => removeEventListener('pageshow', pageshow) }, [restore]);
  useEffect(() => { if (!accountOpen) return; const close = (event: PointerEvent) => { if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false) }, escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setAccountOpen(false); accountRef.current?.querySelector<HTMLButtonElement>('.account-trigger')?.focus() } }; addEventListener('pointerdown', close); addEventListener('keydown', escape); logoutRef.current?.focus(); return () => { removeEventListener('pointerdown', close); removeEventListener('keydown', escape) } }, [accountOpen]);
  
  async function logout() { if (logoutPending) return; setLogoutPending(true); setLogoutError(''); try { const response = await fetch(`${api}/auth/logout`, { method: 'POST', credentials: 'include', headers: { origin: location.origin } }); if (!response.ok) throw new Error('Unable to log out. Please try again.'); localStorage.removeItem('clip-workspace'); setIdentity(null); location.replace('/login'); } catch (error) { setLogoutError(error instanceof Error ? error.message : 'Unable to log out. Please try again.'); setLogoutPending(false) } }
  
  return <div className="app-shell">
    <button ref={menuRef} className="mobile-menu icon-button" aria-expanded={open} aria-controls="creator-navigation" aria-label="Open navigation" onClick={() => setOpen(true)}><Icon name="menu" /></button>
    {open && <button className="nav-scrim" aria-label="Close navigation" onClick={() => setOpen(false)} />}
    <aside ref={navRef} id="creator-navigation" inert={mobile && !open} role={mobile && open ? 'dialog' : undefined} aria-modal={mobile && open ? true : undefined} aria-label="Workspace navigation" className={`sidebar ${open ? 'sidebar-open' : ''}`}>
      <div className="brand"><span className="brand-mark"><Icon name="sparkles" /></span><span><strong>ClipForge</strong><small>Creator Studio</small></span><button className="sidebar-close icon-button" aria-label="Close navigation" onClick={() => setOpen(false)}><Icon name="close" /></button></div>
      <nav aria-label="Primary navigation">
        <Link className={pathname.startsWith('/dashboard') ? 'active' : ''} href={`/dashboard${suffix}`}><Icon name="sparkles" />Overview</Link>
        <Link className={pathname.startsWith('/projects') ? 'active' : ''} href={`/projects${suffix}`}><Icon name="projects" />Projects</Link>
        <Link className={pathname.startsWith('/usage') ? 'active' : ''} href={`/usage${suffix}`}><Icon name="usage" />Usage & limits</Link>
        <Link className={pathname.startsWith('/pricing') ? 'active' : ''} href={`/pricing${suffix}`}><Icon name="sparkles" />Plans</Link>
        <Link className={pathname.startsWith('/security') ? 'active' : ''} href={`/security${suffix}`}><Icon name="check" />Account security</Link>
      </nav>
      <div className="sidebar-account" ref={accountRef}>
        {logoutError && <div className="account-error" role="alert">{logoutError}</div>}
        {accountOpen && !dev && <div className="account-menu" id="account-menu" role="menu"><button ref={logoutRef} role="menuitem" disabled={logoutPending} onClick={() => void logout()}><Icon name="logout" />{logoutPending ? 'Logging out…' : 'Log out'}</button></div>}
        <button className="sidebar-foot account-trigger" type="button" aria-haspopup="menu" aria-expanded={accountOpen} aria-controls="account-menu" onClick={() => !dev && setAccountOpen(value => !value)} disabled={dev}>
          <div className="avatar">{resolvedUser.slice(0, 1).toUpperCase()}</div><div className="identity"><strong>{dev ? 'Development workspace' : `Signed in as ${resolvedUser}`}</strong><span>{dev ? (resolvedWorkspace ? `${resolvedWorkspace.slice(0, 8)}…` : 'Workspace') : selected ? `${selected.workspace.name} · ${selected.role}` : 'Loading workspace…'}</span></div>{!dev && <Icon className="account-chevron" name="chevron" />}
        </button>
      </div>
    </aside>
    <div className="app-content" inert={mobile && open}>{children}</div>
  </div>;
}

function localStorageSafe(key: string) { return typeof localStorage === 'undefined' ? '' : localStorage.getItem(key) ?? '' }

export function PageHeader({ eyebrow, title, description, actions, status }: { eyebrow?: string; title: string; description?: string; actions?: ReactNode; status?: string }) {
  return <header className="page-header"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<div className="title-row"><h1>{title}</h1>{status && <StatusBadge status={status} />}</div>{description && <p className="page-description">{description}</p>}</div>{actions && <div className="header-actions">{actions}</div>}</header>;
}

export function Alert({ children, kind = 'error' }: { children: ReactNode; kind?: 'error' | 'success' | 'info' }) {
  return <div className={`alert alert-${kind}`} role={kind === 'error' ? 'alert' : 'status'}><Icon name={kind === 'error' ? 'alert' : kind === 'success' ? 'check' : 'clock'} /><span>{children}</span></div>;
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return <div className="skeleton" aria-label="Loading">{Array.from({ length: lines }, (_, i) => <span key={i} />)}</div>;
}
