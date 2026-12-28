import React from 'react';
import {
  Activity,
  CheckCircle2,
  GitCompareArrows,
  Loader2,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import type { NavPageId, SolverJobState, ThemeMode } from '../types/api';

interface AppShellProps {
  activePage: NavPageId;
  onNavigate: (page: NavPageId) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  scenarioCount: number;
  activeJob: SolverJobState | null;
  onDismissJob: () => void;
  onInspectScenario: (scenarioId: string) => void;
  children: React.ReactNode;
}

const STEPS: Array<{ id: NavPageId; step: string; label: string }> = [
  { id: 'configure', step: '1', label: '自由沙盘' },
  { id: 'schedule', step: '2', label: '调度与省钱' },
  { id: 'analytics', step: '3', label: '车队与审计' },
];

export const AppShell: React.FC<AppShellProps> = ({
  activePage,
  onNavigate,
  theme,
  onToggleTheme,
  scenarioCount,
  activeJob,
  onDismissJob,
  onInspectScenario,
  children,
}) => {
  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}>
      {/* Apple-style frosted glass sticky header */}
      <header className="sticky top-0 z-30 apple-glass-nav">
        <div className="max-w-[1440px] mx-auto px-5 h-[68px] flex items-center justify-between gap-4">
          {/* Brand */}
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-[12px] flex items-center justify-center text-white shrink-0"
              style={{
                background: 'linear-gradient(145deg, #0071e3 0%, #0ea5e9 100%)',
                boxShadow: '0 4px 12px rgba(0, 113, 227, 0.28)',
              }}
            >
              <GitCompareArrows className="w-[18px] h-[18px]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-[14.5px] font-bold tracking-tight truncate">
                  干线集装网络动态运力调度与决策系统
                </h1>
                <span
                  className="text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0"
                  style={{ backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
                >
                  V1.0
                </span>
              </div>
              <div className="text-[11px] truncate hidden sm:block" style={{ color: 'var(--text-muted)' }}>
                物理载重双约束 · 双向混合车型优化 · 零误差独立审计
              </div>
            </div>
          </div>

          {/* Apple Segmented Control Navigation */}
          <nav
            className="flex items-center gap-1 p-1 rounded-full border"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            {STEPS.map((s) => {
              const active = activePage === s.id;
              return (
                <button
                  key={s.id}
                  onClick={() => onNavigate(s.id)}
                  className="apple-press flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    boxShadow: active ? 'var(--shadow-pill)' : 'none',
                  }}
                >
                  <span
                    className="w-[18px] h-[18px] rounded-full text-[10px] font-bold inline-flex items-center justify-center transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--accent-primary)' : 'var(--border-strong)',
                      color: '#ffffff',
                    }}
                  >
                    {s.step}
                  </span>
                  <span>{s.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Status pill & theme toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <span
              className="hidden lg:inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            >
              <Activity className="w-3.5 h-3.5" style={{ color: 'var(--accent-emerald)' }} />
              已存 <strong className="tabular-nums" style={{ color: 'var(--text-primary)' }}>{scenarioCount}</strong> 套
            </span>
            <button
              onClick={onToggleTheme}
              title={theme === 'light' ? '切换深色钛金模式' : '切换浅色工作台'}
              className="apple-press w-9 h-9 rounded-full border flex items-center justify-center cursor-pointer"
              style={{
                borderColor: 'var(--border-hairline)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--text-secondary)',
              }}
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Live solver progress banner */}
      {activeJob && (
        <div
          className="border-b"
          style={{
            backgroundColor:
              activeJob.status === 'completed'
                ? 'var(--accent-emerald-soft)'
                : activeJob.status === 'failed'
                ? 'var(--accent-rose-soft)'
                : 'var(--accent-primary-soft)',
            borderColor: 'var(--border-hairline)',
          }}
        >
          <div className="max-w-[1440px] mx-auto px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              {activeJob.status === 'running' || activeJob.status === 'queued' ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" style={{ color: 'var(--accent-primary)' }} />
              ) : (
                <CheckCircle2
                  className="w-4 h-4 shrink-0"
                  style={{ color: activeJob.status === 'completed' ? 'var(--accent-emerald)' : 'var(--accent-rose)' }}
                />
              )}
              <span className="font-bold truncate">{activeJob.label}</span>
              <span style={{ color: 'var(--text-secondary)' }}>{activeJob.message}</span>
              <span className="tabular-nums font-bold" style={{ color: 'var(--accent-primary)' }}>
                {activeJob.progress_pct}% · {activeJob.elapsed_s.toFixed(1)}s
              </span>
            </div>
            <div className="flex items-center gap-2">
              {activeJob.status === 'completed' && activeJob.result_scenario && (
                <button
                  onClick={() => onInspectScenario(activeJob.result_scenario!.id)}
                  className="apple-press px-3 py-1 rounded-full text-xs font-semibold text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-emerald)' }}
                >
                  查看清晰路线图
                </button>
              )}
              {['completed', 'failed', 'cancelled'].includes(activeJob.status) && (
                <button onClick={onDismissJob} className="p-1 rounded-full hover:bg-black/10 cursor-pointer" aria-label="关闭">
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-5 py-7">{children}</main>
    </div>
  );
};
