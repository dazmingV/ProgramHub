import { useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { ProgramList } from '@/components/ProgramList';
import { getDictionaries, matchPrograms } from '@/api';
import type { DictionaryKind, DictionaryTermView, MatchProgramsResponse } from '@shared/api.interface';

const EMPTY_RESULT: MatchProgramsResponse = { status: 'incomplete', missingFields: [], items: [] };

function termsByKind(terms: DictionaryTermView[], kind: DictionaryKind) {
  return terms.filter((term) => term.kind === kind && term.enabled);
}

export default function ProgramMatchPage() {
  const [terms, setTerms] = useState<DictionaryTermView[]>([]);
  const [modelId, setModelId] = useState<string>();
  const [tubeCountId, setTubeCountId] = useState<string>();
  const [customerId, setCustomerId] = useState<string>();
  const [featureIds, setFeatureIds] = useState<string[]>();
  const [moduleIds, setModuleIds] = useState<string[]>();
  const [sort, setSort] = useState<'updated_desc' | 'file_name_asc'>('updated_desc');
  const [result, setResult] = useState<MatchProgramsResponse>(EMPTY_RESULT);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const requestSequence = useRef(0);

  useEffect(() => {
    getDictionaries().then(setTerms).catch((cause: Error) => setError(cause.message));
  }, []);

  useEffect(() => {
    const sequence = ++requestSequence.current;
    setResult(EMPTY_RESULT);
    setError(undefined);
    if (modelId === undefined || tubeCountId === undefined || featureIds === undefined || moduleIds === undefined) {
      setLoading(false);
      return;
    }
    setLoading(true);
    matchPrograms({ modelId, tubeCountId, featureIds, moduleIds, selectedCustomerId: customerId, sort })
      .then((response) => {
        if (sequence === requestSequence.current) setResult(response);
      })
      .catch((cause: Error) => {
        if (sequence === requestSequence.current) setError(cause.message);
      })
      .finally(() => {
        if (sequence === requestSequence.current) setLoading(false);
      });
  }, [customerId, featureIds, modelId, moduleIds, sort, tubeCountId]);

  const dictionaries = useMemo(() => ({
    customers: termsByKind(terms, 'customer').filter((term) => term.canonicalName !== '通用'),
    models: termsByKind(terms, 'model'),
    tubes: termsByKind(terms, 'tube_count'),
    features: termsByKind(terms, 'feature'),
    modules: termsByKind(terms, 'module'),
  }), [terms]);

  const toggle = (current: string[] | undefined, id: string, setter: (value: string[]) => void) => {
    const values = current ?? [];
    setter(values.includes(id) ? values.filter((value) => value !== id) : [...values, id]);
  };

  const complete = modelId !== undefined && tubeCountId !== undefined && featureIds !== undefined && moduleIds !== undefined;

  return (
    <main className="page-container">
      <div className="page-heading">
        <div>
          <p className="eyebrow">精确配置匹配</p>
          <h1>找到与设备配置完全一致的程序</h1>
          <p>功能和模块按集合完全匹配。未选择客户时仅展示通用程序。</p>
        </div>
        <label className="field compact-field">
          <span>结果排序</span>
          <select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
            <option value="updated_desc">更新时间从新到旧</option>
            <option value="file_name_asc">文件名升序</option>
          </select>
        </label>
      </div>

      <section className="filter-panel" aria-label="配置筛选">
        <div className="filter-grid">
          <label className="field">
            <span>客户（可选）</span>
            <select value={customerId ?? ''} onChange={(event) => setCustomerId(event.target.value || undefined)}>
              <option value="">仅通用程序</option>
              {dictionaries.customers.map((term) => <option key={term.id} value={term.id}>{term.canonicalName}</option>)}
            </select>
          </label>
          <label className="field">
            <span>机型</span>
            <select value={modelId ?? ''} onChange={(event) => setModelId(event.target.value || undefined)}>
              <option value="">请选择</option>
              {dictionaries.models.map((term) => <option key={term.id} value={term.id}>{term.canonicalName}</option>)}
            </select>
          </label>
          <label className="field">
            <span>管数</span>
            <select value={tubeCountId ?? ''} onChange={(event) => setTubeCountId(event.target.value || undefined)}>
              <option value="">请选择</option>
              {dictionaries.tubes.map((term) => <option key={term.id} value={term.id}>{term.canonicalName}</option>)}
            </select>
          </label>
        </div>

        {([
          ['功能配置', dictionaries.features, featureIds, setFeatureIds],
          ['模块配置', dictionaries.modules, moduleIds, setModuleIds],
        ] as const).map(([title, options, selected, setter]) => (
          <fieldset className="choice-group" key={title}>
            <legend>{title}</legend>
            <div className="choice-row">
              {options.map((term) => (
                <Label className="check-pill" key={term.id}>
                  <Checkbox
                    checked={selected?.includes(term.id) ?? false}
                    onCheckedChange={() => toggle(selected, term.id, setter)}
                  />
                  {term.canonicalName}
                </Label>
              ))}
              <Button type="button" variant={selected?.length === 0 ? 'default' : 'outline'} size="sm" onClick={() => setter([])}>
                确认无此项
              </Button>
            </div>
          </fieldset>
        ))}
      </section>

      {error && <div className="error-banner" role="alert">{error}</div>}
      <section className="results-section" aria-live="polite">
        <div className="section-heading">
          <h2>匹配结果</h2>
          <span>{loading ? '正在核对…' : complete ? `${result.items.length} 个版本` : '请完成四项核心配置'}</span>
        </div>
        <ProgramList
          items={result.items}
          emptyText={complete && !loading ? '当前配置没有完全匹配的程序。' : '完成机型、管数、功能和模块后显示结果。'}
        />
      </section>
    </main>
  );
}
