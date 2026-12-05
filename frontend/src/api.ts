import type {
  ComfyWorkflowRequest,
  ControlNetGuidesResponse,
  CsvPrintScheduleResponse,
  HardwareEstimate,
  PrintPrepRequest,
  PrintPrepResult,
  ProjectAssetsResponse,
  RegionalPromptZone,
  SeamSafetyReport,
} from './types';

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      msg = errBody.detail || errBody.message || msg;
    } catch {
      // keep status message
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const studioApi = {
  getHealth: () =>
    apiJson<{
      status: string;
      pyvips_version: string;
      libvips_version: string;
      assets_loaded: boolean;
    }>('/api/health'),

  getProjectAssets: () => apiJson<ProjectAssetsResponse>('/api/project-assets'),

  uploadMaster: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiJson<{ name: string; url: string; size_kb: number }>('/api/upload-master', {
      method: 'POST',
      body: fd,
    });
  },

  validateSeams: (panelWidthsMm: number[], moduleWidthMm: number, panelPrefix = 'A') =>
    apiJson<SeamSafetyReport[]>('/api/print-prep/validate-seams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        panel_widths_mm: panelWidthsMm,
        module_width_mm: moduleWidthMm,
        panel_prefix: panelPrefix,
      }),
    }),

  getCsvPrintSchedule: () => apiJson<CsvPrintScheduleResponse>('/api/print-prep/csv-schedule'),

  runPrintPrep: (req: PrintPrepRequest) =>
    apiJson<PrintPrepResult>('/api/print-prep/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    }),

  getDefaultRegionalZones: () => apiJson<RegionalPromptZone[]>('/api/ai/regional-zones'),

  generateControlNetGuides: () =>
    apiJson<ControlNetGuidesResponse>('/api/ai/generate-controlnet-guides', { method: 'POST' }),

  buildComfyWorkflow: (req: ComfyWorkflowRequest) =>
    apiJson<{
      workflow_type: string;
      hardware_estimate: HardwareEstimate;
      workflow_json: Record<string, unknown>;
    }>('/api/ai/build-workflow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    }),

  checkComfyHealth: (url: string) =>
    apiJson<{ online: boolean; url: string; devices?: unknown[]; error?: string; hint?: string }>(
      `/api/ai/comfy/health?url=${encodeURIComponent(url)}`
    ),

  queueComfyWorkflow: (comfyUrl: string, workflowRequest: ComfyWorkflowRequest) =>
    fetch('/api/ai/comfy/queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comfy_url: comfyUrl, workflow_request: workflowRequest }),
    }).then(async (res) => ({ status: res.status, data: await res.json() })),
};
