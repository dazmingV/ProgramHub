import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import {
  AuthorizationSDK,
  CanRole,
  type MemberMutationData,
  type MemberType,
  type RoleMemberDTO,
} from '@lark-apaas/fullstack-nestjs-core';

import {
  PROGRAM_ADMIN_ROLE,
  PROGRAM_USER_ROLE,
  type AddMembersRequest,
  type CreateRoleRequest,
  type RemoveMembersRequest,
  type SearchMembersRequest,
  type UpdateRoleRequest,
} from '@shared/api.interface';
import { BusinessException } from '@server/common/interfaces/exception.interface';
import { ResponseCode } from '@server/common/constants/api_response_code';

const REQUIRED_ROLES = new Set([PROGRAM_USER_ROLE, PROGRAM_ADMIN_ROLE]);

function ids<T>(items: T[] | undefined, read: (item: T) => string | undefined): Set<string> {
  return new Set((items ?? []).flatMap((item) => {
    const value = read(item);
    return value === undefined ? [] : [value];
  }));
}

function hasMemberAfterRemoval(current: RoleMemberDTO, removal: MemberMutationData): boolean {
  if (current.allEmployees || current.public) return true;
  if ((current.presetGroup?.isContainsAdmin ?? false) && removal.isContainsAdmin !== true) return true;

  const removedUsers = ids(removal.userList, (item) => item.userID);
  if ((current.userList ?? []).some((item) => item.userID !== undefined && !removedUsers.has(item.userID))) return true;

  const removedDepartments = ids(removal.departmentList, (item) => item.id);
  if ((current.departmentList ?? []).some((item) => item.id !== undefined && !removedDepartments.has(item.id))) return true;

  const removedChats = ids(removal.groupChatList, (item) => item.chatID);
  return (current.groupChatList ?? []).some((item) => item.chatID !== undefined && !removedChats.has(item.chatID));
}

class ListMembersQueryDto {
  type?: MemberType;
  page?: number;
  pageSize?: number;
}

@Controller('api/role_manager')
export class RoleManagerController {
  constructor(private readonly authzSDK: AuthorizationSDK) {}

  @Get('roles')
  @CanRole([PROGRAM_ADMIN_ROLE])
  listRoles() {
    return this.authzSDK.roles.list({ needMember: true });
  }

  @Get('roles/:bizID')
  @CanRole([PROGRAM_ADMIN_ROLE])
  getRole(@Param('bizID') bizID: string) {
    return this.authzSDK.roles.get(bizID);
  }

  @Post('roles')
  @CanRole([PROGRAM_ADMIN_ROLE])
  createRole(@Body() dto: CreateRoleRequest) {
    return this.authzSDK.roles.create(dto);
  }

  @Put('roles/:bizID')
  @CanRole([PROGRAM_ADMIN_ROLE])
  updateRole(@Param('bizID') bizID: string, @Body() dto: UpdateRoleRequest) {
    return this.authzSDK.roles.update(bizID, dto);
  }

  @Delete('roles/:bizID')
  @CanRole([PROGRAM_ADMIN_ROLE])
  deleteRole(@Param('bizID') bizID: string) {
    if (REQUIRED_ROLES.has(bizID)) {
      throw new BusinessException(ResponseCode.CONFLICT, '程序中心必需角色不能删除');
    }
    return this.authzSDK.roles.delete(bizID);
  }

  @Get('roles/:bizID/members')
  @CanRole([PROGRAM_ADMIN_ROLE])
  listMembers(@Param('bizID') bizID: string, @Query() query: ListMembersQueryDto) {
    return this.authzSDK.members.list(bizID, query);
  }

  @Post('roles/:bizID/members')
  @CanRole([PROGRAM_ADMIN_ROLE])
  addMembers(@Param('bizID') bizID: string, @Body() dto: AddMembersRequest) {
    return this.authzSDK.members.add(bizID, dto);
  }

  @Post('roles/:bizID/members/batch_remove')
  @CanRole([PROGRAM_ADMIN_ROLE])
  async removeMembers(@Param('bizID') bizID: string, @Body() dto: RemoveMembersRequest) {
    if (bizID === PROGRAM_ADMIN_ROLE) {
      const role = await this.authzSDK.roles.get(bizID);
      if (role.roleMembers === undefined || !hasMemberAfterRemoval(role.roleMembers, dto.members)) {
        throw new BusinessException(ResponseCode.CONFLICT, '管理员角色必须至少保留一名成员或应用开发者');
      }
    }
    return this.authzSDK.members.remove(bizID, dto);
  }

  @Delete('roles/:bizID/members')
  @CanRole([PROGRAM_ADMIN_ROLE])
  clearMembers(@Param('bizID') bizID: string) {
    if (bizID === PROGRAM_ADMIN_ROLE) {
      throw new BusinessException(ResponseCode.CONFLICT, '管理员角色不能一次性清空，以免应用失去管理入口');
    }
    return this.authzSDK.members.clear(bizID);
  }

  @Post('search')
  @CanRole([PROGRAM_ADMIN_ROLE])
  search(@Body() dto: SearchMembersRequest) {
    return this.authzSDK.search.search(dto);
  }
}
