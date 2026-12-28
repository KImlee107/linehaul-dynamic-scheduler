import React from 'react';
import {
  CheckCircle2,
  Cpu,
  GitCompareArrows,
  Globe,
  HelpCircle,
  Loader2,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import type { EngineMode, NavPageId, SolverJobState, ThemeMode } from '../types/api';

interface AppShellProps {
  activePage: NavPageId;
  onNavigate: (page: NavPageId) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  engineMode: EngineMode;
  onReplayTour?: () => void;
  headerAction?: React.ReactNode;
  activeJob: SolverJobState | null;
  onDismissJob: () => void;
  onInspectScenario: (scenarioId: string) => void;
  children: React.ReactNode;
}

const STEPS: Array<{ id: NavPageId; step: string; label: string }> = [
  { id: 'configure', step: '1', label: '空间画布' },
  { id: 'schedule', step: '2', label: '成本账单' },
  { id: 'analytics', step: '3', label: '车队与审计' },
];

export const AppShell: React.FC<AppShellProps> = ({
  activePage,
  onNavigate,
  theme,
  onToggleTheme,
  engineMode,
  onReplayTour,
  headerAction,
  activeJob,
  onDismissJob,
  onInspectScenario,
  children,
}) => {
  const isStudio = activePage === 'configure';

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}>
      {/* Clean h-60px Apple frosted-glass header */}
      <header className="sticky top-0 z-40 apple-glass-nav" style={{ backgroundColor: 'var(--bg-surface)', opacity: 0.98 }}>
        <div className="w-full max-w-[1680px] mx-auto px-4 h-[60px] flex items-center justify-between gap-3">
          {/* Compact Brand */}
          <div className="flex items-center gap-2.5 min-w-0 shrink-0">
            <div
              className="w-8 h-8 rounded-[10px] flex items-center justify-center text-white shrink-0"
              style={{
                background: 'linear-gradient(145deg, #0071e3 0%, #0ea5e9 100%)',
                boxShadow: '0 3px 10px rgba(0, 113, 227, 0.25)',
              }}
            >
              <GitCompareArrows className="w-4 h-4" />
            </div>
            <div className="min-w-0 hidden md:block">
              <div className="flex items-center gap-1.5">
                <h1 className="text-[13.5px] font-bold tracking-tight truncate">
                  干线运力调度工作台
                </h1>
                <span
                  className="hidden md:inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: engineMode === 'python' ? 'var(--accent-emerald-soft)' : 'var(--accent-primary-soft)',
                    color: engineMode === 'python' ? 'var(--accent-emerald)' : 'var(--accent-primary)',
                  }}
                >
                  {engineMode === 'python' ? (
                    <>
                      <Cpu className="w-2.5 h-2.5" />
                      Python HiGHS
                    </>
                  ) : (
                    <>
                      <Globe className="w-2.5 h-2.5" />
                      浏览器在线引擎
                    </>
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* Centered Apple Segmented Control */}
          <nav
            className="flex items-center gap-1 p-1 rounded-full border shrink-0"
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
                  className="apple-press flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    boxShadow: active ? 'var(--shadow-pill)' : 'none',
                  }}
                >
                  <span
                    className="w-[17px] h-[17px] rounded-full text-[10px] font-bold inline-flex items-center justify-center"
                    style={{
                      backgroundColor: active ? 'var(--accent-primary)' : 'var(--border-strong)',
                      color: '#ffffff',
                    }}
                  >
                    {s.step}
                  </span>
                  <span className="hidden sm:inline">{s.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right compact actions */}
          <div className="flex items-center gap-2 shrink-0">
            {onReplayTour && (
              <button
                onClick={onReplayTour}
                title="重看 4 步新手指引"
                className="apple-press inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-xs font-medium cursor-pointer"
                style={{
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-secondary)',
                }}
              >
                <HelpCircle className="w-3.5 h-3.5" style={{ color: 'var(--accent-primary)' }} />
                <span className="hidden sm:inline">新手指引</span>
              </button>
            )}

            <button
              onClick={onToggleTheme}
              title={theme === 'light' ? '切换深色模式' : '切换浅色模式'}
              className="apple-press w-8 h-8 rounded-full border flex items-center justify-center cursor-pointer"
              style={{
                borderColor: 'var(--border-hairline)',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--text-secondary)',
              }}
            >
              {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
            </button>

            {headerAction}
          </div>
        </div>
      </header>

      {/* Live solver progress banner */}
      {activeJob && (
        <div
          className="fixed bottom-16 left-1/2 -translate-x-1/2 z-40 max-w-[680px] w-[calc(100%-32px)] rounded-2xl border px-4 py-2.5 shadow-xl"
          style={{
            backgroundColor:
              activeJob.status === 'completed'
                ? 'var(--accent-emerald-soft)'
                : activeJob.status === 'failed'
                ? 'var(--accent-rose-soft)'
                : 'var(--bg-surface)',
            borderColor:
              activeJob.status === 'completed'
                ? 'var(--accent-emerald)'
                : activeJob.status === 'failed'
                ? 'var(--accent-rose)'
                : 'var(--accent-primary)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {activeJob.status === 'running' || activeJob.status === 'queued' ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" style={{ color: 'var(--accent-primary)' }} />
              ) : (
                <CheckCircle2
                  className="w-4 h-4 shrink-0"
                  style={{ color: activeJob.status === 'completed' ? 'var(--accent-emerald)' : 'var(--accent-rose)' }}
                />
              )}
              <span className="font-bold truncate">{activeJob.label}</span>
              <span className="truncate hidden sm:inline" style={{ color: 'var(--text-secondary)' }}>
                {activeJob.message}
              </span>
              <span className="tabular-nums font-bold shrink-0" style={{ color: 'var(--accent-primary)' }}>
                {activeJob.progress_pct}%
              </span>
            </div>
            <div className="flex items-center gap-2">
              {activeJob.status === 'completed' && activeJob.result_scenario && (
                <button
                  onClick={() => onInspectScenario(activeJob.result_scenario!.id)}
                  className="apple-press px-3 py-1 rounded-full text-xs font-semibold text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-emerald)' }}
                >
                  看路线图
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

      {/* Full-bleed viewport stage for Studio, centered Bento container for results/audit */}
      <main className={isStudio ? 'flex-1 w-full p-0' : 'flex-1 max-w-[1440px] w-full mx-auto px-5 py-6'}>
        {children}
      </main>
    </div>
  );
};
