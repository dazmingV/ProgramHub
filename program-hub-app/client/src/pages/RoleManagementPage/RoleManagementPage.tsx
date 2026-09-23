import { useEffect, useState } from 'react';
import { MoreHorizontal, ShieldCheck } from 'lucide-react';
import { Table, type TableProps } from '@lark-apaas/client-toolkit/antd-table';
import { toast } from 'sonner';

import {
  addRoleMembers,
  createRole,
  deleteRole,
  getRoles,
  removeRoleMembers,
  updateRole,
} from '@/api';
import { UserSelect } from '@/components/business-ui/user-select';
import { DepartmentSelect, type DepartmentValue as Department } from '@/components/business-ui/department-select';
import { ChatSelect, type Chat } from '@/components/business-ui/chat-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import type { ForceRoleDTO, MemberMutationData, RoleMemberDTO } from '@shared/api.interface';
import { PROGRAM_ADMIN_ROLE, PROGRAM_USER_ROLE } from '@shared/api.interface';

const REQUIRED_ROLES = new Set([PROGRAM_USER_ROLE, PROGRAM_ADMIN_ROLE]);

const i18nName = (name?: Record<string, string>) => name?.zh_cn ?? name?.en_us ?? '--';

const hasMutation = (members: MemberMutationData) =>
  (members.userList?.length ?? 0) > 0 ||
  (members.departmentList?.length ?? 0) > 0 ||
  (members.groupChatList?.length ?? 0) > 0 ||
  members.isContainsAdmin === true;

function MemberSummary({ members }: { members?: RoleMemberDTO }) {
  const labels = [
    members?.allEmployees ? '企业全员' : undefined,
    members?.public ? '互联网公开' : undefined,
    members?.presetGroup?.isContainsAdmin ? '应用开发者' : undefined,
    ...(members?.userList ?? []).map((user) => i18nName(user.name)),
    ...(members?.departmentList ?? []).map((department) => i18nName(department.name)),
    ...(members?.groupChatList ?? []).map((chat) => i18nName(chat.name)),
  ].filter((label): label is string => label !== undefined);
  if (labels.length === 0) return <span className="subtle">--</span>;
  return <div className="member-summary">{labels.slice(0, 3).map((label) => <Badge variant="secondary" key={label}>{label}</Badge>)}{labels.length > 3 && <Badge>+{labels.length - 3}</Badge>}</div>;
}

interface RoleForm {
  bizID: string;
  name: string;
  description: string;
}

export default function RoleManagementPage() {
  const [roles, setRoles] = useState<ForceRoleDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [roleForm, setRoleForm] = useState<RoleForm>();
  const [memberRole, setMemberRole] = useState<ForceRoleDTO>();
  const [memberUserIds, setMemberUserIds] = useState<string[]>([]);
  const [memberDepartments, setMemberDepartments] = useState<Department[]>([]);
  const [memberChats, setMemberChats] = useState<Chat[]>([]);
  const [containsDeveloper, setContainsDeveloper] = useState(false);
  const [deletingRole, setDeletingRole] = useState<ForceRoleDTO>();

  const load = async (initial = false) => {
    if (initial) setLoading(true);
    try { setRoles(await getRoles()); } catch (cause) { toast.error((cause as Error).message); }
    finally { if (initial) setLoading(false); }
  };
  useEffect(() => { void load(true); }, []);

  const openMembers = (role: ForceRoleDTO) => {
    const members = role.roleMembers;
    setMemberRole(role);
    setMemberUserIds((members?.userList ?? []).flatMap((user) => user.userID ? [user.userID] : []));
    setMemberDepartments((members?.departmentList ?? []).flatMap((department) => department.id ? [{ id: department.id, name: i18nName(department.name), raw: undefined }] : []));
    setMemberChats((members?.groupChatList ?? []).flatMap((chat) => chat.chatID ? [{ id: chat.chatID, name: i18nName(chat.name), avatar: chat.avatar ?? '#1456F0', raw: undefined }] : []));
    setContainsDeveloper(members?.presetGroup?.isContainsAdmin ?? false);
  };

  const saveMembers = async () => {
    const bizID = memberRole?.bizID;
    if (memberRole === undefined || bizID === undefined) return;
    if (bizID === PROGRAM_ADMIN_ROLE && memberUserIds.length === 0 && memberDepartments.length === 0 && memberChats.length === 0 && !containsDeveloper) {
      toast.error('管理员角色必须至少保留一名成员或应用开发者');
      return;
    }
    const current = memberRole.roleMembers;
    const currentUsers = new Set((current?.userList ?? []).flatMap((user) => user.userID ? [user.userID] : []));
    const currentDepartments = new Set((current?.departmentList ?? []).flatMap((department) => department.id ? [department.id] : []));
    const currentChats = new Set((current?.groupChatList ?? []).flatMap((chat) => chat.chatID ? [chat.chatID] : []));
    const nextUsers = new Set(memberUserIds);
    const nextDepartments = new Set(memberDepartments.map((department) => department.id));
    const nextChats = new Set(memberChats.map((chat) => chat.id));
    const add: MemberMutationData = {
      userList: [...nextUsers].filter((id) => !currentUsers.has(id)).map((userID) => ({ userID })),
      departmentList: [...nextDepartments].filter((id) => !currentDepartments.has(id)).map((id) => ({ id })),
      groupChatList: [...nextChats].filter((id) => !currentChats.has(id)).map((chatID) => ({ chatID })),
      isContainsAdmin: containsDeveloper && !(current?.presetGroup?.isContainsAdmin ?? false),
    };
    const remove: MemberMutationData = {
      userList: [...currentUsers].filter((id) => !nextUsers.has(id)).map((userID) => ({ userID })),
      departmentList: [...currentDepartments].filter((id) => !nextDepartments.has(id)).map((id) => ({ id })),
      groupChatList: [...currentChats].filter((id) => !nextChats.has(id)).map((chatID) => ({ chatID })),
      isContainsAdmin: !containsDeveloper && (current?.presetGroup?.isContainsAdmin ?? false),
    };
    try {
      if (hasMutation(add)) await addRoleMembers(bizID, { members: add });
      if (hasMutation(remove)) await removeRoleMembers(bizID, { members: remove });
      toast.success('角色成员已保存');
      setMemberRole(undefined);
      await load();
    } catch (cause) { toast.error((cause as Error).message); }
  };

  const saveRole = async () => {
    if (roleForm === undefined) return;
    try {
      const exists = roles.some((role) => role.bizID === roleForm.bizID);
      if (exists) await updateRole(roleForm.bizID, { role: { name: roleForm.name, description: roleForm.description } });
      else await createRole({ role: { name: roleForm.name, bizID: roleForm.bizID, description: roleForm.description } });
      toast.success('角色已保存');
      setRoleForm(undefined);
      await load();
    } catch (cause) { toast.error((cause as Error).message); }
  };

  const removeRole = async (role: ForceRoleDTO) => {
    if (!role.bizID || REQUIRED_ROLES.has(role.bizID)) return toast.error('程序中心必需角色不能删除');
    if (role.roleMembers?.allEmployees || role.roleMembers?.public) return toast.error('包含企业全员或互联网公开的角色不支持删除');
    try { await deleteRole(role.bizID); toast.success('角色已删除'); setDeletingRole(undefined); await load(); }
    catch (cause) { toast.error((cause as Error).message); }
  };

  const columns: TableProps<ForceRoleDTO>['columns'] = [
    { title: '角色名称', dataIndex: 'name', width: 180 },
    { title: '角色描述', dataIndex: 'description', width: 300, render: (value) => value || '--' },
    { title: '角色标识', dataIndex: 'bizID', width: 200 },
    { title: '角色成员', key: 'members', width: 250, render: (_, role) => <MemberSummary members={role.roleMembers} /> },
    { title: '操作', key: 'action', width: 150, render: (_, role) => <div className="row-actions">
      <Button variant="ghost" size="sm" onClick={() => openMembers(role)}>编辑成员</Button>
      <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal /></Button></DropdownMenuTrigger><DropdownMenuContent>
        <DropdownMenuItem onClick={() => setRoleForm({ bizID: role.bizID ?? '', name: role.name ?? '', description: role.description ?? '' })}>编辑角色信息</DropdownMenuItem>
        <DropdownMenuItem disabled={!role.bizID || REQUIRED_ROLES.has(role.bizID) || role.roleMembers?.allEmployees || role.roleMembers?.public} onClick={() => setDeletingRole(role)}>删除角色</DropdownMenuItem>
      </DropdownMenuContent></DropdownMenu>
    </div> },
  ];

  return <main className="page-container">
    <div className="page-heading"><div><p className="eyebrow">管理后台</p><h1>账号与角色</h1><p>此处直接维护妙搭平台角色，保存后立即影响接口和页面权限。</p></div><Button onClick={() => setRoleForm({ bizID: '', name: '', description: '' })}>添加角色</Button></div>
    <div className="role-note"><ShieldCheck /><span><strong>必需角色：</strong><code>program_user</code> 与 <code>program_admin</code> 不允许删除。</span></div>
    <div className="table-shell"><Table rowKey={(role) => role.bizID ?? role.apiID ?? String(role.id)} columns={columns} dataSource={roles} loading={loading} pagination={false} /></div>

    {roleForm && <div className="modal-backdrop"><div className="modal-panel" role="dialog" aria-modal="true"><h2>{roles.some((role) => role.bizID === roleForm.bizID) ? '编辑角色信息' : '添加角色'}</h2><div className="form-stack">
      <label className="field"><span>角色名称</span><Input value={roleForm.name} onChange={(event) => setRoleForm({ ...roleForm, name: event.target.value })} /></label>
      <label className="field"><span>角色标识</span><Input value={roleForm.bizID} disabled={roles.some((role) => role.bizID === roleForm.bizID)} onChange={(event) => setRoleForm({ ...roleForm, bizID: event.target.value })} placeholder="snake_case" /></label>
      <label className="field"><span>角色描述</span><Textarea value={roleForm.description} onChange={(event) => setRoleForm({ ...roleForm, description: event.target.value })} /></label>
    </div><div className="modal-actions"><Button variant="outline" onClick={() => setRoleForm(undefined)}>取消</Button><Button onClick={saveRole}>保存</Button></div></div></div>}

    {memberRole && <div className="modal-backdrop"><div className="modal-panel wide-modal" role="dialog" aria-modal="true"><h2>编辑“{memberRole.name}”成员</h2>
      <div className="special-members"><label><span>应用开发者</span><Switch checked={containsDeveloper} onCheckedChange={setContainsDeveloper} /></label>{memberRole.roleMembers?.allEmployees && <label><span>企业全员</span><Switch checked disabled /></label>}{memberRole.roleMembers?.public && <label><span>互联网公开</span><Switch checked disabled /></label>}</div>
      <div className="form-stack"><div className="field"><span>用户</span><UserSelect multiple value={memberUserIds} onChange={setMemberUserIds} /></div><div className="field"><span>部门</span><DepartmentSelect multiple value={memberDepartments} onChange={(value) => setMemberDepartments(Array.isArray(value) ? value : [])} /></div><div className="field"><span>群组</span><ChatSelect multiple valueType="object" value={memberChats} onChange={setMemberChats} /></div></div>
      <div className="modal-actions"><Button variant="outline" onClick={() => setMemberRole(undefined)}>取消</Button><Button onClick={saveMembers}>保存成员</Button></div>
    </div></div>}
    {deletingRole && <div className="modal-backdrop"><div className="modal-panel" role="alertdialog" aria-modal="true"><h2>删除角色</h2><p>确定删除“{deletingRole.name ?? deletingRole.bizID}”吗？角色删除后，现有成员会立即失去该角色权限。</p><div className="modal-actions"><Button variant="outline" onClick={() => setDeletingRole(undefined)}>取消</Button><Button variant="destructive" onClick={() => void removeRole(deletingRole)}>确认删除</Button></div></div></div>}
  </main>;
}
