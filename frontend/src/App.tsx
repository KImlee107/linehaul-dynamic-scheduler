import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api/client';
import { AppShell } from './components/AppShell';
import { ConfigSolvePage } from './pages/ConfigSolvePage';
import { DeepAnalyticsPage } from './pages/DeepAnalyticsPage';
import { ScheduleViewPage } from './pages/ScheduleViewPage';
import type { AnalyticsPayload, DashboardPayload, NavPageId, SolverJobState, ThemeMode } from './types/api';

export const App: React.FC = () => {
  const [page, setPage] = useState<NavPageId>('configure');
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>('builtin-mixed-cost-10');
  const [error, setError] = useState<string | null>(null);

  const [activeJob, setActiveJob] = useState<SolverJobState | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const refreshCore = useCallback(async () => {
    try {
      const [dash, ana] = await Promise.all([api.getDashboard(), api.getAnalytics()]);
      setDashboard(dash);
      setAnalytics(ana);
      setError(null);
    } catch (err) {
      setError(`连接本地求解服务失败：${(err as Error).message}`);
    }
  }, []);

  useEffect(() => {
    void refreshCore();
    return () => {
      unsubRef.current?.();
    };
  }, [refreshCore]);

  const handleInspectScenario = useCallback((scenarioId: string) => {
    setSelectedScenarioId(scenarioId);
    setPage('schedule');
  }, []);

  const handleJobStarted = useCallback(
    (job: SolverJobState, autoJump = true) => {
      unsubRef.current?.();
      setActiveJob(job);
      const onFinish = async (finished: SolverJobState) => {
        if (finished.status === 'completed' && finished.result_scenario) {
          await refreshCore();
          if (autoJump) {
            setSelectedScenarioId(finished.result_scenario.id);
            setPage('schedule');
          }
        }
      };
      unsubRef.current = api.subscribeJob(
        job.job_id,
        (next) => {
          setActiveJob(next);
          if (next.status === 'completed') {
            void onFinish(next);
          }
        },
        () => {
          const poll = window.setInterval(async () => {
            try {
              const latest = await api.getJob(job.job_id);
              setActiveJob(latest);
              if (['completed', 'failed', 'cancelled'].includes(latest.status)) {
                window.clearInterval(poll);
                if (latest.status === 'completed') void onFinish(latest);
              }
            } catch {
              window.clearInterval(poll);
            }
          }, 1000);
        }
      );
    },
    [refreshCore]
  );

  return (
    <AppShell
      activePage={page}
      onNavigate={setPage}
      theme={theme}
      onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
      scenarioCount={dashboard?.scenarios.length ?? 0}
      activeJob={activeJob}
      onDismissJob={() => setActiveJob(null)}
      onInspectScenario={handleInspectScenario}
    >
      {error ? (
        <div className="surface-card p-8 text-center space-y-3">
          <div className="text-base font-bold" style={{ color: 'var(--accent-rose)' }}>
            {error}
          </div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            请确认本地 Python 后端服务已启动（默认 http://127.0.0.1:8080）。
          </p>
          <button
            onClick={() => void refreshCore()}
            className="px-4 py-2 rounded-lg text-xs font-semibold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          >
            重新连接
          </button>
        </div>
      ) : !dashboard || !analytics ? (
        <div className="py-24 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
          正在载入《干线集装网络动态运力调度与决策系统 V1.0》...
        </div>
      ) : (
        <>
          {page === 'configure' && (
            <ConfigSolvePage
              scenarios={dashboard.scenarios}
              activeJob={activeJob}
              onJobStarted={handleJobStarted}
              onInspectScenario={handleInspectScenario}
              onScenariosChanged={() => void refreshCore()}
            />
          )}
          {page === 'schedule' && (
            <ScheduleViewPage
              dashboard={dashboard}
              selectedScenarioId={selectedScenarioId}
              onSelectScenario={setSelectedScenarioId}
              onBackToConfig={() => setPage('configure')}
            />
          )}
          {page === 'analytics' && (
            <DeepAnalyticsPage scenarios={dashboard.scenarios} analytics={analytics} />
          )}
        </>
      )}
    </AppShell>
  );
};

export default App;
