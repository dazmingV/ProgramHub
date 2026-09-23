import { useEffect, useRef, useState } from 'react';

import { Input } from '@/components/ui/input';
import { ProgramList } from '@/components/ProgramList';
import { searchPrograms } from '@/api';
import type { ProgramView } from '@shared/api.interface';

export default function ProgramSearchPage() {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'updated_desc' | 'file_name_asc'>('updated_desc');
  const [items, setItems] = useState<ProgramView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const sequence = useRef(0);

  useEffect(() => {
    const current = ++sequence.current;
    setItems([]);
    setLoading(true);
    const timer = window.setTimeout(() => {
      searchPrograms(query, sort)
        .then((response) => { if (current === sequence.current) setItems(response.items); })
        .catch((cause: Error) => { if (current === sequence.current) setError(cause.message); })
        .finally(() => { if (current === sequence.current) setLoading(false); });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query, sort]);

  return (
    <main className="page-container">
      <div className="page-heading">
        <div><p className="eyebrow">全部程序</p><h1>按文件名查找程序</h1><p>可检索结构化程序和历史未结构化程序。</p></div>
      </div>
      <div className="search-toolbar">
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="输入文件名关键字" autoFocus />
        <select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
          <option value="updated_desc">更新时间从新到旧</option>
          <option value="file_name_asc">文件名升序</option>
        </select>
      </div>
      {error && <div className="error-banner" role="alert">{error}</div>}
      <ProgramList items={items} emptyText={loading ? '正在查找…' : '没有符合文件名的程序。'} />
    </main>
  );
}
