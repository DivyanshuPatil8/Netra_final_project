import React, { useState } from "react";

/**
 * NETRA Investigator Console Drawer
 * Designed with warm light cream background (#F6F2EB), soft off-white cards (#FFFFFF),
 * dark navy accents (#1E3A5F / #0F294A), and subtle border strokes (#E5E0D8).
 */
export default function InvestigatorConsole({
  isOpen = true,
  onClose,
  entity = null,
  onExport,
  onTraceNetwork,
  onAiBrief,
  onSelectEntity,
  candidateActors = [],
}) {
  const [accordionOpen, setAccordionOpen] = useState(false);

  // Fallback entity demo data matching user specification
  const currentEntity = entity || {
    id: "target-deepak-yadav",
    name: "Deepak Yadav",
    role: "Courier",
    verificationStatus: "Registry-verified",
    riskTier: "HIGH",
    priorConvictions: 2,
    hometown: "Ghaziabad",
    threatFlags: [
      { id: "flag-1", severity: "CRITICAL", text: "Repeat co-accused cluster" },
      { id: "flag-2", severity: "HIGH", text: "Burner / shared handset" },
      { id: "flag-3", severity: "ACTIVE", text: "Known network broker" },
    ],
    connections: [
      { id: "c-1", label: "Imran Sheikh", relation: "Directs", count: 1 },
      { id: "c-2", label: "SBI A/C 98124401", relation: "Transacted", count: 14 },
      { id: "c-3", label: "+91 98112-99812", relation: "Uses device", count: 8 },
    ],
    metrics: {
      pageRank: 0.04182,
      betweenness: 0.1842,
      closeness: 0.4219,
      kCore: 3,
      degree: 16,
      weightedDegree: 42,
      isArticulation: false,
    },
  };

  const getRiskBadgeStyles = (tier) => {
    switch (tier?.toUpperCase()) {
      case "CRITICAL":
        return "bg-rose-500 text-white shadow-rose-500/30";
      case "HIGH":
        return "bg-amber-500 text-white shadow-amber-500/30";
      case "MEDIUM":
        return "bg-blue-600 text-white shadow-blue-500/30";
      default:
        return "bg-emerald-600 text-white shadow-emerald-500/30";
    }
  };

  const getThreatPillStyles = (severity) => {
    switch (severity?.toUpperCase()) {
      case "CRITICAL":
        return "bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100 hover:border-rose-300";
      case "HIGH":
        return "bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100 hover:border-amber-300";
      default:
        return "bg-slate-100 text-[#1E3A5F] border-slate-200 hover:bg-slate-200 hover:border-slate-300";
    }
  };

  return (
    <>
      {/* Sliding Drawer Container */}
      <aside
        className={`fixed right-0 top-[60px] bottom-[24px] w-[410px] bg-[#F6F2EB] border-l border-[#E5E0D8] z-40 flex flex-col shadow-[-20px_0_50px_rgba(15,41,74,0.12)] transition-transform duration-300 ease-out ${
          isOpen ? "translate-x-0" : "translate-x-full"
        }`}
        aria-label="Investigator Console"
      >
        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3.5 scrollbar-thin scrollbar-thumb-[#D9D2C7]">
          {/* Top Hero & Profile Card */}
          <div className="bg-white border border-[#E5E0D8] rounded-2xl overflow-hidden shadow-sm">
            {/* Abstract Intelligence / Network Grid Banner */}
            <div className="relative h-28 bg-gradient-to-br from-[#1E3A5F] via-[#152E4D] to-[#0F294A] overflow-hidden">
              {/* Abstract Constellation & Network Grid SVG Artwork */}
              <svg
                className="absolute inset-0 w-full h-full opacity-35 pointer-events-none"
                viewBox="0 0 400 110"
                preserveAspectRatio="none"
              >
                <defs>
                  <pattern id="rcGrid" width="22" height="22" patternUnits="userSpaceOnUse">
                    <path d="M 22 0 L 0 0 0 22" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="0.8" />
                    <circle cx="22" cy="0" r="1.2" fill="rgba(255,255,255,0.2)" />
                  </pattern>
                </defs>
                <rect width="100%" height="100%" fill="url(#rcGrid)" />
                <circle cx="45" cy="35" r="4" fill="#38BDF8" />
                <circle cx="120" cy="22" r="3.2" fill="#818CF8" />
                <circle cx="210" cy="65" r="5" fill="#F472B6" />
                <circle cx="310" cy="30" r="3.5" fill="#34D399" />
                <circle cx="360" cy="75" r="4.2" fill="#FBBF24" />
                <line x1="45" y1="35" x2="120" y2="22" stroke="rgba(255,255,255,0.25)" strokeWidth="1.2" strokeDasharray="3,3" />
                <line x1="120" y1="22" x2="210" y2="65" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
                <line x1="210" y1="65" x2="310" y2="30" stroke="rgba(255,255,255,0.25)" strokeWidth="1.2" />
                <line x1="310" y1="30" x2="360" y2="75" stroke="rgba(255,255,255,0.2)" strokeWidth="1" strokeDasharray="2,2" />
              </svg>

              {/* Close Drawer Button */}
              {onClose && (
                <button
                  onClick={onClose}
                  className="absolute top-2.5 left-2.5 w-7 h-7 rounded-full bg-white/20 hover:bg-white/30 backdrop-blur-sm border border-white/30 text-white flex items-center justify-center text-xs transition shadow-sm z-10"
                  title="Close Console"
                >
                  ✕
                </button>
              )}

              {/* Status Badge (Risk Level) */}
              <div
                className={`absolute top-2.5 right-3 text-[10px] font-bold tracking-wider uppercase px-2.5 py-1 rounded-full flex items-center gap-1.5 shadow-md ${getRiskBadgeStyles(
                  currentEntity.riskTier
                )}`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-current animate-ping" />
                <span>Risk Level: {currentEntity.riskTier}</span>
              </div>
            </div>

            {/* Target Avatar & Activity Indicator Row */}
            <div className="flex items-end justify-between px-4 -mt-8 relative z-10">
              {/* Circular Target Silhouette */}
              <div className="w-[68px] h-[68px] rounded-full bg-[#FAF5EF] border-[3.5px] border-white shadow-md flex items-center justify-center text-[#1E3A5F] overflow-hidden">
                <svg
                  className="w-11 h-11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                  <circle cx="12" cy="7" r="4"></circle>
                </svg>
              </div>

              {/* Adjacent Multi-Color Activity Indicator Bar */}
              <div className="flex flex-col items-end gap-1 mb-1">
                <span className="text-[9px] font-bold tracking-wider text-[#8C8275] uppercase">
                  Signal Activity
                </span>
                <div className="flex items-center gap-1 bg-white border border-[#E5E0D8] rounded-full px-2 py-1 shadow-sm">
                  <span className="w-2 h-2 rounded-full bg-sky-400" title="Telecoms active" />
                  <span className="w-2 h-2 rounded-full bg-emerald-500" title="Banking records" />
                  <span className="w-2 h-2 rounded-full bg-amber-500" title="Hardware match" />
                  <span className="w-2 h-2 rounded-full bg-rose-500" title="Criminal syndicate" />
                </div>
              </div>
            </div>

            {/* Profile Info & Condensed 3-Column Stats Grid */}
            <div className="p-4 pt-2">
              <h2 className="text-xl font-bold text-[#0F294A] leading-tight tracking-tight">
                {currentEntity.name}
              </h2>
              <p className="text-xs font-medium text-[#64748B] mb-3.5">
                {currentEntity.role} / {currentEntity.verificationStatus}
              </p>

              {/* Primary Stats Card: 3-Column Quick-Stats Box */}
              <div className="grid grid-cols-3 bg-[#FAF5EF] border border-[#E5E0D8] rounded-xl p-2.5 text-center divide-x divide-[#E5E0D8]">
                <div className="flex flex-col items-center justify-center px-1">
                  <span className="text-sm font-bold text-rose-600">
                    [ {currentEntity.riskTier} ]
                  </span>
                  <span className="text-[9px] font-semibold text-[#8C8275] uppercase tracking-wider mt-0.5">
                    Risk Tier
                  </span>
                </div>
                <div className="flex flex-col items-center justify-center px-1">
                  <span className="text-sm font-bold text-[#0F294A]">
                    [ {currentEntity.priorConvictions} ]
                  </span>
                  <span className="text-[9px] font-semibold text-[#8C8275] uppercase tracking-wider mt-0.5">
                    Prior Convictions
                  </span>
                </div>
                <div className="flex flex-col items-center justify-center px-1">
                  <span className="text-xs font-bold text-[#0F294A] truncate max-w-full">
                    {currentEntity.hometown}
                  </span>
                  <span className="text-[9px] font-semibold text-[#8C8275] uppercase tracking-wider mt-0.5">
                    Hometown
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Section: Threat & Anomaly Flags */}
          <div className="bg-white border border-[#E5E0D8] rounded-2xl p-4 shadow-sm">
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-[11px] font-bold text-[#0F294A] tracking-wider uppercase">
                CRITICAL FLAGS
              </h3>
              <span className="text-[10px] font-mono bg-[#FAF5EF] text-[#1E3A5F] border border-[#E5E0D8] px-1.5 py-0.5 rounded-full">
                {currentEntity.threatFlags?.length || 0} Active
              </span>
            </div>

            {/* Stacked Horizontal Threat Pills */}
            <div className="flex flex-col gap-2">
              {currentEntity.threatFlags?.map((flag) => (
                <div
                  key={flag.id}
                  className={`flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${getThreatPillStyles(
                    flag.severity
                  )}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs">⚠</span>
                    <span>
                      <b>{flag.severity}:</b> {flag.text}
                    </span>
                  </div>
                  <span className="text-[10px] opacity-60">→</span>
                </div>
              ))}
            </div>
          </div>

          {/* Section: Connected Entities Preview */}
          {currentEntity.connections && currentEntity.connections.length > 0 && (
            <div className="bg-white border border-[#E5E0D8] rounded-2xl p-4 shadow-sm">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="text-[11px] font-bold text-[#0F294A] tracking-wider uppercase">
                  Connected Entities
                </h3>
                <span className="text-[10px] font-mono bg-[#FAF5EF] text-[#1E3A5F] border border-[#E5E0D8] px-1.5 py-0.5 rounded-full">
                  {currentEntity.connections.length} Links
                </span>
              </div>
              <div className="space-y-1.5">
                {currentEntity.connections.map((c) => (
                  <div
                    key={c.id}
                    onClick={() => onSelectEntity && onSelectEntity(c.id)}
                    className="flex items-center justify-between py-1 px-2 rounded-lg text-xs hover:bg-[#FAF5EF] cursor-pointer transition text-[#64748B] hover:text-[#0F294A]"
                  >
                    <span className="font-medium text-[#0F294A]">{c.label}</span>
                    <span className="text-[10px] font-mono bg-slate-100 text-[#1E3A5F] px-1.5 py-0.5 rounded">
                      {c.relation} {c.count > 1 ? `×${c.count}` : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Collapsible Accordion: Advanced Graph Metrics */}
          <div className="bg-white border border-[#E5E0D8] rounded-2xl overflow-hidden shadow-sm">
            <button
              onClick={() => setAccordionOpen(!accordionOpen)}
              className="w-full flex items-center justify-between p-3.5 text-[11px] font-bold text-[#0F294A] tracking-wider uppercase hover:bg-[#FAF5EF] transition"
            >
              <span>Advanced Graph Metrics</span>
              <span
                className={`text-xs text-[#64748B] transition-transform duration-200 ${
                  accordionOpen ? "rotate-180" : ""
                }`}
              >
                ▼
              </span>
            </button>

            {accordionOpen && (
              <div className="p-3.5 pt-1 border-t border-[#E5E0D8] bg-[#FAF5EF] flex flex-col gap-2.5">
                {/* Metric Item: PageRank */}
                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-[#64748B]">PageRank Influence</span>
                    <span className="font-mono font-semibold text-[#0F294A]">
                      {currentEntity.metrics.pageRank?.toFixed(5)}
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#E5E0D8] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#1E3A5F] to-sky-500 rounded-full"
                      style={{ width: `${Math.min(100, (currentEntity.metrics.pageRank / 0.08) * 100)}%` }}
                    />
                  </div>
                </div>

                {/* Metric Item: Betweenness */}
                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-[#64748B]">Betweenness (Brokerage)</span>
                    <span className="font-mono font-semibold text-[#0F294A]">
                      {currentEntity.metrics.betweenness?.toFixed(4)}
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#E5E0D8] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#1E3A5F] to-sky-500 rounded-full"
                      style={{ width: `${Math.min(100, (currentEntity.metrics.betweenness / 0.3) * 100)}%` }}
                    />
                  </div>
                </div>

                {/* Metric Item: Closeness */}
                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-[#64748B]">Closeness Centrality</span>
                    <span className="font-mono font-semibold text-[#0F294A]">
                      {currentEntity.metrics.closeness?.toFixed(4)}
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#E5E0D8] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#1E3A5F] to-sky-500 rounded-full"
                      style={{ width: `${Math.min(100, (currentEntity.metrics.closeness / 0.8) * 100)}%` }}
                    />
                  </div>
                </div>

                {/* Metric Item: K-Core */}
                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-[#64748B]">K-Core Depth</span>
                    <span className="font-mono font-semibold text-[#0F294A]">
                      Core {currentEntity.metrics.kCore}
                    </span>
                  </div>
                  <div className="h-1.5 bg-[#E5E0D8] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#1E3A5F] to-sky-500 rounded-full"
                      style={{ width: `${(currentEntity.metrics.kCore / 5) * 100}%` }}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Action Bar Pinned to Drawer Bottom */}
        <div className="sticky bottom-0 bg-white border-t border-[#E5E0D8] p-3.5 grid grid-cols-[1fr_1.15fr_1.35fr] gap-2 shadow-[0_-4px_16px_rgba(15,41,74,0.05)] z-20">
          {/* Export Button (Outline) */}
          <button
            onClick={() => onExport && onExport(currentEntity)}
            className="flex items-center justify-center gap-1.5 text-xs font-semibold px-2.5 py-2 rounded-xl border border-[#E5E0D8] bg-[#FAF5EF] text-[#1E3A5F] hover:bg-[#F1ECE3] hover:border-[#D6CEBE] transition active:scale-[0.98]"
          >
            <span>⤓</span> Export
          </button>

          {/* Trace Network Button (Outline) */}
          <button
            onClick={() => onTraceNetwork && onTraceNetwork(currentEntity)}
            className="flex items-center justify-center gap-1.5 text-xs font-semibold px-2.5 py-2 rounded-xl border border-[#E5E0D8] bg-[#FAF5EF] text-[#1E3A5F] hover:bg-[#F1ECE3] hover:border-[#D6CEBE] transition active:scale-[0.98]"
          >
            <span>☩</span> Trace Net
          </button>

          {/* AI Brief Button (Primary Dark Navy) */}
          <button
            onClick={() => onAiBrief && onAiBrief(currentEntity)}
            className="flex items-center justify-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl bg-[#1E3A5F] hover:bg-[#0F294A] text-white shadow-md shadow-[#1E3A5F]/25 transition active:scale-[0.98]"
          >
            <span>✨</span> AI Brief
          </button>
        </div>
      </aside>
    </>
  );
}

