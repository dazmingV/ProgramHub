import { Boxes, Download, Search, Settings } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import { CanRole } from '@lark-apaas/client-toolkit/auth';

import { PROGRAM_ADMIN_ROLE } from '@shared/api.interface';

const Layout = () => {
  return (
    <div className="app-shell">
      <header className="app-header">
        <NavLink to="/" className="brand"><span className="brand-mark">PH</span><span><strong>程序中心</strong><small>ProgramHub</small></span></NavLink>
        <nav aria-label="主导航">
          <NavLink to="/" end><Boxes />配置匹配</NavLink>
          <NavLink to="/programs"><Search />全部程序</NavLink>
          <NavLink to="/downloads"><Download />我的下载</NavLink>
          <CanRole roles={[PROGRAM_ADMIN_ROLE]} fallback={null}><NavLink to="/admin"><Settings />管理后台</NavLink></CanRole>
        </nav>
      </header>
      <div className="app-content"><Outlet /></div>
    </div>
  );
};

export default Layout;
