import { useEffect, useMemo, useState } from 'react';
import { Box, Cpu, Printer } from 'lucide-react';
import { studioApi } from './api';
import { StudioViewport3D } from './components/StudioViewport3D';
import { AIPipelinePanel } from './components/AIPipelinePanel';
import { PrintPrepPanel } from './components/PrintPrepPanel';
import type { AssetItem, ProjectAssetsResponse } from './types';

type StudioStage = 'viewport3d' | 'ai_pipeline' | 'print_prep';

export function App() {
  const [stage, setStage] = useState<StudioStage>('viewport3d');
  const [assets, setAssets] = useState<ProjectAssetsResponse | null>(null);
  const [backendInfo, setBackendInfo] = useState<{ ok: boolean; label: string }>({
    ok: false,
    label: 'Connecting...',
  });

  const [moduleWidthMm, setModuleWidthMm] = useState(4200);
  const [moduleHeightMm, setModuleHeightMm] = useState(2500);
  const [moduleCount, setModuleCount] = useState(4);
  const [panelWidthsMm, setPanelWidthsMm] = useState<number[]>([900, 1200, 1200, 900]);

  const [activeTextureUrl, setActiveTextureUrl] = useState(
    '/deka-assets/proofs/Proof_01_Single_Module_A_4200x2500.png'
  );
  const [activeMasterName, setActiveMasterName] = useState(
    'Proof_01_Single_Module_A_4200x2500.png'
  );

  const loadWorkspace = async () => {
    try {
      const [h, proj] = await Promise.all([studioApi.getHealth(), studioApi.getProjectAssets()]);
      setBackendInfo({
        ok: h.status === 'ok',
        label: `pyvips ${h.libvips_version} • Local API`,
      });
      setAssets(proj);
      const vbevelProof = proj.proofs.find((p) => p.name.includes('VBevel'));
      if (vbevelProof) {
        setActiveTextureUrl(vbevelProof.url);
        setActiveMasterName(vbevelProof.name);
      }
    } catch {
      setBackendInfo({ ok: false, label: 'FastAPI Offline' });
    }
  };

  useEffect(() => {
    loadWorkspace();
  }, []);

  const allMasters: AssetItem[] = useMemo(() => {
    if (!assets) {
      return [
        {
          name: 'Proof_01_Single_Module_A_4200x2500.png',
          url: '/deka-assets/proofs/Proof_01_Single_Module_A_4200x2500.png',
          size_kb: 4200,
        },
      ];
    }
    return [...assets.uploads, ...assets.proofs];
  }, [assets]);

  const handleUploadMaster = async (file: File) => {
    const uploaded = await studioApi.uploadMaster(file);
    await loadWorkspace();
    setActiveTextureUrl(uploaded.url);
    setActiveMasterName(uploaded.name);
  };

  return (
    <div className="studio-shell">
      <header className="studio-topbar">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            DK
          </div>
          <div>
            <h1 className="brand-title">DEKA WALL AI STUDIO</h1>
            <div className="brand-subtitle">
              {assets ? assets.project_name : 'Print-Grade 3D Architectural Wall Pipeline'}
            </div>
          </div>
        </div>

        <nav className="stage-tabs" role="tablist" aria-label="Pipeline Stages">
          <button
            type="button"
            role="tab"
            aria-selected={stage === 'viewport3d'}
            className="stage-tab"
            onClick={() => setStage('viewport3d')}
          >
            <span className="stage-step-num">01</span>
            <Box size={14} />
            <span>3D Studio & Camera Check</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={stage === 'ai_pipeline'}
            className="stage-tab"
            onClick={() => setStage('ai_pipeline')}
          >
            <span className="stage-step-num">02</span>
            <Cpu size={14} />
            <span>AI ControlNet & Tiled 24K</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={stage === 'print_prep'}
            className="stage-tab"
            onClick={() => setStage('print_prep')}
          >
            <span className="stage-step-num">03</span>
            <Printer size={14} />
            <span>Print-Prep & RIP Export</span>
          </button>
        </nav>

        <div className="topbar-meta">
          <div className="status-chip" title="Backend engine status">
            <span className={`status-dot ${backendInfo.ok ? '' : 'offline'}`} />
            <span>{backendInfo.label}</span>
          </div>
        </div>
      </header>

      <main className="workspace-main">
        {stage === 'viewport3d' && (
          <StudioViewport3D
            activeTextureUrl={activeTextureUrl}
            availableProofs={allMasters}
            onSelectTexture={(url, name) => {
              setActiveTextureUrl(url);
              setActiveMasterName(name);
            }}
            onUploadMaster={handleUploadMaster}
            moduleWidthMm={moduleWidthMm}
            moduleHeightMm={moduleHeightMm}
            moduleCount={moduleCount}
            panelWidthsMm={panelWidthsMm}
            onWallConfigChange={({ moduleWidthMm: w, moduleHeightMm: h, moduleCount: c }) => {
              setModuleWidthMm(w);
              setModuleHeightMm(h);
              setModuleCount(c);
            }}
          />
        )}

        {stage === 'ai_pipeline' && <AIPipelinePanel />}

        {stage === 'print_prep' && (
          <PrintPrepPanel
            availableMasters={allMasters}
            activeMasterName={activeMasterName}
            moduleWidthMm={moduleWidthMm}
            moduleHeightMm={moduleHeightMm}
            panelWidthsMm={panelWidthsMm}
            onPanelWidthsChange={setPanelWidthsMm}
          />
        )}
      </main>
    </div>
  );
}

export default App;
