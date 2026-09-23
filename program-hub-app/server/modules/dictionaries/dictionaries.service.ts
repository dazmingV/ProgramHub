import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { asc, eq } from 'drizzle-orm';

import { dictionaryTerm } from '@server/database/schema';
import { BusinessException } from '@server/common/interfaces/exception.interface';
import { ResponseCode } from '@server/common/constants/api_response_code';
import type { DictionaryKind, DictionaryTermView, SaveDictionaryTermRequest } from '@shared/api.interface';

const DICTIONARY_KINDS = new Set<DictionaryKind>(['customer', 'model', 'tube_count', 'feature', 'module']);

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : [];
}

function normalizeTerm(input: SaveDictionaryTermRequest): SaveDictionaryTermRequest {
  const canonicalName = input.canonicalName.normalize('NFC').trim();
  const aliases = input.aliases.map((alias) => alias.normalize('NFC').trim()).filter(Boolean);
  if (!/^[a-z][a-z0-9_]{1,63}$/u.test(input.id)) {
    throw new BusinessException(ResponseCode.VALIDATION_ERROR, '字典 ID 必须是 2～64 位 snake_case 稳定标识');
  }
  if (!DICTIONARY_KINDS.has(input.kind)) {
    throw new BusinessException(ResponseCode.VALIDATION_ERROR, '字典类型无效');
  }
  if (canonicalName.length === 0 || [...canonicalName].length > 120) {
    throw new BusinessException(ResponseCode.VALIDATION_ERROR, '标准名称必须为 1～120 个字符');
  }
  if (!Number.isSafeInteger(input.sortOrder)) {
    throw new BusinessException(ResponseCode.VALIDATION_ERROR, '排序值必须是安全整数');
  }
  if (new Set(aliases).size !== aliases.length || aliases.includes(canonicalName)) {
    throw new BusinessException(ResponseCode.CONFLICT, '别名不能重复或等于标准名称');
  }
  return { ...input, canonicalName, aliases };
}

function toView(row: typeof dictionaryTerm.$inferSelect): DictionaryTermView {
  return {
    id: row.id,
    kind: row.kind as DictionaryKind,
    canonicalName: row.canonicalName,
    aliases: asStringArray(row.aliases),
    enabled: row.enabled,
    sortOrder: row.sortOrder,
  };
}

@Injectable()
export class DictionariesService {
  constructor(@Inject(DRIZZLE_DATABASE) private readonly db: PostgresJsDatabase) {}

  async list(enabledOnly: boolean): Promise<DictionaryTermView[]> {
    const query = this.db.select().from(dictionaryTerm).orderBy(asc(dictionaryTerm.kind), asc(dictionaryTerm.sortOrder), asc(dictionaryTerm.canonicalName));
    const rows = enabledOnly ? await query.where(eq(dictionaryTerm.enabled, true)) : await query;
    return rows.map(toView);
  }

  async save(input: SaveDictionaryTermRequest): Promise<DictionaryTermView> {
    const term = normalizeTerm(input);
    const sameKind = (await this.list(false)).filter((item) => item.kind === term.kind && item.id !== term.id);
    const occupied = new Map<string, string>();
    for (const item of sameKind) {
      occupied.set(item.canonicalName.normalize('NFC').toLocaleLowerCase('zh-CN'), item.id);
      for (const alias of item.aliases) occupied.set(alias.normalize('NFC').toLocaleLowerCase('zh-CN'), item.id);
    }
    for (const name of [term.canonicalName, ...term.aliases]) {
      if (occupied.has(name.toLocaleLowerCase('zh-CN'))) {
        throw new BusinessException(ResponseCode.CONFLICT, `名称“${name}”已被同类字典项使用`);
      }
    }
    const [saved] = await this.db
      .insert(dictionaryTerm)
      .values({
        id: term.id,
        kind: term.kind,
        canonicalName: term.canonicalName,
        aliases: term.aliases,
        enabled: term.enabled,
        sortOrder: term.sortOrder,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: dictionaryTerm.id,
        set: {
          canonicalName: term.canonicalName,
          aliases: term.aliases,
          enabled: term.enabled,
          sortOrder: term.sortOrder,
          updatedAt: new Date(),
        },
      })
      .returning();
    if (saved === undefined) throw new BusinessException(ResponseCode.INTERNAL_ERROR, '保存字典项失败');
    return toView(saved);
  }
}
