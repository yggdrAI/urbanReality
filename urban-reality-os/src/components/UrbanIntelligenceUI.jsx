// ================================================
// UrbanIntelligenceUI.jsx — Integrated UI Container
// ================================================
// Mounts all 3 UI components with proper binding
// to core engines. Manages UI state and interactions.
// ================================================

import React, { useState, useCallback, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import BuildPanel from '../ui/build/BuildPanel';
import InsightsPanel from './InsightsPanel';
import PredictionViewer from './PredictionViewer';
import styles from './UrbanIntelligenceUI.module.css';
import EventBus from '../core/EventBus';
import useBudgetStore from '../state/useBudgetStore';
import useMapStore from '../store/useMapStore';
import useRenderProfiler from '../hooks/useRenderProfiler';

function mapTrafficSnapshot(snapshot) {
  const metrics = snapshot?.metrics || {};
  const edges = snapshot?.graph?.edges || [];
  const vehicles = snapshot?.vehicles || [];
  const congestedEdges = edges.filter((edge) => (edge?.trafficLoad || 0) > 0.7).length;

  return {
    vehicles: vehicles.length,
    edges: edges.length,
    congestion: Number(metrics.congestion) || 0,
    averageSpeedKph: Number(metrics.averageSpeedKph) || ((Number(metrics.averageSpeed) || 0) * 3.6),
    vehicleDensity: Number(metrics.vehicleDensity) || 0,
    congestedEdges,
    dataHealth: {
      status: metrics?.dataHealth?.status || 'warn',
      message: metrics?.dataHealth?.message || 'Traffic data health unknown',
      mapEdges: Number(metrics?.dataHealth?.mapEdges) || 0,
      customEdges: Number(metrics?.dataHealth?.customEdges) || 0,
    },
  };
}

function useAnimatedBudget(target) {
  const [value, setValue] = useState(target);

  useEffect(() => {
    const start = value;
    const delta = target - start;
    const duration = 320;
    const startedAt = performance.now();
    let raf = 0;

    const tick = (ts) => {
      const progress = Math.min(1, (ts - startedAt) / duration);
      const eased = 1 - (1 - progress) * (1 - progress);
      setValue(Math.round(start + delta * eased));
      if (progress < 1) raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  return value;
}

/**
 * Integrated UI container managing:
 * - BuilderUI (SimCity-style construction)
 * - InsightsPanel (AI recommendations)
 * - PredictionViewer (growth forecasting)
 */
export default function UrbanIntelligenceUI({
  engines,
  initError,
  onPanelChange,
}) {
  useRenderProfiler('UrbanIntelligenceUI');

  const { buildEngine, aiAssistant, predictionEngine, trafficEngine } = engines || {};
  const trafficLayerEnabled = useMapStore((s) => Boolean(s.layers?.traffic));

  // ═══════════════════════════════════════════════════════════
  // Safety Check
  // ═══════════════════════════════════════════════════════════
  if (!engines || Object.keys(engines).length === 0) {
    return (
      <div className={styles.container} style={{ zIndex: 10020 }}>
        <div style={{ padding: '14px', color: '#fff' }}>
          <strong>Urban Intelligence</strong>
          <p>Loading engines... If this persists, check console for initialization errors.</p>
          {initError && (
            <p style={{ marginTop: 8, color: '#ff9999', fontSize: 12 }}>
              Error: {initError.message || String(initError)}
            </p>
          )}
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════
  // State Management
  // ═══════════════════════════════════════════════════════════
  const [activePanel, setActivePanel] = useState('builder'); // 'builder' | 'insights' | 'predictions'
  const [isExpanded, setIsExpanded] = useState(true);
  const [isPanelOpen, setIsPanelOpen] = useState(true);
  const budget = useBudgetStore((s) => s.value);
  const animatedBudget = useAnimatedBudget(budget);
  const [insights, setInsights] = useState([]);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [trafficDebug, setTrafficDebug] = useState({
    vehicles: 0,
    edges: 0,
    congestion: 0,
    averageSpeedKph: 0,
    vehicleDensity: 0,
    congestedEdges: 0,
    dataHealth: {
      status: 'warn',
      message: 'Traffic data health unknown',
      mapEdges: 0,
      customEdges: 0,
    },
  });
  const [trafficDebugOpen, setTrafficDebugOpen] = useState(false);

  // ═══════════════════════════════════════════════════════════
  // Event Listeners
  // ═══════════════════════════════════════════════════════════
  useEffect(() => {
    // Listen for AI analysis completion
    const onAnalysisComplete = (data) => {
      setInsights(data.insights || []);
      setAnalysisLoading(false);
    };
    EventBus.on('assistant:analysis-complete', onAnalysisComplete);

    // Listen for analysis start
    const onAnalysisStart = () => {
      setAnalysisLoading(true);
    };
    EventBus.on('assistant:analysis-start', onAnalysisStart);

    return () => {
      EventBus.off('assistant:analysis-complete', onAnalysisComplete);
      EventBus.off('assistant:analysis-start', onAnalysisStart);
    };
  }, []);

  useEffect(() => {
    if (!trafficEngine) return undefined;

    const updateFromEngine = () => {
      try {
        const snapshot = trafficEngine.getTrafficSnapshot?.();
        if (snapshot) setTrafficDebug(mapTrafficSnapshot(snapshot));
      } catch (_) {
        // Keep UI resilient if engine is temporarily unavailable.
      }
    };

    const onTrafficUpdated = (snapshot) => {
      setTrafficDebug(mapTrafficSnapshot(snapshot));
    };

    EventBus.on('traffic:updated', onTrafficUpdated);
    updateFromEngine();
    const intervalId = window.setInterval(updateFromEngine, 1000);

    return () => {
      EventBus.off('traffic:updated', onTrafficUpdated);
      window.clearInterval(intervalId);
    };
  }, [trafficEngine]);

  useEffect(() => {
    if (!trafficLayerEnabled) {
      setTrafficDebugOpen(false);
    }
  }, [trafficLayerEnabled]);

  // ═══════════════════════════════════════════════════════════
  // Callbacks
  // ═══════════════════════════════════════════════════════════
  const handlePanelChange = useCallback((panel) => {
    setActivePanel(panel);
    onPanelChange?.(panel);
  }, [onPanelChange]);

  const handleToggleExpand = useCallback(() => {
    setIsExpanded(prev => !prev);
  }, []);

  const handleClose = useCallback(() => {
    setIsPanelOpen(false);
  }, []);

  // ═══════════════════════════════════════════════════════════
  // Render
  // ═══════════════════════════════════════════════════════════
  if (!engines) {
    return null; // Not ready yet
  }

  if (!isPanelOpen) {
    return (
      <button
        className={styles.reopenBtn}
        onClick={() => setIsPanelOpen(true)}
        title="Reopen Urban Intelligence Panel"
      >
        💡
      </button>
    );
  }

  return (
    <div className={styles.container}>
      {/* ── Tab Navigation ── */}
      <div className={styles.tabNav}>
        <div className={styles.tabsWrapper}>
          <button
            className={`${styles.tab} ${activePanel === 'builder' ? styles.active : ''}`}
            onClick={() => handlePanelChange('builder')}
            title="SimCity-style building interface"
          >
            🏗️ Build
          </button>
          <button
            className={`${styles.tab} ${activePanel === 'insights' ? styles.active : ''}`}
            onClick={() => handlePanelChange('insights')}
            title="AI-generated insights and recommendations"
          >
            💡 Insights
          </button>
          <button
            className={`${styles.tab} ${activePanel === 'predictions' ? styles.active : ''}`}
            onClick={() => handlePanelChange('predictions')}
            title="Growth forecasts and scenarios"
          >
            🔮 Predictions
          </button>
        </div>
        <div className={styles.tabControls}>
          <button
            className={styles.closeBtn}
            onClick={handleClose}
            title="Close panel"
          >
            ✕
          </button>
        </div>
      </div>

      {/* ── Panel Content ── */}
      <AnimatePresence mode="wait">
        {isExpanded && (
          <motion.div
            key={activePanel}
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            transition={{ duration: 0.2 }}
            className={styles.panelContent}
          >
            {/* Builder Panel */}
            {activePanel === 'builder' && buildEngine && (
              <div className={styles.builderWrapper}>
                <h2 className={styles.title}>🏗️ City Builder</h2>
                <div className={styles.budgetDisplay}>
                  Budget: <strong>${animatedBudget.toLocaleString()}</strong> credits
                </div>
                <ErrorBoundary>
                  <BuildPanel
                    buildEngine={buildEngine}
                  />
                </ErrorBoundary>
              </div>
            )}

            {/* Insights Panel */}
            {activePanel === 'insights' && aiAssistant && (
              <div className={styles.insightsWrapper}>
                <h2 className={styles.title}>💡 AI Insights & Recommendations</h2>
                {analysisLoading && (
                  <div className={styles.loading}>
                    <span>🔄 Analyzing city state...</span>
                  </div>
                )}
                <ErrorBoundary>
                  <InsightsPanel
                    aiAssistant={aiAssistant}
                    insights={insights}
                    loading={analysisLoading}
                    onRefresh={() => {
                      EventBus.emit('assistant:analysis-start');
                      try {
                        aiAssistant?.analyzeCity?.({
                          population: 500000,
                          density: 45,
                          infrastructure: { stress: 0.65 },
                          flood: { risk: 0.4 },
                          heat: { index: 72 },
                          green: { coverage: 0.3 },
                        }).then(insights => {
                          EventBus.emit('assistant:analysis-complete', { insights });
                        }).catch(e => {
                          console.error('[UI] Analysis error:', e);
                          setAnalysisLoading(false);
                        });
                      } catch (e) {
                        console.error('[UI] Analysis error:', e);
                        setAnalysisLoading(false);
                      }
                    }}
                  />
                </ErrorBoundary>
              </div>
            )}

            {/* Prediction Panel */}
            {activePanel === 'predictions' && predictionEngine && (
              <div className={styles.predictionsWrapper}>
                <h2 className={styles.title}>🔮 Growth Projections</h2>
                <ErrorBoundary>
                  <PredictionViewer
                    predictionEngine={predictionEngine}
                    onScenarioChange={(data) => {
                      console.log('[UI] Scenario changed:', data);
                      EventBus.emit('prediction:user-selected', data);
                    }}
                  />
                </ErrorBoundary>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Minimized View ── */}
      {!isExpanded && (
        <motion.div
          className={styles.minimized}
          onClick={handleToggleExpand}
          title="Click to expand"
        >
          {activePanel === 'builder' && '🏗️'}
          {activePanel === 'insights' && '💡'}
          {activePanel === 'predictions' && '🔮'}
        </motion.div>
      )}

      {trafficEngine && trafficLayerEnabled && (
        <button
          type="button"
          className={styles.trafficDebugToggle}
          onClick={() => setTrafficDebugOpen((prev) => !prev)}
          title={trafficDebugOpen ? 'Hide traffic debug' : 'Show traffic debug'}
        >
          {trafficDebugOpen ? 'Hide Traffic Debug' : 'Show Traffic Debug'}
        </button>
      )}

      {trafficEngine && trafficLayerEnabled && trafficDebugOpen && (
        <div className={styles.trafficDebugCard}>
          <div className={styles.trafficDebugTitle}>Traffic Debug</div>
          <div className={styles.trafficHealthRow}>
            <span
              className={`${styles.trafficHealthDot} ${
                trafficDebug.dataHealth.status === 'good'
                  ? styles.healthGood
                  : trafficDebug.dataHealth.status === 'error'
                    ? styles.healthError
                    : styles.healthWarn
              }`}
            />
            <span>{trafficDebug.dataHealth.message}</span>
          </div>
          <div className={styles.trafficDebugGrid}>
            <span>Vehicles</span>
            <strong>{trafficDebug.vehicles}</strong>
            <span>Road Edges</span>
            <strong>{trafficDebug.edges}</strong>
            <span>Map / Build</span>
            <strong>{trafficDebug.dataHealth.mapEdges} / {trafficDebug.dataHealth.customEdges}</strong>
            <span>Congestion</span>
            <strong>{(trafficDebug.congestion * 100).toFixed(1)}%</strong>
            <span>Avg Speed</span>
            <strong>{trafficDebug.averageSpeedKph.toFixed(1)} km/h</strong>
            <span>Density</span>
            <strong>{trafficDebug.vehicleDensity.toFixed(2)}</strong>
            <span>Hot Edges</span>
            <strong>{trafficDebug.congestedEdges}</strong>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Simple error boundary for component errors
 */
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ErrorBoundary] Caught error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          padding: '12px',
          background: 'rgba(255, 0, 0, 0.1)',
          border: '1px solid rgba(255, 0, 0, 0.3)',
          borderRadius: '6px',
          color: '#ff6b6b',
          fontSize: '12px',
        }}>
          <strong>⚠️ Component Error</strong><br/>
          {this.state.error?.message}
        </div>
      );
    }

    return this.props.children;
  }
}
