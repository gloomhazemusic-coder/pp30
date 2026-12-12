import React, { useEffect, useState } from 'react';
import type { PortastudioHardwareConfig } from '../../machines/MachineHardwareConfig';
import { TASCAM_244_HARDWARE_CONFIG } from '../../machines/tascam244/Tascam244Config';
import { ExternalStereoSupport, StereoTrackPair } from '../../session/ExternalMixdown';
import { listExternalMixdownsFromDb, saveExternalMixdownToDb } from '../../session/SessionPersistence';

interface MixdownDialogProps {
  open: boolean;
  hardwareConfig?: PortastudioHardwareConfig;
  onClose: () => void;
  onRenderMixdown: (deviceUsed: string) => {
    wavBlob: Blob;
    externalSupport: ExternalStereoSupport;
  };
  onReRecordExternalToTracks: (support: ExternalStereoSupport, pair: StereoTrackPair) => { tracksWritten: [number, number] };
}

export const MixdownDialog: React.FC<MixdownDialogProps> = ({
  open,
  hardwareConfig = TASCAM_244_HARDWARE_CONFIG,
  onClose,
  onRenderMixdown,
  onReRecordExternalToTracks,
}) => {
  const [deviceUsed, setDeviceUsed] = useState('Grabador Estéreo CrO₂ (Soporte Externo)');
  const [savedSupports, setSavedSupports] = useState<ExternalStereoSupport[]>([]);
  const [targetPair, setTargetPair] = useState<StereoTrackPair>('1-2');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [lastDownloadUrl, setLastDownloadUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    void listExternalMixdownsFromDb().then(setSavedSupports).catch(() => {});
  }, [open]);

  useEffect(() => {
    return () => {
      if (lastDownloadUrl) URL.revokeObjectURL(lastDownloadUrl);
    };
  }, [lastDownloadUrl]);

  if (!open) return null;

  const handleExport = async () => {
    const res = onRenderMixdown(deviceUsed);
    await saveExternalMixdownToDb(res.externalSupport);
    const updated = await listExternalMixdownsFromDb();
    setSavedSupports(updated);

    if (lastDownloadUrl) URL.revokeObjectURL(lastDownloadUrl);
    const url = URL.createObjectURL(res.wavBlob);
    setLastDownloadUrl(url);
    setStatusMsg(
      `Mixdown estéreo exportado (${res.externalSupport.durationSeconds.toFixed(1)} s) y guardado como soporte externo.`
    );
  };

  const handleReimport = (support: ExternalStereoSupport) => {
    const res = onReRecordExternalToTracks(support, targetPair);
    setStatusMsg(
      `Soporte externo "${support.title}" regrabado en pistas mono ${res.tracksWritten[0]} y ${res.tracksWritten[1]} (Gen 2).`
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mixdown-dialog-title"
      style={{ backgroundColor: 'var(--case-modal-backdrop)' }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        style={{ color: 'var(--case-ink)' }}
        className="case-chassis w-full max-w-xl p-5 max-h-[90vh] overflow-y-auto"
      >
        <div
          style={{ borderColor: 'var(--case-border-muted)' }}
          className="flex items-center justify-between pb-3 border-b"
        >
          <h2 id="mixdown-dialog-title" className="text-base font-display font-bold">
            Mixdown Estéreo y Soporte Externo
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="case-drawn-btn px-2.5 py-1 text-xs font-mono cursor-pointer"
          >
            Cerrar
          </button>
        </div>

        <p style={{ color: 'var(--case-ink-muted)' }} className="mt-3 text-xs leading-relaxed">
          Renderizá la mezcla estéreo completa del {hardwareConfig.identity.shortName} (cinta + {hardwareConfig.noiseReduction.system === 'dolby-c' ? 'Dolby C Type II' : hardwareConfig.noiseReduction.system === 'dolby-b' ? 'Dolby B' : 'DBX'} + mixer + EQ + master) a WAV y guardala como soporte estéreo externo para regrabarla luego sobre dos pistas mono (1+2 o 3+4) en otro cassette.
        </p>

        <div className="case-panel mt-4 flex flex-col gap-2 p-3">
          <label className="text-xs font-mono">
            Dispositivo externo registrado
            <input
              type="text"
              value={deviceUsed}
              onChange={(e) => setDeviceUsed(e.target.value)}
              className="case-input mt-1 w-full px-2.5 py-1.5 text-xs"
            />
          </label>
          <div className="flex flex-wrap items-center gap-2 mt-1">
            <button
              type="button"
              onClick={handleExport}
              className="case-drawn-btn-accent px-4 py-2 text-xs font-bold cursor-pointer"
            >
              Exportar Mixdown Estéreo
            </button>
            {lastDownloadUrl && (
              <a
                href={lastDownloadUrl}
                download={`${hardwareConfig.identity.machineId}-mixdown.wav`}
                style={{
                  backgroundColor: 'var(--case-ok)',
                  color: 'var(--case-ok-ink)',
                  borderColor: 'var(--case-border)',
                }}
                className="px-3 py-2 text-xs font-mono font-semibold border-[1.5px] rounded-[3px]"
              >
                Descargar WAV
              </a>
            )}
          </div>
        </div>

        {/* Saved External Supports */}
        <div
          style={{ borderColor: 'var(--case-border-muted)' }}
          className="mt-4 pt-3 border-t"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-display font-bold">
              Soportes estéreos externos guardados
            </span>
            <label
              style={{ color: 'var(--case-ink-muted)' }}
              className="flex items-center gap-1.5 text-[11px] font-mono"
            >
              <span>Destino al regrabar:</span>
              <select
                value={targetPair}
                onChange={(e) => setTargetPair(e.target.value as StereoTrackPair)}
                className="case-select px-1.5 py-0.5 text-xs"
              >
                <option value="1-2">Pistas 1 + 2</option>
                <option value="3-4">Pistas 3 + 4</option>
              </select>
            </label>
          </div>

          {savedSupports.length === 0 ? (
            <p style={{ color: 'var(--case-ink-muted)' }} className="text-xs py-2">
              Todavía no hay soportes estéreos externos guardados.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {savedSupports.map((sup) => (
                <div
                  key={sup.id}
                  className="case-panel p-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-xs font-semibold">{sup.title}</div>
                    <div
                      style={{ color: 'var(--case-ink-muted)' }}
                      className="text-[11px] font-mono tabular-nums"
                    >
                      {sup.deviceUsed} · {sup.durationSeconds.toFixed(1)} s
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleReimport(sup)}
                    className="case-drawn-btn-accent px-3 py-1.5 text-[11px] font-mono font-bold cursor-pointer"
                  >
                    Regrabar en {targetPair === '1-2' ? 'P1+P2' : 'P3+P4'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {statusMsg && (
          <p
            style={{ color: 'var(--case-ok)' }}
            className="case-panel mt-3 text-xs font-mono px-3 py-2 font-semibold"
          >
            {statusMsg}
          </p>
        )}
      </div>
    </div>
  );
};
