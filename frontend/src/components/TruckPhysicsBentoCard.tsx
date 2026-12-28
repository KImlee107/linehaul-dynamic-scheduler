import React from 'react';
import { Gauge, Scale, Box, Clock } from 'lucide-react';

interface TruckPhysicsBentoCardProps {
  largeName: string;
  smallName: string;
  largeVolCap: number;
  smallVolCap: number;
  largePayloadTons: number;
  smallPayloadTons: number;
  cageWeightKg: number;
  underloadThreshold: number;
  avgSpeedKmh: number;
  unloadMin: number;
}

export function calcEffectiveCap(
  volCap: number,
  payloadTons: number,
  cageWeightKg: number,
  underloadThreshold: number
) {
  const safeKg = Math.max(10, cageWeightKg);
  const weightCap = Math.max(10, Math.floor((payloadTons * 1000) / safeKg));
  const rawEff = Math.min(volCap, weightCap);
  const limiting: 'weight' | 'volume' = weightCap < volCap ? 'weight' : 'volume';

  const thr = Math.round(Math.round(underloadThreshold * 20)) / 20;
  const step = Math.abs(Math.round(thr * 10) - thr * 10) < 1e-4 ? 10 : 20;
  let eff = rawEff;
  if (Math.abs(Math.round(eff * thr) - eff * thr) > 1e-6) {
    eff = Math.max(20, Math.floor(eff / step) * step);
    if (Math.abs(Math.round(eff * thr) - eff * thr) > 1e-6) {
      eff = Math.max(20, Math.floor(rawEff / 20) * 20);
    }
  }

  const loadedTons = Number(((eff * safeKg) / 1000).toFixed(2));
  const volUtilPct = Math.min(100, Number(((eff / Math.max(1, volCap)) * 100).toFixed(1)));
  const weightUtilPct = Math.min(100, Number(((loadedTons / Math.max(0.1, payloadTons)) * 100).toFixed(1)));

  return {
    volCap,
    payloadTons,
    weightCap,
    effectiveCap: eff,
    limiting,
    loadedTons,
    volUtilPct,
    weightUtilPct,
  };
}

const TruckSilhouette: React.FC<{ isLarge: boolean; accentColor: string }> = ({ isLarge, accentColor }) => (
  <svg viewBox="0 0 92 38" className={isLarge ? 'w-[76px] h-8 shrink-0' : 'w-[62px] h-7 shrink-0'}>
    {/* Cargo box */}
    <rect
      x={isLarge ? '4' : '12'}
      y="5"
      width={isLarge ? '54' : '44'}
      height="22"
      rx="5"
      fill={accentColor}
      opacity="0.16"
      stroke={accentColor}
      strokeWidth="1.6"
    />
    {/* Internal cage slots hint */}
    <line x1={isLarge ? '22' : '26'} y1="9" x2={isLarge ? '22' : '26'} y2="23" stroke={accentColor} strokeWidth="1" opacity="0.35" />
    <line x1={isLarge ? '40' : '41'} y1="9" x2={isLarge ? '40' : '41'} y2="23" stroke={accentColor} strokeWidth="1" opacity="0.35" />
    {/* Cab */}
    <path
      d="M61 11 H76 L85 19 V27 H61 Z"
      fill={accentColor}
      opacity="0.24"
      stroke={accentColor}
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    {/* Windshield */}
    <path d="M68 13.5 H74.5 L80 18.5 H68 Z" fill="var(--bg-surface)" opacity="0.85" />
    {/* Wheels */}
    <circle cx={isLarge ? '18' : '24'} cy="29" r="5" fill="var(--text-primary)" />
    <circle cx={isLarge ? '18' : '24'} cy="29" r="2" fill="var(--bg-surface)" />
    {isLarge && (
      <>
        <circle cx="31" cy="29" r="5" fill="var(--text-primary)" />
        <circle cx="31" cy="29" r="2" fill="var(--bg-surface)" />
      </>
    )}
    <circle cx="72" cy="29" r="5" fill="var(--text-primary)" />
    <circle cx="72" cy="29" r="2" fill="var(--bg-surface)" />
  </svg>
);

const VehicleRow: React.FC<{
  name: string;
  isLarge: boolean;
  stats: ReturnType<typeof calcEffectiveCap>;
}> = ({ name, isLarge, stats }) => {
  const isWeightLimited = stats.limiting === 'weight';
  const accent = isWeightLimited ? '#d97706' : '#059669';

  return (
    <div className="bento-tile p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <TruckSilhouette isLarge={isLarge} accentColor={isLarge ? '#0071e3' : '#0284c7'} />
          <div className="min-w-0">
            <div className="text-xs font-bold truncate">{name}</div>
            <div className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
              有效上限 <strong style={{ color: 'var(--text-primary)' }}>{stats.effectiveCap}</strong> 笼
              （约 {stats.loadedTons} 吨）
            </div>
          </div>
        </div>

        <span
          className="text-[10px] font-bold px-2 py-1 rounded-full shrink-0"
          style={{
            backgroundColor: isWeightLimited ? 'var(--accent-amber-soft)' : 'var(--accent-emerald-soft)',
            color: accent,
          }}
        >
          {isWeightLimited ? '重货 · 载重受限' : '泡货 · 体积受限'}
        </span>
      </div>

      {/* Dual physical constraint progress bars */}
      <div className="grid grid-cols-2 gap-3 text-[10.5px]">
        <div className="space-y-1">
          <div className="flex items-center justify-between tabular-nums">
            <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
              <Box className="w-3 h-3" /> 容积占用
            </span>
            <span className="font-semibold">
              {stats.effectiveCap}/{stats.volCap} 笼 ({stats.volUtilPct}%)
            </span>
          </div>
          <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--border-hairline)' }}>
            <div
              className="h-full rounded-full transition-all duration-200"
              style={{
                width: `${stats.volUtilPct}%`,
                backgroundColor: isWeightLimited ? '#0071e3' : '#059669',
              }}
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between tabular-nums">
            <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
              <Scale className="w-3 h-3" /> 载重占用
            </span>
            <span className="font-semibold">
              {stats.loadedTons}/{stats.payloadTons}t ({stats.weightUtilPct}%)
            </span>
          </div>
          <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--border-hairline)' }}>
            <div
              className="h-full rounded-full transition-all duration-200"
              style={{
                width: `${stats.weightUtilPct}%`,
                backgroundColor: isWeightLimited ? '#d97706' : '#0284c7',
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

export const TruckPhysicsBentoCard: React.FC<TruckPhysicsBentoCardProps> = ({
  largeName,
  smallName,
  largeVolCap,
  smallVolCap,
  largePayloadTons,
  smallPayloadTons,
  cageWeightKg,
  underloadThreshold,
  avgSpeedKmh,
  unloadMin,
}) => {
  const rawLarge = calcEffectiveCap(largeVolCap, largePayloadTons, cageWeightKg, underloadThreshold);
  const rawSmall = calcEffectiveCap(smallVolCap, smallPayloadTons, cageWeightKg, underloadThreshold);

  // Match backend guardrail (small_cap <= large_cap - 10)
  const smallStats = { ...rawSmall };
  const largeStats = { ...rawLarge };
  if (smallStats.effectiveCap >= largeStats.effectiveCap) {
    smallStats.effectiveCap = Math.max(20, largeStats.effectiveCap - 10);
    smallStats.loadedTons = Number(((smallStats.effectiveCap * cageWeightKg) / 1000).toFixed(2));
  }

  return (
    <div className="bento-card p-5 space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-xs font-bold tracking-tight">实时货车物理装载仿真</div>
          <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            拖动左方「单笼均重」或「载重量」，即时看清泡货/重货瓶颈
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        <VehicleRow name={largeName || '主力大车'} isLarge stats={largeStats} />
        <VehicleRow name={smallName || '灵活小车'} isLarge={false} stats={smallStats} />
      </div>

      <div
        className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t text-[11px] tabular-nums"
        style={{ borderColor: 'var(--border-hairline)', color: 'var(--text-muted)' }}
      >
        <span className="inline-flex items-center gap-1">
          <Scale className="w-3 h-3" /> 单笼均重 <strong style={{ color: 'var(--text-primary)' }}>{cageWeightKg} kg</strong>
        </span>
        <span className="inline-flex items-center gap-1">
          <Gauge className="w-3 h-3" /> 均速 <strong style={{ color: 'var(--text-primary)' }}>{avgSpeedKmh} km/h</strong>
        </span>
        <span className="inline-flex items-center gap-1">
          <Clock className="w-3 h-3" /> 卸货 <strong style={{ color: 'var(--text-primary)' }}>{unloadMin} min</strong>
        </span>
      </div>
    </div>
  );
};
