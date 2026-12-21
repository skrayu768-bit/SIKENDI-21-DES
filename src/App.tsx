import React from 'react';
import { AppStoreProvider, useAppStore } from './context/AppStore';
import { LoginScreen } from './components/LoginScreen';
import { LayoutShell } from './components/LayoutShell';
import { DashboardView } from './components/DashboardView';
import { DocumentManagementView } from './components/DocumentManagementView';
import { ReviewDokumenView } from './components/ReviewDokumenView';
import { ProjectView } from './components/ProjectView';
import { AccountsView } from './components/AccountsView';
import { TimesheetsView } from './components/TimesheetsView';
import { AuditLogView } from './components/AuditLogView';
import { DatabaseSyncView } from './components/DatabaseSyncView';
import { ToastContainer } from './components/ToastContainer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { canAccessModule } from './utils/documentLogic';

const PortalRouter: React.FC = () => {
  const { currentUser, activeModule } = useAppStore();

  if (!currentUser) {
    return (
      <>
        <LoginScreen />
        <ToastContainer />
      </>
    );
  }

  const isDirektur = currentUser.role === 'direktur';
  const safeModule = canAccessModule(currentUser, activeModule) ? activeModule : 'dashboard';
  const canViewAccounts = canAccessModule(currentUser, 'accounts');
  const canViewTimesheets = canAccessModule(currentUser, 'timesheets');
  const canViewAuditLog = canAccessModule(currentUser, 'audit_log');
  const canViewSyncDb = canAccessModule(currentUser, 'sync_db');

  return (
    <LayoutShell>
      {safeModule === 'dashboard' && <DashboardView />}
      {safeModule === 'documents' && <DocumentManagementView />}
      {safeModule === 'review_dokumen' && <ReviewDokumenView />}
      {safeModule === 'project' && <ProjectView />}
      {safeModule === 'accounts' &&
        (canViewAccounts ? (
          <AccountsView />
        ) : (
          <div className="glass-panel p-6 max-w-2xl border border-amber-200/80 bg-amber-50/70">
            <h2 className="text-sm font-bold text-slate-900">Akses Dibatasi</h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-700">
              {isDirektur
                ? 'Akun Direktur hanya memiliki akses lihat dan unduh'
                : 'Menu Daftar Akun hanya dapat diakses oleh Admin QR.'}
            </p>
          </div>
        ))}
      {safeModule === 'timesheets' && canViewTimesheets && <TimesheetsView />}
      {safeModule === 'audit_log' && canViewAuditLog && <AuditLogView />}
      {safeModule === 'sync_db' &&
        (canViewSyncDb ? (
          <DatabaseSyncView />
        ) : (
          <div className="glass-panel p-6 max-w-2xl border border-amber-200/80 bg-amber-50/70">
            <h2 className="text-sm font-bold text-slate-900">Akses Dibatasi</h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-700">
              {isDirektur
                ? 'Akun Direktur hanya memiliki akses lihat dan unduh'
                : 'Menu Sinkronisasi Database hanya dapat diakses oleh Admin QR.'}
            </p>
          </div>
        ))}
      <ToastContainer />
    </LayoutShell>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AppStoreProvider>
        <PortalRouter />
      </AppStoreProvider>
    </ErrorBoundary>
  );
}
