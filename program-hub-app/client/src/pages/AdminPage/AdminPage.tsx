import { Link } from 'react-router-dom';
import { BookOpen, Download, GitBranch, Users } from 'lucide-react';

const entries = [
  { to: '/admin/roles', title: '账号与角色', description: '维护平台真实角色及其用户、部门和群组成员。', icon: Users },
  { to: '/admin/dictionaries', title: '配置字典', description: '维护客户、机型、管数、功能和模块的标准词项与别名。', icon: BookOpen },
  { to: '/admin/downloads', title: '全局下载记录', description: '查看所有用户发起的程序下载与可选 SN。', icon: Download },
  { to: '/admin/publish', title: '发布管理', description: '查看本地发布工具的批次、变更摘要与失败原因。', icon: GitBranch },
];

export default function AdminPage() {
  return (
    <main className="page-container">
      <div className="page-heading"><div><p className="eyebrow">管理后台</p><h1>程序中心管理</h1><p>账号授权以妙搭平台角色为准，程序业务库不保存角色副本。</p></div></div>
      <div className="admin-grid">
        {entries.map(({ to, title, description, icon: Icon }) => (
          <Link className="admin-card" to={to} key={to}><Icon /><div><h2>{title}</h2><p>{description}</p></div></Link>
        ))}
      </div>
    </main>
  );
}
