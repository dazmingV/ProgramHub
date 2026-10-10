import type { MemberMutationData, RoleMemberDTO } from '@lark-apaas/fullstack-nestjs-core';

function ids<T>(items: T[] | undefined, read: (item: T) => string | undefined): Set<string> {
  return new Set((items ?? []).flatMap((item) => {
    const value = read(item);
    return value === undefined ? [] : [value];
  }));
}

export function hasRoleMemberAfterRemoval(current: RoleMemberDTO, removal: MemberMutationData): boolean {
  if (current.allEmployees || current.public) return true;
  if ((current.presetGroup?.isContainsAdmin ?? false) && removal.isContainsAdmin !== true) return true;

  const removedUsers = ids(removal.userList, (item) => item.userID);
  if ((current.userList ?? []).some((item) => item.userID !== undefined && !removedUsers.has(item.userID))) return true;

  const removedDepartments = ids(removal.departmentList, (item) => item.id);
  if ((current.departmentList ?? []).some((item) => item.id !== undefined && !removedDepartments.has(item.id))) return true;

  const removedChats = ids(removal.groupChatList, (item) => item.chatID);
  return (current.groupChatList ?? []).some((item) => item.chatID !== undefined && !removedChats.has(item.chatID));
}
