import React, { useEffect, useRef, useState } from 'react';
import { CassetteState } from '../../cassette/Cassette';
import { CassetteLengthCode } from '../../cassette/CassetteFormat';
import { parsePortableCassettePackage, StoredCassetteBundle } from '../../cassette/CassetteLibrary';
import {
  SELECTABLE_TAPE_FORMULATIONS,
  TAPE_PROFILES,
  TapeFormulationId,
} from '../../dsp/tape/TapeProfiles';
import type { PortastudioHardwareConfig } from '../../machines/MachineHardwareConfig';
import { resolveMachineHardwareConfig } from '../../machines/MachineRegistry';
import { TASCAM_244_HARDWARE_CONFIG } from '../../machines/tascam244/Tascam244Config';
import { Tascam244Session } from '../../session/Session';
import {
  deleteCassetteFromLibrary,
  deleteSessionFromDb,
  exportPortableSessionPackage,
  listLibraryCassettes,
  listSessionsFromDb,
  parsePortableSessionPackage,
  saveCassetteToLibrary,
  saveSessionToDb,
} from '../../session/SessionPersistence';

interface CassetteSessionDialogProps {
  open: boolean;
  currentSession: Tascam244Session;
  currentCassette: CassetteState;
  hardwareConfig?: PortastudioHardwareConfig;
  getCurrentCassetteBundle: () => StoredCassetteBundle;
  getCurrentSecondaryCassetteBundle?: () => StoredCassetteBundle | undefined;
  exportCurrentCassetteJson: () => string;
  onClose: () => void;
  onInsertNewBlankCassette: (params: {
    label: string;
    formulationId: TapeFormulationId;
    lengthCode: CassetteLengthCode;
  }) => void;
  onInsertCassetteBundle: (bundle: StoredCassetteBundle) => { ok: boolean; error?: string };
  onLoadFullSession: (
    session: Tascam244Session,
    bundle?: StoredCassetteBundle,
    secondaryBundle?: StoredCassetteBundle
  ) => void;
  onResetToDemo: () => void;
}

export const CassetteSessionDialog: React.FC<CassetteSessionDialogProps> = ({
  open,
  currentSession,
  currentCassette,
  hardwareConfig = TASCAM_244_HARDWARE_CONFIG,
  getCurrentCassetteBundle,
  getCurrentSecondaryCassetteBundle,
  exportCurrentCassetteJson,
  onClose,
  onInsertNewBlankCassette,
  onInsertCassetteBundle,
  onLoadFullSession,
  onResetToDemo,
}) => {
  const [tab, setTab] = useState<'cassettes' | 'sessions'>('cassettes');
  const [cassettes, setCassettes] = useState<StoredCassetteBundle[]>([]);
  const [sessions, setSessions] = useState<Tascam244Session[]>([]);
  const [newLabel, setNewLabel] = useState('Cinta Nueva');
  const [newFormulation, setNewFormulation] = useState<TapeFormulationId>('tdk-sa');
  const [newLength, setNewLength] = useState<CassetteLengthCode>('C-60');
  const [sessionTitle, setSessionTitle] = useState(currentSession.productionMetadata.title);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const cassetteImportRef = useRef<HTMLInputElement>(null);
  const sessionImportRef = useRef<HTMLInputElement>(null);

  const refreshLists = async () => {
    try {
      const [casList, sessList] = await Promise.all([listLibraryCassettes(), listSessionsFromDb()]);
      setCassettes(casList);
      setSessions(sessList);
    } catch {
      // ignore IndexedDB unavailability in private/sandbox contexts
    }
  };

  useEffect(() => {
    if (!open) return;
    setSessionTitle(currentSession.productionMetadata.title);
    void refreshLists();
  }, [open, currentSession.productionMetadata.title]);

  if (!open) return null;

  const triggerDownload = (filename: string, json: string) => {
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSaveCurrentCassette = async () => {
    const bundle = getCurrentCassetteBundle();
    await saveCassetteToLibrary(bundle);
    await refreshLists();
    setStatusMsg(`Cassette "${bundle.state.shellState.label}" guardado en la biblioteca local.`);
  };

  const handleSaveCurrentSession = async () => {
    const bundle = getCurrentCassetteBundle();
    await saveCassetteToLibrary(bundle);
    const copy: Tascam244Session = {
      ...currentSession,
      productionMetadata: {
        ...currentSession.productionMetadata,
        title: sessionTitle.trim() || `Sesión ${hardwareConfig.identity.shortName}`,
      },
    };
    await saveSessionToDb(copy);
    await refreshLists();
    setStatusMsg(`Sesión "${copy.productionMetadata.title}" guardada junto a su cassette.`);
  };

  const handleLoadSession = async (sess: Tascam244Session) => {
    const targetMachineId = resolveMachineHardwareConfig(sess.machineId).resolvedMachineId;
    if (targetMachineId !== hardwareConfig.identity.machineId) {
      const targetName = resolveMachineHardwareConfig(targetMachineId).hardwareConfig.identity.shortName;
      setStatusMsg(
        `Esta sesión pertenece a ${targetName}. Usá "Cambiar portaestudio" en la barra superior para cambiar a ese modelo.`
      );
      return;
    }
    const matching = cassettes.find((c) => c.state.id === sess.cassetteId);
    onLoadFullSession(sess, matching);
    setStatusMsg(`Sesión "${sess.productionMetadata.title}" cargada.`);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cas-sess-title"
      style={{ backgroundColor: 'var(--case-modal-backdrop)' }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        style={{ color: 'var(--case-ink)' }}
        className="case-chassis w-full max-w-2xl p-5 max-h-[90vh] overflow-y-auto"
      >
        <div
          style={{ borderColor: 'var(--case-border-muted)' }}
          className="flex items-center justify-between pb-3 border-b"
        >
          <h2 id="cas-sess-title" className="text-base font-display font-bold">
            Cassettes y Sesiones
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="case-drawn-btn px-2.5 py-1 text-xs font-mono cursor-pointer"
          >
            Cerrar
          </button>
        </div>

        {/* Independent Tabs */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="case-well flex items-center gap-1 p-1">
            <button
              type="button"
              onClick={() => setTab('cassettes')}
              style={
                tab === 'cassettes'
                  ? { backgroundColor: 'var(--case-accent)', color: 'var(--case-accent-ink)' }
                  : { color: 'var(--case-well-muted)' }
              }
              className="px-3 py-1.5 text-xs font-bold rounded-[2px] cursor-pointer"
            >
              Biblioteca de Cassettes
            </button>
            <button
              type="button"
              onClick={() => setTab('sessions')}
              style={
                tab === 'sessions'
                  ? { backgroundColor: 'var(--case-accent)', color: 'var(--case-accent-ink)' }
                  : { color: 'var(--case-well-muted)' }
              }
              className="px-3 py-1.5 text-xs font-bold rounded-[2px] cursor-pointer"
            >
              Sesiones de Producción
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              onResetToDemo();
              setStatusMsg('Cassette Demo 1982 (TDK SA C-60) cargado.');
            }}
            className="case-drawn-btn px-3 py-1.5 text-xs font-mono font-semibold cursor-pointer"
          >
            Restaurar Demo 1982
          </button>
        </div>

        {tab === 'cassettes' ? (
          <div className="mt-4 flex flex-col gap-4">
            {/* Active Cassette Actions */}
            <div className="case-panel p-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold">
                  En bandeja: {currentCassette.shellState.label}
                </div>
                <div style={{ color: 'var(--case-ink-muted)' }} className="text-[11px] font-mono">
                  {TAPE_PROFILES[currentCassette.formulationId]?.shortName ?? currentCassette.formulationId.toUpperCase()} (Type {TAPE_PROFILES[currentCassette.formulationId]?.tapeType ?? 'II'}) · {currentCassette.lengthCode} · {hardwareConfig.identity.shortName} (4 pistas unidireccional)
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveCurrentCassette}
                  style={{
                    backgroundColor: 'var(--case-ok)',
                    color: 'var(--case-ok-ink)',
                    borderColor: 'var(--case-border)',
                  }}
                  className="px-3 py-1.5 text-xs font-bold border-[1.5px] rounded-[3px] cursor-pointer"
                >
                  Guardar en Biblioteca
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerDownload(
                      `${currentCassette.id}.t244-cassette.json`,
                      exportCurrentCassetteJson()
                    )
                  }
                  className="case-drawn-btn px-3 py-1.5 text-xs font-mono cursor-pointer"
                >
                  Exportar .json
                </button>
                <input
                  ref={cassetteImportRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const bundle = parsePortableCassettePackage(await file.text());
                      const res = onInsertCassetteBundle(bundle);
                      setStatusMsg(
                        res.ok
                          ? `Cassette "${bundle.state.shellState.label}" insertado.`
                          : res.error ?? 'Formato incompatible.'
                      );
                    } catch (err) {
                      setStatusMsg(err instanceof Error ? err.message : 'Error al importar cassette.');
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => cassetteImportRef.current?.click()}
                  className="case-drawn-btn px-3 py-1.5 text-xs font-mono cursor-pointer"
                >
                  Importar .json
                </button>
              </div>
            </div>

            {/* Insert Blank Cassette */}
            <div className="case-panel p-3">
              <div className="text-xs font-display font-bold mb-2">
                Insertar Cassette Virgen (Type II / Type I)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                <label
                  style={{ color: 'var(--case-ink-muted)' }}
                  className="sm:col-span-2 text-[11px] font-mono"
                >
                  Etiqueta
                  <input
                    type="text"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    className="case-input mt-1 w-full px-2 py-1.5 text-xs"
                  />
                </label>
                <label
                  style={{ color: 'var(--case-ink-muted)' }}
                  className="text-[11px] font-mono"
                >
                  Formulación
                  <select
                    data-testid="new-cassette-formulation-select"
                    value={newFormulation}
                    onChange={(e) => setNewFormulation(e.target.value as TapeFormulationId)}
                    className="case-select mt-1 w-full px-2 py-1.5 text-xs"
                  >
                    <optgroup label="Type II High Bias (70 µs)">
                      {SELECTABLE_TAPE_FORMULATIONS.filter(
                        (id) => TAPE_PROFILES[id].tapeType === 'II'
                      ).map((id) => (
                        <option key={id} value={id}>
                          {TAPE_PROFILES[id].shortName} (70 µs)
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Type I Normal Bias (120 µs)">
                      {SELECTABLE_TAPE_FORMULATIONS.filter(
                        (id) => TAPE_PROFILES[id].tapeType === 'I'
                      ).map((id) => (
                        <option key={id} value={id}>
                          {TAPE_PROFILES[id].shortName} (120 µs)
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </label>
                <label
                  style={{ color: 'var(--case-ink-muted)' }}
                  className="text-[11px] font-mono"
                >
                  Duración
                  <select
                    value={newLength}
                    onChange={(e) => setNewLength(e.target.value as CassetteLengthCode)}
                    className="case-select mt-1 w-full px-2 py-1.5 text-xs"
                  >
                    {hardwareConfig.controls.hasDualTapeSpeed ? (
                      <>
                        <option value="C-60">C-60 (30m @ 1⅞ / 15m @ 3¾)</option>
                        <option value="C-90">C-90 (45m @ 1⅞ / 22.5m @ 3¾)</option>
                      </>
                    ) : Math.abs(hardwareConfig.tapeSpeed.nominalSpeedIps - 1.875) < 0.05 ? (
                      <>
                        <option value="C-60">C-60 (30 min @ 1⅞ ips)</option>
                        <option value="C-90">C-90 (45 min @ 1⅞ ips)</option>
                      </>
                    ) : (
                      <>
                        <option value="C-60">C-60 (15 min @ 3¾ ips)</option>
                        <option value="C-90">C-90 (22.5 min @ 3¾ ips)</option>
                      </>
                    )}
                  </select>
                </label>
              </div>
              <button
                type="button"
                onClick={() => {
                  onInsertNewBlankCassette({
                    label: newLabel.trim() || 'Cinta Virgen CrO₂',
                    formulationId: newFormulation,
                    lengthCode: newLength,
                  });
                  setStatusMsg(`Cassette virgen "${newLabel}" insertado.`);
                }}
                className="case-drawn-btn-accent mt-2.5 px-3 py-1.5 text-xs font-bold cursor-pointer"
              >
                Insertar Cassette Virgen
              </button>
            </div>

            {/* Saved Cassettes List */}
            <div>
              <div className="text-xs font-display font-bold mb-2">
                Cassettes Guardados ({cassettes.length})
              </div>
              {cassettes.length === 0 ? (
                <p style={{ color: 'var(--case-ink-muted)' }} className="text-xs">
                  No hay cassettes guardados en IndexedDB aún.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {cassettes.map((c) => (
                    <div
                      key={c.state.id}
                      className="case-panel p-2.5 flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="text-xs font-semibold">{c.state.shellState.label}</div>
                        <div
                          style={{ color: 'var(--case-ink-muted)' }}
                          className="text-[11px] font-mono tabular-nums"
                        >
                          {c.state.formulationId.toUpperCase()} · {c.state.lengthCode} · {c.chunks.length} bloques de cinta
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const res = onInsertCassetteBundle(c);
                            setStatusMsg(res.ok ? `Cassette "${c.state.shellState.label}" insertado.` : res.error ?? 'Error');
                          }}
                          className="case-drawn-btn-accent px-2.5 py-1 text-xs font-mono font-bold cursor-pointer"
                        >
                          Insertar
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteCassetteFromLibrary(c.state.id);
                            await refreshLists();
                          }}
                          style={{ color: 'var(--case-danger)' }}
                          className="case-drawn-btn px-2 py-1 text-xs font-mono cursor-pointer"
                        >
                          Borrar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-4">
            <div className="case-panel p-3 flex flex-wrap items-end justify-between gap-2">
              <label
                style={{ color: 'var(--case-ink-muted)' }}
                className="flex-1 min-w-[200px] text-[11px] font-mono"
              >
                Nombre de la sesión
                <input
                  type="text"
                  value={sessionTitle}
                  onChange={(e) => setSessionTitle(e.target.value)}
                  className="case-input mt-1 w-full px-2.5 py-1.5 text-xs"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveCurrentSession}
                  style={{
                    backgroundColor: 'var(--case-ok)',
                    color: 'var(--case-ok-ink)',
                    borderColor: 'var(--case-border)',
                  }}
                  className="px-3 py-1.5 text-xs font-bold border-[1.5px] rounded-[3px] cursor-pointer"
                >
                  Guardar Sesión
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerDownload(
                      `${currentSession.id}.t244-session.json`,
                      exportPortableSessionPackage(
                        currentSession,
                        getCurrentCassetteBundle(),
                        getCurrentSecondaryCassetteBundle?.()
                      )
                    )
                  }
                  className="case-drawn-btn px-3 py-1.5 text-xs font-mono cursor-pointer"
                >
                  Exportar Sesión .json
                </button>
                <input
                  ref={sessionImportRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const pkg = parsePortableSessionPackage(await file.text());
                      const targetMachineId = resolveMachineHardwareConfig(pkg.session.machineId).resolvedMachineId;
                      if (targetMachineId !== hardwareConfig.identity.machineId) {
                        const targetName =
                          resolveMachineHardwareConfig(targetMachineId).hardwareConfig.identity.shortName;
                        setStatusMsg(
                          `La sesión importada pertenece a ${targetName}. Usá "Cambiar portaestudio" en la barra superior para cambiar a ese modelo.`
                        );
                      } else {
                        onLoadFullSession(pkg.session, pkg.cassette, pkg.secondaryCassette);
                        setStatusMsg(`Sesión "${pkg.session.productionMetadata.title}" importada.`);
                      }
                    } catch (err) {
                      setStatusMsg(err instanceof Error ? err.message : 'Error al importar sesión.');
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => sessionImportRef.current?.click()}
                  className="case-drawn-btn px-3 py-1.5 text-xs font-mono cursor-pointer"
                >
                  Importar Sesión
                </button>
              </div>
            </div>

            <div>
              <div className="text-xs font-display font-bold mb-2">
                Sesiones Guardadas ({sessions.length})
              </div>
              {sessions.length === 0 ? (
                <p style={{ color: 'var(--case-ink-muted)' }} className="text-xs">
                  No hay sesiones guardadas todavía.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {sessions.map((s) => (
                    <div
                      key={s.id}
                      className="case-panel p-2.5 flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="text-xs font-semibold">{s.productionMetadata.title}</div>
                        <div
                          style={{ color: 'var(--case-ink-muted)' }}
                          className="text-[11px] font-mono tabular-nums"
                        >
                          {resolveMachineHardwareConfig(s.machineId).hardwareConfig.identity.shortName} · Modo {s.recordingMode.toUpperCase()} · {s.history.length} ops
                          {s.universalRouting
                            ? ` · Ruteo: ${s.universalRouting.buses.length} buses, ${s.universalRouting.returns.length} rtn, ${s.universalRouting.processorSlots.length} FX`
                            : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleLoadSession(s)}
                          className="case-drawn-btn-accent px-2.5 py-1 text-xs font-mono font-bold cursor-pointer"
                        >
                          Cargar
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteSessionFromDb(s.id);
                            await refreshLists();
                          }}
                          style={{ color: 'var(--case-danger)' }}
                          className="case-drawn-btn px-2 py-1 text-xs font-mono cursor-pointer"
                        >
                          Borrar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {statusMsg && (
          <p
            style={{ color: 'var(--case-accent)' }}
            className="case-panel mt-4 text-xs font-mono px-3 py-2"
          >
            {statusMsg}
          </p>
        )}
      </div>
    </div>
  );
};
