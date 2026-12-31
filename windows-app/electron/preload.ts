import { contextBridge, ipcRenderer } from 'electron';
import type { AgentEvent, AppSettingsUpdate, BastillaDesktopApi } from '../shared/types';

const api: BastillaDesktopApi = {
  getRuntimeInfo: () => ipcRenderer.invoke('bastilla:getRuntimeInfo'),
  getSettings: () => ipcRenderer.invoke('bastilla:getSettings'),
  updateSettings: (patch: AppSettingsUpdate) => ipcRenderer.invoke('bastilla:updateSettings', patch),
  testConnection: () => ipcRenderer.invoke('bastilla:testConnection'),
  listSessions: () => ipcRenderer.invoke('bastilla:listSessions'),
  createSession: (title?: string) => ipcRenderer.invoke('bastilla:createSession', title),
  deleteSession: (sessionId: string) => ipcRenderer.invoke('bastilla:deleteSession', sessionId),
  exportSessionMarkdown: (sessionId: string) => ipcRenderer.invoke('bastilla:exportSessionMarkdown', sessionId),
  selectDirectory: () => ipcRenderer.invoke('bastilla:selectDirectory'),
  sendMessage: (sessionId: string, text: string) => ipcRenderer.invoke('bastilla:sendMessage', { sessionId, text }),
  resolveApproval: (approvalId: string, approved: boolean) =>
    ipcRenderer.invoke('bastilla:resolveApproval', { approvalId, approved }),
  abortRun: (runId: string) => ipcRenderer.invoke('bastilla:abortRun', runId),

  onAgentEvent: (listener: (event: AgentEvent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: AgentEvent) => {
      listener(payload);
    };
    ipcRenderer.on('bastilla:agentEvent', handler);
    return () => {
      ipcRenderer.removeListener('bastilla:agentEvent', handler);
    };
  },

  onNewMissionRequest: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on('bastilla:newMission', handler);
    return () => {
      ipcRenderer.removeListener('bastilla:newMission', handler);
    };
  },
};

contextBridge.exposeInMainWorld('bastilla', api);
