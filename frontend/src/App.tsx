import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api/client';
import { AppShell } from './components/AppShell';
import { ConfigSolvePage } from './pages/ConfigSolvePage';
import { DeepAnalyticsPage } from './pages/DeepAnalyticsPage';
import { ScheduleViewPage } from './pages/ScheduleViewPage';
import type { AnalyticsPayload, DashboardPayload, EngineMode, NavPageId, SolverJobState, ThemeMode } from './types/api';

export const App: React.FC = () => {
  const [page, setPage] = useState<NavPageId>('configure');
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [engineMode, setEngineMode] = useState<EngineMode>('python');
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>('builtin-mixed-cost-10');
  const [error, setError] = useState<string | null>(null);
  const [tourTrigger, setTourTrigger] = useState(0);
  const [headerAction, setHeaderAction] = useState<React.ReactNode>(null);

  const [activeJob, setActiveJob] = useState<SolverJobState | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const refreshCore = useCallback(async () => {
    try {
      const mode = await api.init();
      setEngineMode(mode);
      const [dash, ana] = await Promise.all([api.getDashboard(), api.getAnalytics()]);
      setDashboard(dash);
      setAnalytics(ana);
      setError(null);
    } catch (err) {
      setError(`载入工作台数据失败：${(err as Error).message}`);
    }
  }, []);

  useEffect(() => {
    void refreshCore();
    return () => {
      unsubRef.current?.();
    };
  }, [refreshCore]);

  useEffect(() => {
    if (page !== 'configure') {
      setHeaderAction(null);
    }
  }, [page]);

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
          }, 900);
        }
      );
    },
    [refreshCore]
  );

  const handleReplayTour = useCallback(() => {
    setPage('configure');
    setTourTrigger((n) => n + 1);
  }, []);

  return (
    <AppShell
      activePage={page}
      onNavigate={setPage}
      theme={theme}
      onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
      engineMode={engineMode}
      onReplayTour={handleReplayTour}
      headerAction={headerAction}
      activeJob={activeJob}
      onDismissJob={() => setActiveJob(null)}
      onInspectScenario={handleInspectScenario}
    >
      {error ? (
        <div className="max-w-md mx-auto my-24 bento-card p-8 text-center space-y-3">
          <div className="text-base font-bold" style={{ color: 'var(--accent-rose)' }}>
            {error}
          </div>
          <button
            onClick={() => void refreshCore()}
            className="apple-press px-4 py-2 rounded-full text-xs font-semibold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          >
            重试加载
          </button>
        </div>
      ) : !dashboard || !analytics ? (
        <div className="h-[calc(100vh-60px)] flex items-center justify-center text-sm studio-dot-grid" style={{ color: 'var(--text-muted)' }}>
          正在载入干线运力调度画布工作台...
        </div>
      ) : (
        <>
          {page === 'configure' && (
            <ConfigSolvePage
              scenarios={dashboard.scenarios}
              engineMode={engineMode}
              activeJob={activeJob}
              tourTrigger={tourTrigger}
              onRenderHeaderAction={setHeaderAction}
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
