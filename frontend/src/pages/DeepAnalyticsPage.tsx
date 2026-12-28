import React, { useState } from 'react';
import { ShieldCheck, Truck } from 'lucide-react';
import type { AnalyticsPayload, ScenarioCard } from '../types/api';
import { AnalyticsPage } from './AnalyticsPage';
import { FleetRosterPage } from './FleetRosterPage';

interface DeepAnalyticsPageProps {
  scenarios: ScenarioCard[];
  analytics: AnalyticsPayload;
}

export const DeepAnalyticsPage: React.FC<DeepAnalyticsPageProps> = ({ scenarios, analytics }) => {
  const [section, setSection] = useState<'fleet' | 'research'>('fleet');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-semibold tracking-wide mb-1" style={{ color: 'var(--accent-primary)' }}>
            STEP 3 · FLEET & AUDIT
          </div>
          <h2 className="text-2xl font-bold tracking-tight">车队连勤核验与深度运筹审计</h2>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            按需查看全网自有车六日连勤热力矩阵、成本—时效帕累托前沿、跨仓调拨 ROI 与 90 月压力测试合规审计。
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-full border" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-hairline)' }}>
          <button
            onClick={() => setSection('fleet')}
            className="apple-press inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: section === 'fleet' ? 'var(--bg-surface)' : 'transparent',
              color: section === 'fleet' ? 'var(--accent-primary)' : 'var(--text-secondary)',
              boxShadow: section === 'fleet' ? 'var(--shadow-pill)' : 'none',
            }}
          >
            <Truck className="w-3.5 h-3.5" /> 车队资产与六日连勤
          </button>
          <button
            onClick={() => setSection('research')}
            className="apple-press inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: section === 'research' ? 'var(--bg-surface)' : 'transparent',
              color: section === 'research' ? 'var(--accent-emerald)' : 'var(--text-secondary)',
              boxShadow: section === 'research' ? 'var(--shadow-pill)' : 'none',
            }}
          >
            <ShieldCheck className="w-3.5 h-3.5" /> 运筹实验与 90 月压测审计
          </button>
        </div>
      </div>

      {section === 'fleet' ? (
        <FleetRosterPage scenarios={scenarios} />
      ) : (
        <AnalyticsPage analytics={analytics} />
      )}
    </div>
  );
};
