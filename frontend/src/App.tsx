import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api/client';
import { AppShell } from './components/AppShell';
import { OnboardingGuide, ONBOARDING_STORAGE_KEY } from './components/OnboardingGuide';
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
  const [tourOpen, setTourOpen] = useState(false);
  const [headerAction, setHeaderAction] = useState<React.ReactNode>(null);
  const [canvasResultId, setCanvasResultId] = useState<string | null>(null);

  const [activeJob, setActiveJob] = useState<SolverJobState | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  const checkedTourOnceRef = useRef(false);

  // Open onboarding ONLY ONCE on very first visit AFTER dashboard & canvas are ready (never re-pops on tab switches!)
  useEffect(() => {
    if (checkedTourOnceRef.current || !dashboard || !analytics) return;
    checkedTourOnceRef.current = true;
    try {
      if (!window.localStorage.getItem(ONBOARDING_STORAGE_KEY)) {
        const t = window.setTimeout(() => setTourOpen(true), 380);
        return () => window.clearTimeout(t);
      }
    } catch {
      // ignore storage errors
    }
  }, [dashboard, analytics]);

  // Auto-dismiss completed job toast so it never lingers on top of the bottom 24h scrubber bar
  useEffect(() => {
    if (activeJob?.status !== 'completed') return;
    const t = window.setTimeout(() => setActiveJob(null), 2800);
    return () => window.clearTimeout(t);
  }, [activeJob?.status, activeJob?.job_id]);

  const handleCloseTour = useCallback(() => {
    try {
      window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
    setTourOpen(false);
  }, []);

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

  const handleNavigate = useCallback(
    (next: NavPageId) => {
      if (next !== 'configure' && tourOpen) {
        handleCloseTour();
      }
      setPage(next);
    },
    [tourOpen, handleCloseTour]
  );

  const handleInspectScenario = useCallback((scenarioId: string) => {
    setSelectedScenarioId(scenarioId);
    setPage('schedule');
  }, []);

  const handleInspectInCanvas = useCallback((scenarioId: string) => {
    setSelectedScenarioId(scenarioId);
    setCanvasResultId(scenarioId);
    setPage('configure');
  }, []);

  const handleJobStarted = useCallback(
    (job: SolverJobState, showInCanvas = true) => {
      unsubRef.current?.();
      setActiveJob(job);
      const onFinish = async (finished: SolverJobState) => {
        if (finished.status === 'completed' && finished.result_scenario) {
          await refreshCore();
          setSelectedScenarioId(finished.result_scenario.id);
          if (showInCanvas) {
            setCanvasResultId(finished.result_scenario.id);
            setPage('configure');
          } else {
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
    setCanvasResultId(null);
    setPage('configure');
    setTourOpen(true);
  }, []);

  return (
    <>
    <AppShell
      activePage={page}
      onNavigate={handleNavigate}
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
          {/* Keep ConfigSolvePage mounted so drawn routes & result state survive tab switches cleanly */}
          <div className={page === 'configure' ? 'block' : 'hidden'}>
            <ConfigSolvePage
              scenarios={dashboard.scenarios}
              engineMode={engineMode}
              activeJob={activeJob}
              tourOpen={tourOpen}
              onCloseTour={handleCloseTour}
              canvasResultId={canvasResultId}
              onChangeCanvasResultId={setCanvasResultId}
              onRenderHeaderAction={setHeaderAction}
              onJobStarted={handleJobStarted}
              onInspectScenario={handleInspectScenario}
              onScenariosChanged={() => void refreshCore()}
            />
          </div>
          {page === 'schedule' && (
            <ScheduleViewPage
              dashboard={dashboard}
              selectedScenarioId={selectedScenarioId}
              onSelectScenario={setSelectedScenarioId}
              onBackToConfig={() => setPage('configure')}
              onInspectInCanvas={handleInspectInCanvas}
            />
          )}
          {page === 'analytics' && (
            <DeepAnalyticsPage scenarios={dashboard.scenarios} analytics={analytics} />
          )}
        </>
      )}
    </AppShell>
    {dashboard && analytics && (
      <OnboardingGuide
        open={tourOpen}
        onClose={handleCloseTour}
        onComplete={handleCloseTour}
      />
    )}
    </>
  );
};

export default App;
