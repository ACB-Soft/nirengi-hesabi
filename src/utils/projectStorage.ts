/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * GNSS Ağ Dengeleme Proje Depolama ve Yönetim Servisi
 */

import {
  JobConfig,
  Station,
  BaselineVector,
  LoopClosure,
  AdjustmentResult,
  IgsSp3File,
  IgsClkFile,
} from '../types/gnss';

export interface ProjectNavFileRef {
  fileName: string;
  role: 'rover' | 'base' | 'shared';
}

export interface SavedProject {
  id: string;
  name: string;
  calculatedAt?: string;
  updatedAt: string;
  stationCount: number;
  baselineCount: number;
  pointCount?: number;
  sigma0?: number;
  isAccepted?: boolean;
  data: {
    config: JobConfig;
    stations: Record<string, Station>;
    baselines: BaselineVector[];
    loopClosures?: LoopClosure[];
    unconstrainedResult?: AdjustmentResult | null;
    adjustmentResult?: AdjustmentResult | null;
    navFiles?: ProjectNavFileRef[];
    loadedSp3File?: IgsSp3File | null;
    loadedClkFile?: IgsClkFile | null;
    uploadedAtxFiles?: string[];
  };
}

export interface ActiveSessionData {
  projectId: string;
  activeTab?: string;
  savedAt: string;
  config: JobConfig;
  stations: Record<string, Station>;
  baselines: BaselineVector[];
  loopClosures: LoopClosure[];
  adjustmentResult: AdjustmentResult | null;
  navFiles: ProjectNavFileRef[];
  loadedSp3File: IgsSp3File | null;
  loadedClkFile?: IgsClkFile | null;
  uploadedAtxFiles: string[];
}

export const ACTIVE_SESSION_STORAGE_KEY = 'bsr_gnss_active_session_v1';

export function saveActiveSession(session: ActiveSessionData): void {
  try {
    localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch (err) {
    console.warn('Aktif oturum kaydedilirken hata:', err);
  }
}

export function getActiveSession(): ActiveSessionData | null {
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.stations) {
      return parsed as ActiveSessionData;
    }
    return null;
  } catch (err) {
    console.warn('Aktif oturum okunurken hata:', err);
    return null;
  }
}

export function clearActiveSession(): void {
  try {
    localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
  } catch (err) {
    console.warn('Aktif oturum silinirken hata:', err);
  }
}

const STORAGE_KEY = 'bsr_gnss_nirengi_projects_v1';

export function getSavedProjects(): SavedProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // Exclude any legacy sample projects
      const cleaned = parsed.filter((p) => p && p.id !== 'sample-bursa-gnss-2025');
      if (cleaned.length !== parsed.length) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
      }
      return cleaned;
    }
    return [];
  } catch (err) {
    console.warn('Kayıtlı projeler yüklenirken hata:', err);
    return [];
  }
}

export function saveProjectToStorage(project: SavedProject): void {
  try {
    const list = getSavedProjects();
    const existingIndex = list.findIndex((p) => p.id === project.id);
    let updated: SavedProject[];
    if (existingIndex >= 0) {
      updated = [...list];
      updated[existingIndex] = project;
    } else {
      updated = [project, ...list];
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch (err) {
    console.warn('Proje kaydedilirken hata:', err);
  }
}

export function updateProjectNameInStorage(id: string, newName: string): void {
  try {
    const list = getSavedProjects();
    const updated = list.map((p) => {
      if (p.id === id) {
        return {
          ...p,
          name: newName.trim(),
          updatedAt: new Date().toLocaleDateString('tr-TR') + ' ' + new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }),
        };
      }
      return p;
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch (err) {
    console.warn('Proje ismi güncellenirken hata:', err);
  }
}

export function deleteProjectFromStorage(id: string): void {
  try {
    const list = getSavedProjects();
    const updated = list.filter((p) => p.id !== id);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch (err) {
    console.warn('Proje silinirken hata:', err);
  }
}
