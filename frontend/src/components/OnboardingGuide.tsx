import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Sparkles, X } from 'lucide-react';

interface OnboardingGuideProps {
  open: boolean;
  onClose: () => void;
  onComplete: () => void;
}

interface TourStep {
  selector: string;
  title: string;
  desc: string;
  tip: string;
  placement: 'center' | 'right' | 'bottom-left';
}

const TOUR_STEPS: TourStep[] = [
  {
    selector: '[data-tour="canvas-stage"]',
    title: '拖动站点改距离，点数字可手敲',
    desc: '画布上已经摆好 1 个中心和 6 个示范站点。按住任意站点拖动就能实时变公里数；直接点连线上的「85 km」胶囊，还能手敲精确距离！',
    tip: '空白处按住可拖动画布，滚轮可自由缩放',
    placement: 'center',
  },
  {
    selector: '[data-tour="tool-add"]',
    title: '像搭积木一样自由加中心、加站点',
    desc: '点左侧「加中心」或「加站点」，再点画布任意空位就能新建线路。点中任意站点后，右侧小卡片可以改名字、早晚班货量、大促倍率和站点间串点距离。',
    tip: '支持「8 中心 · 48 站点」超大全国案例，点「案例导入」一键体验',
    placement: 'right',
  },
  {
    selector: '[data-tour="tool-physics"]',
    title: '自定义车型载重与 24h 配送时效',
    desc: '点左侧「车型时效」抽屉，自由调大/小车载重、容积、65/80 km/h 车速、昼夜发车与晚高峰拥堵，画布即时亮起红绿灯预警！',
    tip: '抽屉内还能调排班天数、波动剧本和运价规则',
    placement: 'right',
  },
  {
    selector: '[data-tour="solve-cta"]',
    title: '一键排班，自动开跑 24h 动态对比',
    desc: '点右上角蓝色「一键排班求解」，画布原地自动开跑 24h 动态小货车动画！可直接切换「优化前 vs 优化后」，一眼看懂串点蓝弧、换型车型、砍外包与减排 CO₂。',
    tip: '顶部「? 新手指引」随时可以重新打开本教程',
    placement: 'bottom-left',
  },
];

export const ONBOARDING_STORAGE_KEY = 'linehaul_onboarding_v4_done';

export const OnboardingGuide: React.FC<OnboardingGuideProps> = ({ open, onClose, onComplete }) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!open) return;
    setStepIdx(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const updateRect = () => {
      const sel = TOUR_STEPS[stepIdx]?.selector;
      if (!sel) {
        setRect(null);
        return;
      }
      const el = document.querySelector(sel);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          setRect(r);
          return;
        }
      }
      setRect(null);
    };
    updateRect();
    const rafId = window.requestAnimationFrame(updateRect);
    const timerId = window.setTimeout(updateRect, 150);
    window.addEventListener('resize', updateRect);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      window.removeEventListener('resize', updateRect);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, stepIdx, onClose]);

  if (!open) return null;

  const step = TOUR_STEPS[stepIdx];
  const isLast = stepIdx === TOUR_STEPS.length - 1;
  const pad = 8;

  // Compute safe popover card coordinates inside viewport
  const cardW = 340;
  let cardStyle: React.CSSProperties = {
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
  };

  if (rect && step.placement !== 'center') {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (step.placement === 'right') {
      const left = Math.min(vw - cardW - 20, rect.right + 18);
      const top = Math.max(82, Math.min(vh - 250, rect.top + rect.height / 2 - 110));
      cardStyle = { top, left };
    } else if (step.placement === 'bottom-left') {
      const left = Math.max(20, Math.min(vw - cardW - 20, rect.right - cardW));
      const top = Math.min(vh - 240, rect.bottom + 16);
      cardStyle = { top, left };
    }
  } else if (rect && step.placement === 'center') {
    cardStyle = {
      bottom: 84,
      left: '50%',
      transform: 'translateX(-50%)',
    };
  }

  const handleFinish = () => {
    try {
      window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
    onComplete();
  };

  const handleSkip = () => {
    try {
      window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] pointer-events-auto">
      {/* Subtle scrim */}
      <div
        className="absolute inset-0 transition-opacity duration-200"
        style={{ backgroundColor: step.placement === 'center' ? 'rgba(15, 23, 42, 0.28)' : 'rgba(15, 23, 42, 0.42)' }}
        onClick={handleSkip}
      />

      {/* Spotlight ring around target element */}
      {rect && step.placement !== 'center' && (
        <div
          className="fixed rounded-[18px] pointer-events-none transition-all duration-300 onboarding-spotlight-ring"
          style={{
            top: Math.max(4, rect.top - pad),
            left: Math.max(4, rect.left - pad),
            width: rect.width + pad * 2,
            height: rect.height + pad * 2,
          }}
        />
      )}

      {/* Glass Coachmark Card */}
      <div
        className="fixed w-[340px] max-w-[calc(100vw-32px)] rounded-[22px] border p-5 space-y-3.5 studio-floating-panel transition-all duration-300"
        style={cardStyle}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className="w-6 h-6 rounded-full inline-flex items-center justify-center text-white text-[11px] font-bold"
              style={{ background: 'linear-gradient(135deg, #0071e3, #0ea5e9)' }}
            >
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--accent-primary)' }}>
              新手指引 · {stepIdx + 1} / {TOUR_STEPS.length}
            </span>
          </div>
          <button
            onClick={handleSkip}
            className="p-1 rounded-full hover:bg-black/5 cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
            aria-label="跳过引导"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-1.5">
          <h3 className="text-[15px] font-bold leading-snug">{step.title}</h3>
          <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {step.desc}
          </p>
        </div>

        <div
          className="text-[11px] px-3 py-1.5 rounded-xl"
          style={{ backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
        >
          小贴士：{step.tip}
        </div>

        {/* Step dots + controls */}
        <div className="flex items-center justify-between pt-1">
          <div className="flex items-center gap-1.5">
            {TOUR_STEPS.map((_, i) => (
              <span
                key={i}
                className="h-1.5 rounded-full transition-all"
                style={{
                  width: i === stepIdx ? 18 : 6,
                  backgroundColor: i === stepIdx ? 'var(--accent-primary)' : 'var(--border-strong)',
                }}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={handleSkip}
              className="px-2.5 py-1.5 rounded-full text-[11.5px] font-medium cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              跳过
            </button>
            {stepIdx > 0 && (
              <button
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                className="apple-press inline-flex items-center gap-1 px-3 py-1.5 rounded-full border text-xs font-semibold cursor-pointer"
                style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-surface)' }}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                上一步
              </button>
            )}
            <button
              onClick={() => (isLast ? handleFinish() : setStepIdx((i) => i + 1))}
              className="apple-press inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-xs font-semibold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              {isLast ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  开始上手
                </>
              ) : (
                <>
                  下一步
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
