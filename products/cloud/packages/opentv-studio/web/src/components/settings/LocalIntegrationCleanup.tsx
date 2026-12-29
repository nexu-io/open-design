import { BRAND } from '@shared/brand';
import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { api } from '../../api/client';
import { useAppStore } from '../../store/useAppStore';

export function LocalIntegrationCleanup({ isZh }: { isZh: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const refresh = useAppStore(s => s.refreshMcpConfig);
  const failed = useAppStore(s => s.mcpConfig?.failedHosts);

  async function cleanup() {
    setBusy(true);
    try {
      const result = await api.cleanupLocalIntegrations();
      setMessage(result.ok
        ? isZh ? '已清理。请重启相关 Agent。' : 'Cleanup complete. Restart the affected agents.'
        : isZh ? `以下项目未能恢复，请检查后重试。 ${result.failedHosts.join('、')}`
          : `Check these items and retry cleanup. ${result.failedHosts.join(', ')}`);
      void refresh();
    } catch {
      setMessage(isZh ? '未能确认清理结果，请重试。' : 'Could not confirm cleanup. Please retry.');
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  return (
    <div className="otv-sc-row">
      <div className="otv-sc-row-info">
        <div className="otv-sc-row-label">{isZh ? '卸载前清理本机集成' : 'Clean up local integrations before uninstalling'}</div>
        <div className="otv-sc-row-desc">
          {isZh
            ? `移除 ${BRAND.displayName} 管理的 MCP 配置、技能和启动器，恢复模型设置，停止自动连接。保留作品和其他 Agent 配置。`
            : 'Remove managed MCP entries, skills and the launcher, restore model settings and stop automatic connections. Projects and other agent settings stay in place.'}
        </div>
        {!!failed?.length && <div className="otv-sc-row-desc">
          {isZh ? '同步失败，请检查配置。' : 'Sync failed. Check the configuration. '} {failed.join(', ')}
        </div>}
        <div role="status" className="otv-sc-row-desc">{message}</div>
      </div>
      {confirm && <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirm(false)}>
        {isZh ? '取消' : 'Cancel'}
      </Button>}
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => confirm ? void cleanup() : setConfirm(true)}>
        {busy ? (isZh ? '清理中…' : 'Cleaning up…') : confirm ? (isZh ? '确认清理' : 'Confirm cleanup')
          : (isZh ? '断开并清理' : 'Disconnect and clean up')}
      </Button>
    </div>
  );
}
