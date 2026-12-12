import React from 'react';
import type {
  AudioDiagnosticCategory,
  ConnectionDiagnosticsSnapshot,
  DiagnosticSeverity,
} from '../../engine/AudioEngine';

interface ConnectionDiagnosticDialogProps {
  open: boolean;
  diagnostics: ConnectionDiagnosticsSnapshot;
  onClose: () => void;
  onRefresh: () => void;
  onConnectAudioDevice: () => Promise<void> | void;
}

const CATEGORY_LABELS: Record<AudioDiagnosticCategory, string> = {
  none: 'Flujo verificado',
  'no-device': 'Dispositivo no detectado',
  'permission-denied': 'Permiso denegado / bloqueado',
  'input-silent': 'Entrada sin señal / pendiente',
  'device-busy': 'Entrada ocupada (uso exclusivo)',
  'device-disconnected': 'Dispositivo desconectado',
  'audio-engine-error': 'Error de motor de audio',
};

const SOURCE_LABELS: Record<'mic' | 'mic-line' | 'line' | 'line-b' | 'tape' | 'off', string> = {
  mic: 'MIC',
  'mic-line': 'MIC/LINE',
  line: 'LINE',
  'line-b': 'LINE B',
  tape: 'CINTA',
  off: 'OFF',
};

const MON_SOURCE_LABELS: Record<'channel' | 'input', string> = {
  channel: 'CH',
  input: 'IN',
};

function getStatusBadgeProps(severity: DiagnosticSeverity): {
  label: string;
  bg: string;
  ink: string;
  border: string;
} {
  if (severity === 'green') {
    return {
      label: '● VERDE · VERIFICADO',
      bg: 'var(--case-ok)',
      ink: 'var(--case-ok-ink)',
      border: 'var(--case-ok)',
    };
  }
  if (severity === 'red') {
    return {
      label: '✖ ROJO · ERROR',
      bg: 'var(--case-danger)',
      ink: 'var(--case-danger-ink)',
      border: 'var(--case-danger)',
    };
  }
  return {
    label: '▲ AMARILLO · PENDIENTE',
    bg: 'var(--case-accent-2)',
    ink: 'var(--case-accent-2-ink)',
    border: 'var(--case-accent-2)',
  };
}

export const ConnectionDiagnosticDialog: React.FC<ConnectionDiagnosticDialogProps> = ({
  open,
  diagnostics,
  onClose,
  onRefresh,
  onConnectAudioDevice,
}) => {
  if (!open) return null;

  const globalBadge = getStatusBadgeProps(diagnostics.overallStatus);
  const engineBadge = getStatusBadgeProps(diagnostics.audioEngine.status);
  const physicalInputs = diagnostics.detectedInputs.filter((d) => !d.isVirtual);

  const physicalSteps: Array<{
    step: string;
    detail: string;
    note: string;
  }> = [
    {
      step: '1. Conectar PreSonus AudioBox GO por USB-C en Windows',
      detail:
        'Asegurate de cerrar DAWs, ASIO exclusivo o videollamadas. En Windows Sonido → Entrada y Salida: seleccioná PreSonus AudioBox GO (48 kHz / 24-bit si permite propiedades).',
      note: 'Verificación física en SO',
    },
    {
      step: '2. Autorizar y detectar la placa en C.A.S.E.',
      detail:
        'Pulsá "Conectar / Detectar Placa". La enumeración sola deja el canal en AMARILLO hasta recibir audio real.',
      note: 'Estado pasa a VERDE solo con pico > 0.002',
    },
    {
      step: '3. Probar Entrada 1 (Combo XLR/TRS Mic/Line) y Entrada 2 (1/4" TS Inst/Line)',
      detail:
        'Asigná CH 1 → PreSonus AudioBox GO · Entrada física 1 (MIC/LINE) y CH 2 → PreSonus AudioBox GO · Entrada física 2 (LINE). Tocá o hablá con el control GAIN de la AudioBox GO en ~50% y MIX al 100% Playback (o intermedio si querés cero latencia física).',
      note: 'Verificación física + medidor en vivo',
    },
    {
      step: '4. Validar monitoreo independiente y grabación (SYNC / 4 CH)',
      detail:
        'Activá MON + IN o CH en el canal para escuchar por software. Armá REC solo en el canal deseado y comprobá que los canales desarmados NO borran sus pistas.',
      note: 'Comprobación auditiva en auriculares / Main Out',
    },
    {
      step: '5. Verificar salidas Main Out L/R, Phones y aislamiento PHONES',
      detail:
        'Subí PHONES LEVEL con MASTER en 0: debés oír monitoreo en Phones sin actividad en Main Out L/R ni en el WAV exportado.',
      note: 'Requiere escucha física en salida Phones y monitores',
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="diag-title"
      style={{ backgroundColor: 'var(--case-modal-backdrop)' }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        style={{ color: 'var(--case-ink)' }}
        className="case-chassis w-full max-w-4xl p-5 max-h-[92vh] overflow-y-auto"
      >
        {/* Header */}
        <div
          style={{ borderColor: 'var(--case-border-muted)' }}
          className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b"
        >
          <div>
            <h2 id="diag-title" className="text-base font-display font-bold">
              Diagnóstico de Conexiones y Señal · {diagnostics.machineName}
            </h2>
            <p style={{ color: 'var(--case-ink-muted)' }} className="text-[11px] font-mono">
              Regla de honestidad: solo VERDE con stream activo y flujo real comprobado; la enumeración sola queda en AMARILLO.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void onConnectAudioDevice()}
              className="case-drawn-btn-accent px-2.5 py-1 text-xs font-display font-bold cursor-pointer"
            >
              Conectar / Detectar Placa
            </button>
            <button
              type="button"
              onClick={onRefresh}
              className="case-drawn-btn px-2.5 py-1 text-xs font-mono cursor-pointer"
            >
              Actualizar
            </button>
            <button
              type="button"
              onClick={onClose}
              className="case-drawn-btn px-2.5 py-1 text-xs font-mono cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        </div>

        {/* Global Diagnostic Banner */}
        <div
          style={{
            backgroundColor: 'var(--case-panel-2)',
            borderColor: globalBadge.border,
          }}
          className="mt-3 p-3 rounded-[4px] border flex flex-col gap-1.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                style={{
                  backgroundColor: globalBadge.bg,
                  color: globalBadge.ink,
                }}
                className="px-2 py-0.5 text-[10px] font-mono font-bold rounded-[2px]"
              >
                {globalBadge.label}
              </span>
              <span className="text-xs font-display font-bold">
                {CATEGORY_LABELS[diagnostics.category]}
              </span>
            </div>
            <span style={{ color: 'var(--case-ink-muted)' }} className="text-[10px] font-mono tabular-nums">
              {diagnostics.audioEngine.projectSampleRate / 1000} kHz / {diagnostics.audioEngine.pcmBitDepth}-bit DSP
            </span>
          </div>
          <p className="text-xs font-semibold">{diagnostics.summaryText}</p>
          <p style={{ color: 'var(--case-ink-muted)' }} className="text-[11px]">
            Siguiente paso: {diagnostics.actionHint}
          </p>
        </div>

        {/* System / Permission / Audio Engine Grid */}
        <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
          <div className="case-panel p-2.5 flex flex-col gap-1">
            <div style={{ color: 'var(--case-ink-muted)' }} className="text-[10px] font-mono">
              PERMISOS Y ENTORNO
            </div>
            <div className="font-mono text-[11px] tabular-nums">
              Permiso Micrófono:{' '}
              <strong className="uppercase">{diagnostics.environment.permissionState}</strong>
            </div>
            <div style={{ color: 'var(--case-ink-muted)' }} className="font-mono text-[10px]">
              HTTPS/Localhost: {diagnostics.environment.secureContext ? 'OK' : 'BLOQUEADO'} · Policy:{' '}
              {diagnostics.environment.permissionsPolicyAllowed ? 'Permitido' : 'Bloqueado'}
            </div>
            <div style={{ color: 'var(--case-ink-muted)' }} className="font-mono text-[10px]">
              getUserMedia: {diagnostics.environment.mediaDevicesAvailable ? 'Disponible' : 'No disponible'}
            </div>
          </div>

          <div className="case-panel p-2.5 flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span style={{ color: 'var(--case-ink-muted)' }} className="text-[10px] font-mono">
                MOTOR DE AUDIO
              </span>
              <span
                style={{ backgroundColor: engineBadge.bg, color: engineBadge.ink }}
                className="px-1.5 py-0.5 text-[9px] font-mono font-bold rounded-[2px]"
              >
                {diagnostics.audioEngine.status.toUpperCase()}
              </span>
            </div>
            <div className="font-mono text-[11px] tabular-nums">
              Backend: <strong>{diagnostics.audioEngine.backend}</strong> ({diagnostics.audioEngine.contextState})
            </div>
            <div style={{ color: 'var(--case-ink-muted)' }} className="font-mono text-[10px] tabular-nums">
              Hardware SR: {diagnostics.audioEngine.deviceSampleRate} Hz → Motor {diagnostics.audioEngine.projectSampleRate} Hz
            </div>
            {diagnostics.audioEngine.error && (
              <div style={{ color: 'var(--case-danger)' }} className="font-mono text-[10px]">
                {diagnostics.audioEngine.error}
              </div>
            )}
          </div>

          <div className="case-panel p-2.5 flex flex-col gap-1">
            <div style={{ color: 'var(--case-ink-muted)' }} className="text-[10px] font-mono">
              DISPOSITIVOS ENUMERADOS
            </div>
            <div className="font-mono text-[11px] tabular-nums">
              Entradas ({physicalInputs.length}):{' '}
              <strong>
                {diagnostics.micConnected
                  ? `${diagnostics.availablePhysicalInputs} ch activos`
                  : diagnostics.hasEnumeratedDevices
                  ? 'Enumeradas (sin flujo aún)'
                  : 'Pendiente'}
              </strong>
            </div>
            <div style={{ color: 'var(--case-ink-muted)' }} className="font-mono text-[10px] truncate">
              {physicalInputs.map((d) => `${d.label}${d.connected ? ' [ACTIVA]' : ''}`).join(' · ') ||
                'Sin entradas físicas detectadas'}
            </div>
            <div style={{ color: 'var(--case-ink-muted)' }} className="font-mono text-[10px] truncate">
              Salidas ({diagnostics.detectedOutputs.length}):{' '}
              {diagnostics.detectedOutputs.map((o) => o.label).join(' · ') || 'Salida predeterminada del navegador'}
            </div>
          </div>
        </div>

        {/* Per-Channel Signal & Routing Table */}
        <div className="mt-3 case-panel p-3">
          <div className="text-xs font-display font-bold mb-2">
            Estado por Canal (CH 1–{diagnostics.channels.length}): Entrada Física, Señal Viva, Grabación y Monitoreo
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr
                  style={{ borderColor: 'var(--case-border)', color: 'var(--case-ink-muted)' }}
                  className="border-b-[1.5px] font-mono text-[10px]"
                >
                  <th className="py-1.5 pr-2">Canal</th>
                  <th className="py-1.5 pr-2">Modo / Entrada Física Asignada</th>
                  <th className="py-1.5 pr-2">Señal Entrante</th>
                  <th className="py-1.5 pr-2">Grabación</th>
                  <th className="py-1.5 pr-2">Monitoreo</th>
                  <th className="py-1.5">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--case-border-muted)]">
                {diagnostics.channels.map((ch) => {
                  const badge = getStatusBadgeProps(ch.status);
                  const peakPct = Math.min(100, Math.round(ch.liveSignalPeak * 100));
                  return (
                    <tr key={ch.channelNumber}>
                      <td className="py-2 pr-2 font-mono font-bold tabular-nums">
                        CH {ch.channelNumber}
                      </td>
                      <td className="py-2 pr-2">
                        <div className="font-mono font-semibold">
                          {SOURCE_LABELS[ch.inputSelect]} · Entrada física {ch.assignedInputChannel}
                        </div>
                        <div
                          style={{ color: 'var(--case-ink-muted)' }}
                          className="text-[10px] font-mono truncate max-w-[210px]"
                        >
                          {ch.assignedDeviceLabel}
                          {ch.streamConnected ? ` (${ch.availableDeviceChannels} ch)` : ''}
                        </div>
                      </td>
                      <td className="py-2 pr-2 font-mono tabular-nums">
                        <div>
                          Pico: {ch.liveSignalPeak.toFixed(3)}{' '}
                          <span style={{ color: 'var(--case-ink-muted)' }}>
                            ({ch.signalVerified ? 'flujo real' : 'sin señal'})
                          </span>
                        </div>
                        <div
                          style={{ backgroundColor: 'var(--case-well)' }}
                          className="w-24 h-1.5 rounded-[1px] overflow-hidden mt-1"
                        >
                          <div
                            style={{
                              width: `${peakPct}%`,
                              backgroundColor: ch.signalVerified ? 'var(--case-ok)' : 'var(--case-accent-2)',
                            }}
                            className="h-full"
                          />
                        </div>
                      </td>
                      <td className="py-2 pr-2 font-mono tabular-nums">
                        {ch.recArmed
                          ? `ARMADO → Pista ${ch.armedTracks.join(',')}`
                          : 'DESARMADO'}
                      </td>
                      <td className="py-2 pr-2 font-mono tabular-nums">
                        {ch.monitorEnabled
                          ? `MON ON · ${MON_SOURCE_LABELS[ch.monitorSource]} · ${Math.round(ch.monitorLevel * 100)}%`
                          : 'MON OFF'}
                      </td>
                      <td className="py-2">
                        <span
                          style={{ backgroundColor: badge.bg, color: badge.ink }}
                          className="inline-block px-1.5 py-0.5 text-[9px] font-mono font-bold rounded-[2px]"
                        >
                          {badge.label}
                        </span>
                        <div style={{ color: 'var(--case-ink-muted)' }} className="text-[10px] mt-0.5">
                          {ch.statusText}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Outputs & Manual Physical Checks */}
        <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
          {[
            {
              title: `LINE OUT L/R (Master ${(diagnostics.outputs.masterFader * 100).toFixed(0)}%)`,
              sev: diagnostics.outputs.lineOutStatus,
              note: diagnostics.outputs.lineOutNote,
            },
            {
              title: `PHONES (${(diagnostics.outputs.phonesLevel * 100).toFixed(0)}% · ${diagnostics.outputs.monitoringMode.toUpperCase()})`,
              sev: diagnostics.outputs.phonesStatus,
              note: diagnostics.outputs.phonesNote,
            },
            {
              title: 'Exportación WAV 24-bit / 48 kHz',
              sev: diagnostics.outputs.mixdownWavStatus,
              note: diagnostics.outputs.mixdownWavNote,
            },
          ].map((outItem) => {
            const b = getStatusBadgeProps(outItem.sev);
            return (
              <div key={outItem.title} className="case-panel p-2.5 flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-[11px]">{outItem.title}</span>
                  <span
                    style={{ backgroundColor: b.bg, color: b.ink }}
                    className="px-1.5 py-0.5 text-[9px] font-mono font-bold rounded-[2px]"
                  >
                    {outItem.sev === 'green' ? 'VERDE' : outItem.sev === 'red' ? 'ROJO' : 'AMARILLO'}
                  </span>
                </div>
                <p style={{ color: 'var(--case-ink-muted)' }} className="text-[10px]">
                  {outItem.note}
                </p>
              </div>
            );
          })}
        </div>

        {/* Guided Windows + PreSonus AudioBox GO Checklist */}
        <div className="mt-3 case-panel p-3">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-display font-bold">
              Protocolo Guiado en Windows · PreSonus AudioBox GO (2×2 USB)
            </span>
            <span
              style={{ backgroundColor: 'var(--case-accent-2)', color: 'var(--case-accent-2-ink)' }}
              className="px-1.5 py-0.5 text-[9px] font-mono font-bold rounded-[2px]"
            >
              PASOS MANUALES REQUERIDOS
            </span>
          </div>
          <ol className="flex flex-col gap-1.5 text-[11px]">
            {physicalSteps.map((p) => (
              <li
                key={p.step}
                style={{ borderColor: 'var(--case-border-muted)' }}
                className="case-panel-soft p-2 border"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{p.step}</span>
                  <span style={{ color: 'var(--case-accent-2)' }} className="font-mono text-[10px]">
                    [{p.note}]
                  </span>
                </div>
                <p style={{ color: 'var(--case-ink-muted)' }} className="text-[10.5px] mt-0.5">
                  {p.detail}
                </p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
};
