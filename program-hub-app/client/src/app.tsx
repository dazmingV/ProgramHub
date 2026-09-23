import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ROLE_SUBJECT, useAuth } from '@lark-apaas/client-toolkit/auth';

import Layout from './components/Layout';
import AdminDownloadsPage from './pages/AdminDownloadsPage/AdminDownloadsPage';
import AdminPage from './pages/AdminPage/AdminPage';
import DictionaryManagementPage from './pages/DictionaryManagementPage/DictionaryManagementPage';
import DownloadsPage from './pages/DownloadsPage/DownloadsPage';
import NotFound from './pages/NotFound/NotFound';
import ProgramDetailPage from './pages/ProgramDetailPage/ProgramDetailPage';
import ProgramMatchPage from './pages/ProgramMatchPage/ProgramMatchPage';
import ProgramSearchPage from './pages/ProgramSearchPage/ProgramSearchPage';
import PublishAdminPage from './pages/PublishAdminPage/PublishAdminPage';
import RoleManagementPage from './pages/RoleManagementPage/RoleManagementPage';
import { PROGRAM_ACCESS_ROLES, PROGRAM_ADMIN_ROLE } from '@shared/api.interface';

function ProtectedRoute({ children, roles }: { children: ReactNode; roles: readonly string[] }) {
  const { ability, isLoading } = useAuth();
  if (isLoading) return <div className="auth-loading">正在校验公司账号与程序中心权限…</div>;
  const allowed = roles.some((role) => ability.can(role, ROLE_SUBJECT));
  return allowed ? <>{children}</> : <Navigate to="/unauthorized" replace />;
}

const user = (children: ReactNode) => <ProtectedRoute roles={PROGRAM_ACCESS_ROLES}>{children}</ProtectedRoute>;
const admin = (children: ReactNode) => <ProtectedRoute roles={[PROGRAM_ADMIN_ROLE]}>{children}</ProtectedRoute>;

const RoutesComponent = () => {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={user(<ProgramMatchPage />)} />
        <Route path="programs" element={user(<ProgramSearchPage />)} />
        <Route path="programs/:programId" element={user(<ProgramDetailPage />)} />
        <Route path="downloads" element={user(<DownloadsPage />)} />
        <Route path="admin" element={admin(<AdminPage />)} />
        <Route path="admin/roles" element={admin(<RoleManagementPage />)} />
        <Route path="admin/dictionaries" element={admin(<DictionaryManagementPage />)} />
        <Route path="admin/downloads" element={admin(<AdminDownloadsPage />)} />
        <Route path="admin/publish" element={admin(<PublishAdminPage />)} />
        <Route path="unauthorized" element={<main className="page-container narrow-page"><div className="empty-state"><h1>暂无程序中心权限</h1><p>请联系管理员把你的公司飞书账号加入“程序中心用户”或“程序中心管理员”角色。</p></div></main>} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
};

export default RoutesComponent;
