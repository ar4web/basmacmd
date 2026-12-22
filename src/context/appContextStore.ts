import { createContext, useContext } from 'react';
import type { Settings } from '../lib/types';

export interface Toast { id: number; msg: string; tone: 'success' | 'error' | 'info' }

/* ---------------- Rule engine: user-defined app behavior ---------------- */
export interface Rules {
  auditPanel: boolean;      // timesheet rule-audit panel
  rowFlags: boolean;        // flag icons on violating rows
  fridayHighlight: boolean; // gold Friday columns
  holdRows: boolean;        // hold row identity while scrolling (default)
  animations: boolean;      // page transitions
  compactDensity: boolean;  // reduced padding/gaps
  pageFooter: boolean;      // page-wise live footer
  footerRefresh: boolean;   // footer auto-refresh every 60s
  sidebarAlerts: boolean;   // alert panel in the sidebar
  otCap: number;            // audit: overtime hours cap
  absenceFlag: number;      // audit: absences that trigger a flag
  deductionCap: number;     // audit: max deduction % of gross
  criticalDays: number;     // compliance: critical window
  warningDays: number;      // compliance: warning window
}

export const DEFAULT_RULES: Rules = {
  auditPanel: true, rowFlags: true, fridayHighlight: true, holdRows: true,
  animations: true, compactDensity: true, pageFooter: true, footerRefresh: true, sidebarAlerts: true,
  otCap: 20, absenceFlag: 5, deductionCap: 25, criticalDays: 30, warningDays: 60,
};

export interface AppState {
  year: number;
  month: number;
  worksite: string;
  nationality: string;
  status: string;
  settings: Settings;
  sidebarOpen: boolean;
  sidebarCollapsed: boolean;
  setPeriod: (year: number, month: number) => void;
  toggleSidebarCollapsed: () => void;
  setWorksite: (v: string) => void;
  setNationality: (v: string) => void;
  setStatus: (v: string) => void;
  resetFilters: () => void;
  setSidebarOpen: (v: boolean) => void;
  toast: (msg: string, tone?: Toast['tone']) => void;
  rules: Rules;
  setRule: <K extends keyof Rules>(key: K, value: Rules[K]) => void;
  resetRules: () => void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
