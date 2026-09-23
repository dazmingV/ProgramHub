import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Download, ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';

import { getProgram, requestDownload } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { ProgramView } from '@shared/api.interface';

export default function ProgramDetailPage() {
  const { programId = '' } = useParams();
  const [program, setProgram] = useState<ProgramView>();
  const [serialNumber, setSerialNumber] = useState('');
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    getProgram(programId)
      .then(setProgram)
      .catch((cause: Error) => setError(cause.message))
      .finally(() => setLoading(false));
  }, [programId]);

  const download = async () => {
    if (program === undefined) return;
    setDownloading(true);
    try {
      const response = await requestDownload(program.id, {
        requestId: crypto.randomUUID(),
        fileRevisionId: program.fileRevisionId,
        serialNumber: serialNumber || undefined,
      });
      const anchor = document.createElement('a');
      anchor.href = response.downloadUrl;
      anchor.download = program.fileName;
      anchor.rel = 'noopener';
      anchor.click();
      toast.success('下载已开始，并已写入追溯记录');
    } catch (cause) {
      toast.error((cause as Error).message);
    } finally {
      setDownloading(false);
    }
  };

  if (loading) return <main className="page-container"><div className="empty-state">正在核对当前文件修订…</div></main>;
  if (error || program === undefined) return <main className="page-container"><div className="error-banner">{error ?? '程序不存在'}</div></main>;

  return (
    <main className="page-container narrow-page">
      <Button asChild variant="ghost" className="back-link"><Link to="/programs"><ArrowLeft />返回全部程序</Link></Button>
      <div className="detail-hero">
        <p className="eyebrow">程序详情</p>
        <h1>{program.fileName}</h1>
        <p>下载前再次核对当前有效状态和文件修订，下载记录仅表示发起过下载。</p>
      </div>
      <section className="detail-grid">
        <div><span>客户</span><strong>{program.customerName ?? '历史程序'}</strong></div>
        <div><span>机型</span><strong>{program.modelName ?? '--'}</strong></div>
        <div><span>管数</span><strong>{program.tubeCountName ?? '--'}</strong></div>
        <div><span>版本</span><strong>{program.version ?? '--'}</strong></div>
        <div className="span-two"><span>功能配置</span><strong>{program.featureNames.join('、') || '空集合'}</strong></div>
        <div className="span-two"><span>模块配置</span><strong>{program.moduleNames.join('、') || '空集合'}</strong></div>
      </section>
      <section className="download-panel">
        <div>
          <h2>下载当前修订</h2>
          <p>SN 可选。填写后，这次下载记录会关联到该设备。</p>
        </div>
        <div className="download-actions">
          <div>
            <Label htmlFor="serial-number">设备 SN（可选）</Label>
            <Input id="serial-number" value={serialNumber} maxLength={128} onChange={(event) => setSerialNumber(event.target.value)} placeholder="例如：SN20260923001" />
          </div>
          <Button onClick={download} disabled={downloading}><Download />{downloading ? '正在生成下载地址…' : '下载程序'}</Button>
        </div>
      </section>
    </main>
  );
}
