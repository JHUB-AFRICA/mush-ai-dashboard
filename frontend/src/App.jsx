import React, { useState, useEffect } from 'react';
import './theme.css';
import HeroBanner from './components/HeroBanner';
import SystemHealthStrip from './components/SystemHealthStrip';
import GrowCycleStepper from './components/GrowCycleStepper';
import HistoricalTrend from './components/HistoricalTrend';
import LiveMonitoringView from './components/LiveMonitoringView';
import BatchesView from './components/BatchesView';
import GraphsView from './components/GraphsView';
import SettingsView from './components/SettingsView';
import CameraGalleryView from './components/CameraGalleryView';

// Resolve backend API URL from environment variable (VITE_API_URL) with fallback to Prisma Cloud preview URL
const rawApiBase = import.meta.env.VITE_API_URL;
const API_BASE = rawApiBase !== undefined
  ? rawApiBase.replace(/\/+$/, '')
  : 'https://ce9wvhakoaezqngxez6qx1b3.fra.prisma.build';

const DEFAULT_THRESHOLDS = {
  temperature: { min: 20.0, max: 24.0, unit: '°C' },
  humidity: { min: 85.0, max: 95.0, unit: '%' },
  co2: { min: 0, max: 800, unit: 'ppm' },
  light: { min: 200, max: 500, unit: 'lux' },
  moisture: { min: 55, max: 70, unit: '%' },
};

export default function App() {
  const [activeTab, setActiveTab] = useState('overview');
  const [status, setStatus] = useState(null);
  const [health, setHealth] = useState(null);
  const [history, setHistory] = useState([]);
  const [batches, setBatches] = useState([]);
  const [selectedRange, setSelectedRange] = useState(24);
  const [loading, setLoading] = useState(true);

  // Active calibration & alerting thresholds (20/80 rule: reactive state persisted in localStorage)
  const [thresholds, setThresholds] = useState(() => {
    try {
      const saved = localStorage.getItem('mush_ai_thresholds');
      return saved ? { ...DEFAULT_THRESHOLDS, ...JSON.parse(saved) } : DEFAULT_THRESHOLDS;
    } catch {
      return DEFAULT_THRESHOLDS;
    }
  });

  const handleSaveThresholds = (newThresholds) => {
    setThresholds(newThresholds);
    try {
      localStorage.setItem('mush_ai_thresholds', JSON.stringify(newThresholds));
    } catch (err) {
      console.warn('Could not save thresholds to localStorage:', err);
    }
  };

  // 1. Fetch latest real-time status + hardware heartbeat
  const fetchStatus = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/status`);
      const data = await res.json();
      if (data.success && data.telemetry) {
        setStatus(data.telemetry);
        setHealth(data.health || null);
      }
    } catch (err) {
      console.warn('Could not connect to live backend status:', err);
    } finally {
      setLoading(false);
    }
  };

  // 2. Fetch historical sensor readings
  const fetchHistory = async (hours = selectedRange) => {
    try {
      const res = await fetch(`${API_BASE}/api/telemetry/history?hours=${hours}&limit=300`);
      const data = await res.json();
      if (data.success && Array.isArray(data.history)) {
        setHistory(data.history);
      }
    } catch (err) {
      console.warn('Could not fetch historical telemetry:', err);
    }
  };

  // 3. Fetch batches
  const fetchBatches = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/batches`);
      const data = await res.json();
      if (data.success && Array.isArray(data.batches)) {
        setBatches(data.batches);
      }
    } catch (err) {
      console.warn('Could not fetch batches:', err);
    }
  };

  // Handlers for logging yields and batches
  const handleLogYield = async (payload) => {
    const res = await fetch(`${API_BASE}/api/yields`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.success) {
      fetchBatches();
    }
  };

  const handleCreateBatch = async (payload) => {
    const res = await fetch(`${API_BASE}/api/batches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.success) {
      fetchBatches();
    }
  };

  const handleSelectRange = (hours) => {
    setSelectedRange(hours);
    fetchHistory(hours);
  };

  useEffect(() => {
    fetchStatus();
    fetchHistory(24);
    fetchBatches();

    // 5-second polling interval for live hardware telemetry
    const interval = setInterval(() => {
      fetchStatus();
      fetchHistory(selectedRange);
    }, 5000);

    return () => clearInterval(interval);
  }, [selectedRange]);

  const activeBatch = batches.length > 0 ? batches[0] : null;

  return (
    <div className="dashboard-container">
      {/* Top Navigation */}
      <header className="navbar">
        <div className="nav-brand">
          <span className="brand-icon">🍄</span>
          <div>
            <div className="brand-title">Smart Mushroom Farm</div>
            <div className="brand-subtitle">JHUB Africa · JKUAT Smart Farm Zone</div>
          </div>
        </div>

        <nav className="nav-tabs">
          {[
            { id: 'overview', label: 'Overview' },
            { id: 'monitoring', label: 'Live Monitoring' },
            { id: 'cameras', label: 'Cameras' },		  
            { id: 'batches', label: 'Batches' },
            { id: 'graphs', label: 'Graphs & Export' },
            { id: 'settings', label: 'Settings' },
          ].map((tab) => (
            <button
              key={tab.id}
              className={`nav-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Views */}
      <main>
        {activeTab === 'overview' && (
          <>
            <HeroBanner telemetry={status} health={health} farmerName="Caroline" thresholds={thresholds} />
            <SystemHealthStrip telemetry={status} health={health} />
            <GrowCycleStepper activeBatch={activeBatch} />
            <HistoricalTrend history={history} telemetry={status} thresholds={thresholds} />
          </>
        )}

        {activeTab === 'monitoring' && (
          <LiveMonitoringView telemetry={status} health={health} thresholds={thresholds} />
        )}
	
	{activeTab === 'cameras' && <CameraGalleryView apiBase={API_BASE} />}

        {activeTab === 'batches' && (
          <BatchesView
            batches={batches}
            onLogYield={handleLogYield}
            onCreateBatch={handleCreateBatch}
          />
        )}

        {activeTab === 'graphs' && (
          <GraphsView
            history={history}
            selectedRange={selectedRange}
            onSelectRange={handleSelectRange}
            thresholds={thresholds}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            thresholds={thresholds}
            onSave={handleSaveThresholds}
          />
        )}
      </main>
    </div>
  );
}
