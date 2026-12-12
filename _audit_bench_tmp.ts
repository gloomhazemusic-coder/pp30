import os from 'node:os';
import if (false) { performance } from 'node:perf_hooks';
import { PROJECT_SAMPLE_RATE } from './src/audio/AudioStandard';
import { createCassetteState, SparseTapeMedium } from './src/cassette/Cassette';
import { DbxTypeIIDecoder, DbxTypeIIEncoder } from './src/dsp/noise-reduction/DbxTypeII';
import { DolbyBDecoder, DolbyBEncoder } from './src/dsp/noise-reduction/DolbyB';
import { DolbyCEncoder } from './src/dsp/noise-reduction/DolbyC';
import { PermalloyHeadStage } from './src/dsp/heads/HeadStage';
import { ChannelMeterAccumulator } from './src/dsp/metering/ChannelMeter';
import { PostMasterSpectrumAnalyzer } from './src/dsp/metering/SpectrumAnalyzer';
import { LineTransformerDsp, OVERSAMPLING_FACTORS } from './src/dsp/effects/LineTransformerProcessor';
import { universalProcessorRegistry } from './src/dsp/effects/ProcessorRegistry';
import {
  ensureBuiltinUniversalProcessorsRegistered,
  UNIVERSAL_PROCESSOR_CATALOG,
} from './src/dsp/effects/UniversalProcessorCatalog';
import { MagneticTapeStage } from './src/dsp/tape/MagneticTapeStage';
import { Tascam244DspKernel } from './src/dsp/tape/TapeCoreKernel';
import { TransportEngine } from './src/engine/TransportEngine';
import { WorkletProcessorCore } from './src/engine/WorkletProcessorCore';
import { PortastudioCase } from './src/case/PortastudioCase';
import { MachineId } from './src/machines/Machine';
import { MixerChannel } from './src/mixer/Channel';
import { UniversalRoutingEngine } from './src/routing/UniversalRoutingEngine';
import { createDefaultUniversalRoutingConfig } from './src/routing/UniversalRoutingEngine';

const SR = PROJECT_SAMPLE_RATE; // 48000
const MACHINE_IDS: MachineId[] = [
  'teac-144',
  'tascam-244',
  'tascam-246',
  'fostex-250',
  'yamaha-mt44',
  'clarion-5500',
  'fostex-x15',
];

function summarize(times: Float64Array, count: number, blockSize: number, sr = SR) {
  const arr = Array.from(times.subarray(0, count)).sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < count; i++) sum += arr[i];
  const mean = sum / count;
  const p50 = arr[Math.floor(count * 0.5)];
  const p95 = arr[Math.min(count - 1, Math.floor(count * 0.95))];
  const p99 = arr[Math.min(count - 1, Math.floor(count * 0.99))];
  const max = arr[count - 1];
  const budgetMs = (blockSize / sr) * 1000;
  return {
    mean,
    p50,
    p95,
    p99,
    max,
    budgetMs,
    meanPct: (mean / budgetMs) * 100,
    p95Pct: (p95 / budgetMs) * 100,
    maxPct: (max / budgetMs) * 100,
  };
}

function fmt(n: number, d = 4) {
  return n.toFixed(d);
}

function buildKernelForMachine(machineId: MachineId) {
  const host = new PortastudioCase(machineId);
  const { workspace, resolved } = host.createBlankWorkspace(machineId, SR);
  const hw = resolved.hardwareConfig;

  // Seed 4 tracks with 5 seconds of multi-tone audio so playback paths do real non-zero work
  const seedLen = SR * 5;
  for (let t = 0; t < Math.min(4, hw.controls.trackCount); t++) {
    const buf = new Float32Array(seedLen);
    const f = 110 * (t + 1);
    for (let i = 0; i < seedLen; i++) {
      buf[i] = 0.28 * Math.sin((2 * Math.PI * f * i) / SR) + 0.08 * Math.sin((2 * Math.PI * 1320 * i) / SR);
    }
    workspace.tape.writeBlock(t, 0, buf);
  }

  let secondaryTape: SparseTapeMedium | null = null;
  if (hw.controls.hasSecondaryStereoDeck) {
    const secCas = createCassetteState({
      id: 'sec-bench',
      label: 'Sec',
      formulationId: 'tdk-sa',
      lengthCode: 'C-60',
    });
    secondaryTape = new SparseTapeMedium(secCas.totalLengthMeters, 0.047625, SR);
  }

  const transport = new TransportEngine(
    workspace.cassette.totalLengthMeters,
    hw.transport,
    hw.cassette.defaultFormatSpec
  );

  const kernel = new Tascam244DspKernel(SR, workspace.tape, transport, hw, secondaryTape);
  return { kernel, transport, hw, workspace };
}

function configureMachineState(
  machineId: MachineId,
  kernel: Tascam244DspKernel,
  transport: TransportEngine,
  hw: any,
  workspace: any,
  mode: 'stop' | 'play' | 'record' | 'heavy'
) {
  const chCount = hw.controls.channelCount;
  const routing = createDefaultUniversalRoutingConfig(hw.capabilities);
  const baseChannels = workspace.session.mixer.channels;

  const patchCh = (idx: number, patch: Record<string, any>) => {
    const base = baseChannels[idx];
    if (!base) return;
    kernel.setChannelState(idx, { ...base, ...patch }, true);
  };

  if (mode === 'stop') {
    transport.pressStop();
    for (let i = 0; i < 4000; i++) transport.step(1 / SR);
    for (let c = 0; c < chCount; c++) {
      patchCh(c, { inputSelect: c < 4 ? 'tape' : 'off' });
    }
    if (machineId === 'yamaha-mt44' && workspace.session.yamahaMt44) {
      const ext = structuredClone(workspace.session.yamahaMt44);
      ext.mt44.tracks.forEach((t: any) => (t.recordMode = 'safe'));
      kernel.applyYamahaMt44Extension(ext);
    }
    if (machineId === 'clarion-5500' && workspace.session.clarion5500) {
      const ext = structuredClone(workspace.session.clarion5500);
      ext.xd5500.powerOn = true;
      ext.xd5500.channelModes = ['play', 'play', 'play', 'play'];
      kernel.applyClarion5500Extension(ext);
    }
    kernel.setUniversalRoutingConfig(routing, true);
    return;
  }

  if (mode === 'record') {
    transport.seekToMeters(0.5);
    if (machineId === 'fostex-250') {
      kernel.setFostexTrackRecStates(['1-3', 'safe', 'safe', 'safe']);
      kernel.setRecordingMode('multitrack');
    } else if (machineId === 'yamaha-mt44' && workspace.session.yamahaMt44) {
      const ext = structuredClone(workspace.session.yamahaMt44);
      ext.mt44.tracks[0].recordMode = 'ready';
      ext.mt44.tracks[0].inputSource = 'line';
      ext.mt44.tracks[1].recordMode = 'ready';
      ext.mt44.tracks[1].inputSource = 'line';
      ext.mt44.tracks[2].recordMode = 'safe';
      ext.mt44.tracks[3].recordMode = 'safe';
      ext.mm30.channels[0].inputSource = 'mic-line';
      ext.mm30.channels[0].trimDb = 12;
      ext.mm30.channels[1].inputSource = 'mic-line';
      ext.mm30.channels[1].trimDb = 12;
      ext.mm30.channels[2].inputSource = 'tape';
      ext.mm30.channels[3].inputSource = 'tape';
      kernel.applyYamahaMt44Extension(ext);
    } else if (machineId === 'clarion-5500' && workspace.session.clarion5500) {
      const ext = structuredClone(workspace.session.clarion5500);
      ext.xd5500.powerOn = true;
      ext.xd5500.channelModes = ['rec', 'rec', 'play', 'play'];
      ext.xa5500.channels[0].inputSelect = 'mic-line';
      ext.xa5500.channels[0].trimDb = 10;
      ext.xa5500.channels[1].inputSelect = 'mic-line';
      ext.xa5500.channels[1].trimDb = 10;
      kernel.applyClarion5500Extension(ext);
    } else if (machineId === 'fostex-x15' && workspace.session.fostexX15) {
      const ext = structuredClone(workspace.session.fostexX15);
      ext.recTrackA = '1';
      ext.recTrackB = '2';
      ext.ch1.inputSource = 'mic-line';
      ext.ch1.trimDb = 12;
      ext.ch2.inputSource = 'mic-line';
      ext.ch2.trimDb = 12;
      kernel.applyFostexX15Extension(ext);
    } else {
      kernel.setRecordingMode('multitrack');
      patchCh(0, { inputSelect: 'mic-line', busLAssign: 'pgm-1', busAssignGroup: '1-2', trimDb: 12, fader: 0.7 });
      patchCh(1, { inputSelect: 'mic-line', busRAssign: 'pgm-2', busAssignGroup: '1-2', trimDb: 12, fader: 0.7 });
      patchCh(2, { inputSelect: 'tape', fader: 0.7 });
      patchCh(3, { inputSelect: 'tape', fader: 0.7 });
    }
    transport.pressRecord();
    for (let i = 0; i < 6000; i++) transport.step(1 / SR);
    kernel.setUniversalRoutingConfig(routing, true);
    return;
  }

  // PLAY or HEAVY
  transport.seekToMeters(0.2);
  transport.pressPlay();
  for (let i = 0; i < 6000; i++) transport.step(1 / SR);
  for (let c = 0; c < Math.min(4, chCount); c++) {
    patchCh(c, {
      inputSelect: 'tape',
      fader: 0.7,
      pan: c % 2 === 0 ? -0.5 : 0.5,
      eqLowMidGainDb: 2.5,
      eqMidHighGainDb: 1.5,
      auxMode: mode === 'heavy' ? 'post' : 'off',
      auxGain: mode === 'heavy' ? 0.5 : 0,
    });
  }
  if (machineId === 'clarion-5500' && workspace.session.clarion5500) {
    const ext = structuredClone(workspace.session.clarion5500);
    ext.xd5500.powerOn = true;
    ext.xd5500.channelModes = ['play', 'play', 'play', 'play'];
    ext.xa5500.channels[0].eqBassDb = 2;
    ext.xa5500.channels[0].eqTrebleDb = 1.5;
    ext.xa5500.channels[1].eqBassDb = 2;
    ext.xa5500.channels[1].eqTrebleDb = 1.5;
    kernel.applyClarion5500Extension(ext);
  } else if (machineId === 'yamaha-mt44' && workspace.session.yamahaMt44) {
    const ext = structuredClone(workspace.session.yamahaMt44);
    ext.mt44.tracks.forEach((t: any) => (t.recordMode = 'safe'));
    ext.mm30.channels[0].toneDb = 2;
    ext.mm30.channels[1].toneDb = 2;
    kernel.applyYamahaMt44Extension(ext);
  } else if (machineId === 'fostex-x15' && workspace.session.fostexX15) {
    const ext = structuredClone(workspace.session.fostexX15);
    ext.recTrackA = 'off';
    ext.recTrackB = 'off';
    ext.monmixLevels = [0.8, 0.8, 0.8, 0.8];
    ext.ch1.inputSource = 'mic-line';
    ext.ch1.eqBassDb = 2;
    ext.ch1.eqTrebleDb = 1;
    ext.ch2.inputSource = 'mic-line';
    ext.ch2.eqBassDb = 2;
    ext.ch2.eqTrebleDb = 1;
    kernel.applyFostexX15Extension(ext);
  }

  if (mode === 'heavy') {
    const ch1Slot = routing.processorSlots.find((s) => s.id === 'slot-ch1-access');
    if (ch1Slot) {
      ch1Slot.processorType = 'proco-rat';
      ch1Slot.bypassed = false;
      ch1Slot.params = universalProcessorRegistry.getDefaultParams('proco-rat');
    }
    const ch2Slot = routing.processorSlots.find((s) => s.id === 'slot-ch2-posteq-1');
    if (ch2Slot) {
      ch2Slot.processorType = 'studio-compressor';
      ch2Slot.bypassed = false;
      ch2Slot.params = universalProcessorRegistry.getDefaultParams('studio-compressor');
    }
    const fx1Slot = routing.processorSlots.find((s) => s.id === 'slot-fx1-reverb');
    if (fx1Slot) {
      fx1Slot.processorType = 'yamaha-spx90';
      fx1Slot.bypassed = false;
      fx1Slot.params = universalProcessorRegistry.getDefaultParams('yamaha-spx90');
    }
    const masterEq = routing.processorSlots.find((s) => s.id === 'slot-master-eq');
    if (masterEq) {
      masterEq.processorType = 'parametric-bus-eq';
      masterEq.bypassed = false;
      masterEq.params = universalProcessorRegistry.getDefaultParams('parametric-bus-eq');
    }
    const masterSat = routing.processorSlots.find((s) => s.id === 'slot-master-sat');
    if (masterSat) {
      masterSat.processorType = 'case-reel-tape';
      masterSat.bypassed = false;
      masterSat.params = universalProcessorRegistry.getDefaultParams('case-reel-tape');
    }
    const master3 = routing.processorSlots.find((s) => s.id === 'slot-master-3');
    if (master3) {
      master3.processorType = 'brickwall-limiter';
      master3.bypassed = false;
      master3.params = universalProcessorRegistry.getDefaultParams('brickwall-limiter');
    }
    const sendConn = routing.connections.find((c) => c.id === 'conn-send-machine-aux-fx1');
    if (sendConn) sendConn.enabled = true;
    const rtn1 = routing.returns.find((r) => r.id === 'return-1');
    if (rtn1) rtn1.volume = 0.6;
  }

  kernel.setUniversalRoutingConfig(routing, true);
}

console.log('=== ENTORNO DE MEDICION ===');
console.log(`CPU: ${os.cpus()[0]?.model ?? 'unknown'} (${os.cpus().length} hilos lógicos)`);
console.log(`Arch/OS: ${os.platform()} ${os.release()} (${os.arch()})`);
console.log(`Node: ${process.version} | V8: ${process.versions.v8}`);
console.log(`Sample Rate DSP: ${SR} Hz`);

// Ensure universal processors registered
ensureBuiltinUniversalProcessorsRegistered();

// --------------------------------------------------------------------------
// BENCH A: 7 Machine Models across block sizes & states
// --------------------------------------------------------------------------
console.log('\n=== BENCH A: 7 MAQUINAS (Tascam244DspKernel.processBlock @ 48kHz) ===');
const timesScratch = new Float64Array(2500);

if (false) for (const machineId of MACHINE_IDS) {
  const { kernel, transport, hw, workspace } = buildKernelForMachine(machineId);
  const chCount = hw.controls.channelCount;
  const maxB = 1024;
  const inputs = Array.from({ length: chCount }, (_, c) => {
    const arr = new Float32Array(maxB);
    for (let i = 0; i < maxB; i++) {
      arr[i] = 0.2 * Math.sin((2 * Math.PI * (220 + c * 110) * i) / SR);
    }
    return arr;
  });
  const zeroInputs = Array.from({ length: chCount }, () => new Float32Array(maxB));
  const outL = new Float32Array(maxB);
  const outR = new Float32Array(maxB);
  const lineL = new Float32Array(maxB);
  const lineR = new Float32Array(maxB);

  const states: Array<{ mode: 'stop' | 'play' | 'record' | 'heavy'; blocks: number[]; nIter: number }> = [
    { mode: 'stop', blocks: [128], nIter: 1500 },
    { mode: 'play', blocks: [128, 256, 512, 1024], nIter: 1500 },
    { mode: 'record', blocks: [128], nIter: 1500 },
    { mode: 'heavy', blocks: [128], nIter: 1500 },
  ];

  for (const st of states) {
    configureMachineState(machineId, kernel, transport, hw, workspace, st.mode);
    for (const blockSize of st.blocks) {
      const iter = blockSize >= 512 ? 600 : st.nIter;
      const ins = (st.mode === 'stop' ? zeroInputs : inputs).map((a) => a.subarray(0, blockSize));
      const outs: [Float32Array, Float32Array] = [outL.subarray(0, blockSize), outR.subarray(0, blockSize)];
      const lineOut: [Float32Array, Float32Array] = [lineL.subarray(0, blockSize), lineR.subarray(0, blockSize)];

      // Warmup
      for (let w = 0; w < 300; w++) {
        if (st.mode === 'play' || st.mode === 'heavy') {
          if (transport.getPositionMeters() > 2.0) transport.seekToMeters(0.2);
        } else if (st.mode === 'record') {
          if (transport.getPositionMeters() > 3.0) transport.seekToMeters(0.5);
        }
        kernel.processBlock({ inputs: ins, outputs: outs, lineOut, blockSize });
      }

      for (let it = 0; it < iter; it++) {
        if (st.mode === 'play' || st.mode === 'heavy') {
          if (transport.getPositionMeters() > 2.0) transport.seekToMeters(0.2);
        } else if (st.mode === 'record') {
          if (transport.getPositionMeters() > 3.0) transport.seekToMeters(0.5);
        }
        const t0 = performance.now();
        kernel.processBlock({ inputs: ins, outputs: outs, lineOut, blockSize });
        timesScratch[it] = performance.now() - t0;
      }
      const s = summarize(timesScratch, iter, blockSize);
      console.log(
        `${machineId.padEnd(13)} | ${st.mode.padEnd(6)} | bs=${String(blockSize).padStart(4)} | mean=${fmt(s.mean)}ms (${fmt(s.meanPct, 2)}%) | p95=${fmt(s.p95)}ms (${fmt(s.p95Pct, 2)}%) | max=${fmt(s.max)}ms (${fmt(s.maxPct, 2)}%)`
      );
    }
  }
}

// --------------------------------------------------------------------------
// BENCH B: WorkletProcessorCore.process() @ 48kHz vs 44.1kHz + Telemetry Tick
// --------------------------------------------------------------------------
console.log('\n=== BENCH B: WorkletProcessorCore.process() (48kHz identidad vs 44.1kHz resampling) ===');
if (false) for (const deviceRate of [48000, 44100]) {
  for (const machineId of ['tascam-244', 'yamaha-mt44', 'clarion-5500'] as MachineId[]) {
    const host = new PortastudioCase(machineId);
    const { workspace, resolved } = host.createBlankWorkspace(machineId, SR);
    const seed = new Float32Array(SR * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = 0.25 * Math.sin((2 * Math.PI * 330 * i) / SR);
    for (let t = 0; t < 4; t++) workspace.tape.writeBlock(t, 0, seed);

    let msgCount = 0;
    const core = new WorkletProcessorCore(
      deviceRate,
      () => {
        msgCount++;
      },
      workspace.cassette.totalLengthMeters,
      machineId
    );
    core.handleMessage({
      type: 'initState',
      machineId,
      totalLengthMeters: workspace.cassette.totalLengthMeters,
      channels: workspace.session.mixer.channels,
      recordingMode: 'multitrack',
      monitoringMode: 'mixer',
      dbxEnabled: resolved.hardwareConfig.noiseReduction.system === 'dbx-type-ii',
      masterFader: 0.75,
      auxReturnGain: 0,
      auxLoopback: false,
      phonesLevel: 0.7,
      availablePhysicalInputs: 4,
      cassetteProfile: {
        formulationId: workspace.cassette.formulationId,
        biasOffset: 0,
        coercivityRetention: 1,
        defects: [],
      },
      transportSnapshot: {
        state: 'PLAY',
        positionMeters: 0.2,
        linearVelocityMetersPerSec: resolved.hardwareConfig.tapeSpeed.nominalSpeedMetersPerSec,
        headEngagement: 1,
        pitchFraction: 0,
        zeroReferenceMeters: 0,
      },
      universalRouting: workspace.session.universalRouting,
      yamahaMt44Extension: workspace.session.yamahaMt44,
      clarion5500Extension: workspace.session.clarion5500
        ? {
            ...workspace.session.clarion5500,
            xd5500: { ...workspace.session.clarion5500.xd5500, powerOn: true },
          }
        : undefined,
      fostexX15Extension: workspace.session.fostexX15,
      binaryChunks: [
        { trackIndex: 0, chunkId: 0, data: seed },
        { trackIndex: 1, chunkId: 0, data: seed },
        { trackIndex: 2, chunkId: 0, data: seed },
        { trackIndex: 3, chunkId: 0, data: seed },
      ],
    });
    core.handleMessage({ type: 'play' });

    const inBufs = Array.from({ length: 4 }, () => {
      const a = new Float32Array(128);
      for (let i = 0; i < 128; i++) a[i] = 0.1 * Math.sin((2 * Math.PI * 440 * i) / deviceRate);
      return a;
    });
    const outMain = [new Float32Array(128), new Float32Array(128)];
    const outLine = [new Float32Array(128), new Float32Array(128)];
    const outputs = [outMain, outLine];

    const iter = 2500;
    const nonTelemTimes = new Float64Array(iter);
    const telemTimes = new Float64Array(iter);
    let nNT = 0;
    let nT = 0;

    for (let w = 0; w < 300; w++) {
      core.process(inBufs, outMain[0], outMain[1], 128);
    }
    for (let i = 0; i < iter; i++) {
      const prevMsgs = msgCount;
      const t0 = performance.now();
      core.process(inBufs, outMain[0], outMain[1], 128);
      const dt = performance.now() - t0;
      timesScratch[i] = dt;
      if (msgCount > prevMsgs) {
        telemTimes[nT++] = dt;
      } else {
        nonTelemTimes[nNT++] = dt;
      }
    }
    const all = summarize(timesScratch, iter, 128, deviceRate);
    const nt = summarize(nonTelemTimes, nNT, 128, deviceRate);
    const tm = nT > 0 ? summarize(telemTimes, nT, 128, deviceRate) : null;
    console.log(
      `${machineId.padEnd(12)} | devSR=${deviceRate}Hz | all mean=${fmt(all.mean)}ms (${fmt(all.meanPct, 2)}%) p95=${fmt(all.p95)}ms max=${fmt(all.max)}ms | sinTelem=${fmt(nt.mean)}ms | conTelem(n=${nT})=${tm ? fmt(tm.mean) + 'ms (max=' + fmt(tm.max) + 'ms)' : 'N/A'}`
    );
  }
}

// --------------------------------------------------------------------------
// BENCH C: Sub-Stage Micro-Benchmarks (@ 48kHz, 128-sample equivalent)
// --------------------------------------------------------------------------
console.log('\n=== BENCH C: DESGLOSE POR SUBETAPA DSP (equivalente a 128 muestras @ 48kHz) ===');
function benchStage(name: string, fn: (nSamples: number) => void, blocks = 2000) {
  for (let w = 0; w < 400; w++) fn(128);
  for (let i = 0; i < blocks; i++) {
    const t0 = performance.now();
    fn(128);
    timesScratch[i] = performance.now() - t0;
  }
  const s = summarize(timesScratch, blocks, 128);
  console.log(`${name.padEnd(46)} | mean=${fmt(s.mean, 5)}ms (${fmt(s.meanPct, 3)}%) | p95=${fmt(s.p95, 5)}ms`);
}

{
  const host = new PortastudioCase('tascam-244');
  const hw = host.resolveMachine('tascam-244').hardwareConfig;
  const tapeStage = new MagneticTapeStage(SR, hw.tapeStage, 0);
  const headStage = new PermalloyHeadStage(SR, hw.heads);
  const dbxEnc = new DbxTypeIIEncoder(SR);
  const dbxDec = new DbxTypeIIDecoder(SR);
  const dolbyBEnc = new DolbyBEncoder(SR);
  const dolbyBDec = new DolbyBDecoder(SR);
  const dolbyCEnc = new DolbyCEncoder(SR);
  const chOff = new MixerChannel(SR, {
    id: 1, inputSelect: 'off', monitorEnabled: false, monitorSource: 'channel', monitorLevel: 0,
    trimDb: 0, eqLowMidFreqHz: 250, eqLowMidGainDb: 0, eqMidHighFreqHz: 3000, eqMidHighGainDb: 0,
    auxMode: 'off', auxGain: 0, auxPan: 0, fader: 0.7, pan: 0, busLAssign: 'off', busRAssign: 'off',
    busAssignGroup: 'off', directOutToRecordIn: false, tapeCueGain: 0, tapeCuePan: 0,
  }, { machineId: 'tascam-244', preamp: hw.preamp, equalizer: hw.equalizer, auxFormat: 'mono' });
  const chTape = new MixerChannel(SR, {
    id: 1, inputSelect: 'tape', monitorEnabled: false, monitorSource: 'channel', monitorLevel: 0,
    trimDb: 0, eqLowMidFreqHz: 250, eqLowMidGainDb: 3, eqMidHighFreqHz: 3000, eqMidHighGainDb: -2,
    auxMode: 'post', auxGain: 0.5, auxPan: 0, fader: 0.7, pan: 0.2, busLAssign: 'off', busRAssign: 'off',
    busAssignGroup: 'off', directOutToRecordIn: false, tapeCueGain: 0, tapeCuePan: 0,
  }, { machineId: 'tascam-244', preamp: hw.preamp, equalizer: hw.equalizer, auxFormat: 'mono' });
  const chMic = new MixerChannel(SR, {
    id: 1, inputSelect: 'mic-line', monitorEnabled: false, monitorSource: 'channel', monitorLevel: 0,
    trimDb: 18, eqLowMidFreqHz: 250, eqLowMidGainDb: 3, eqMidHighFreqHz: 3000, eqMidHighGainDb: -2,
    auxMode: 'post', auxGain: 0.5, auxPan: 0, fader: 0.7, pan: 0.2, busLAssign: 'pgm-1', busRAssign: 'off',
    busAssignGroup: '1-2', directOutToRecordIn: false, tapeCueGain: 0, tapeCuePan: 0,
  }, { machineId: 'tascam-244', preamp: hw.preamp, equalizer: hw.equalizer, auxFormat: 'mono' });

  const meters16 = Array.from({ length: 16 }, () => new ChannelMeterAccumulator(SR));
  const meterSnap = { instant: 0, vu: 0, peak: 0, clip: false };
  const spec = new PostMasterSpectrumAnalyzer(SR);
  const specOut = new Float64Array(64) as any;
  const routingEmpty = new UniversalRoutingEngine(SR, hw.capabilities);

  let phase = 0;
  const sig = new Float32Array(128);
  for (let i = 0; i < 128; i++) sig[i] = 0.2 * Math.sin((2 * Math.PI * 440 * i) / SR);

  benchStage('1x MagneticTapeStage.processRecordSample (2x)', (n) => {
    for (let i = 0; i < n; i++) tapeStage.processRecordSample(sig[i]);
  });
  benchStage('1x MagneticTapeStage.processPlaybackSample', (n) => {
    for (let i = 0; i < n; i++) tapeStage.processPlaybackSample(sig[i], true);
  });
  benchStage('1x PermalloyHeadStage (geo + playback)', (n) => {
    for (let i = 0; i < n; i++) {
      headStage.updateDynamicHeadGeometry(1, 0.095, 0, false, 0);
      headStage.processPlaybackSample(sig[i]);
    }
  });
  benchStage('1x DbxTypeIIEncoder', (n) => {
    for (let i = 0; i < n; i++) dbxEnc.processSample(sig[i]);
  });
  benchStage('1x DbxTypeIIDecoder', (n) => {
    for (let i = 0; i < n; i++) dbxDec.processSample(sig[i]);
  });
  benchStage('1x DolbyBEncoder', (n) => {
    for (let i = 0; i < n; i++) dolbyBEnc.processSample(sig[i]);
  });
  benchStage('1x DolbyBDecoder', (n) => {
    for (let i = 0; i < n; i++) dolbyBDec.processSample(sig[i]);
  });
  benchStage('1x DolbyCEncoder', (n) => {
    for (let i = 0; i < n; i++) dolbyCEnc.processSample(sig[i]);
  });
  benchStage('1x MixerChannel (off)', (n) => {
    for (let i = 0; i < n; i++) chOff.processSample(sig[i]);
  });
  benchStage('1x MixerChannel (tape + EQ activo)', (n) => {
    for (let i = 0; i < n; i++) chTape.processSample(sig[i]);
  });
  benchStage('1x MixerChannel (mic-line + EQ activo)', (n) => {
    for (let i = 0; i < n; i++) chMic.processSample(sig[i]);
  });
  benchStage('16x ChannelMeterAccumulator + fillSnapshot', (n) => {
    for (let m = 0; m < 16; m++) {
      for (let i = 0; i < n; i++) meters16[m].processSample(sig[i], false);
      meters16[m].fillSnapshot(meterSnap);
    }
  });
  benchStage('UniversalRoutingEngine (default bypassed)', (n) => {
    const out = { left: 0, right: 0 };
    for (let i = 0; i < n; i++) {
      routingEmpty.beginSampleFrame();
      routingEmpty.processUniversalBusesAndReturnsSample();
      routingEmpty.processMasterChainSample(sig[i], sig[i], out);
    }
  });

  // Single 2048-FFT fillBands() cost (called 1x per 30Hz telemetry frame, not every block)
  for (let i = 0; i < 2048; i++) spec.pushSample(0.2 * Math.sin(phase++ * 0.05), 0.2 * Math.cos(phase * 0.05));
  for (let w = 0; w < 200; w++) spec.fillBands(specOut);
  const fftIter = 1000;
  for (let i = 0; i < fftIter; i++) {
    const t0 = performance.now();
    spec.fillBands(specOut);
    timesScratch[i] = performance.now() - t0;
  }
  const fftS = summarize(timesScratch, fftIter, 128);
  console.log(
    `PostMasterSpectrumAnalyzer.fillBands (1 FFT-2048) | mean=${fmt(fftS.mean, 4)}ms (${fmt(fftS.meanPct, 2)}% de 2.67ms) | p95=${fmt(fftS.p95, 4)}ms | max=${fmt(fftS.max, 4)}ms`
  );
}

// --------------------------------------------------------------------------
// BENCH D: Complete Ranking of ALL Universal DSP Processors (128 samples @ 48kHz)
// --------------------------------------------------------------------------
console.log('\n=== BENCH D: RANKING COMPLETO DE PROCESADORES UNIVERSALES (128 muestras @ 48kHz, Stereo) ===');
const inL128 = new Float32Array(128);
const inR128 = new Float32Array(128);
for (let i = 0; i < 128; i++) {
  inL128[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / SR) + 0.08 * Math.sin((2 * Math.PI * 2200 * i) / SR);
  inR128[i] = 0.25 * Math.sin((2 * Math.PI * 554.37 * i) / SR) + 0.08 * Math.cos((2 * Math.PI * 1760 * i) / SR);
}
const pairScratch = { left: 0, right: 0 };

interface ProcResult {
  id: string;
  label: string;
  meanMs: number;
  p95Ms: number;
  maxMs: number;
  budgetPct: number;
  latencySamples: number;
  hasNativeMono: boolean;
}
const procResults: ProcResult[] = [];

if (false) for (const desc of UNIVERSAL_PROCESSOR_CATALOG) {
  if (desc.type === 'bypass') continue;
  const defParams = universalProcessorRegistry.getDefaultParams(desc.type);
  const inst = universalProcessorRegistry.create(desc.type, SR, defParams);
  inst.configure(desc.type, defParams, false, true);

  const hasNativeMono = typeof inst.processMono === 'function';
  for (let w = 0; w < 150; w++) {
    for (let i = 0; i < 128; i++) inst.processStereo(inL128[i], inR128[i], pairScratch);
  }
  const iter = 500;
  for (let it = 0; it < iter; it++) {
    const t0 = performance.now();
    for (let i = 0; i < 128; i++) inst.processStereo(inL128[i], inR128[i], pairScratch);
    timesScratch[it] = performance.now() - t0;
  }
  const s = summarize(timesScratch, iter, 128);
  procResults.push({
    id: desc.type,
    label: desc.name,
    meanMs: s.mean,
    p95Ms: s.p95,
    maxMs: s.max,
    budgetPct: s.meanPct,
    latencySamples: inst.getLatencySamples(),
    hasNativeMono,
  });
}

// LineTransformer OS sweep (1x..32x, DNA 0 vs 1) + Geloso/Reel Mono vs Stereo check
console.log('\n=== BENCH D2: LINE TRANSFORMER (1x-32x x DNA) Y STEREO VS MONO ===');
{
  const lt = universalProcessorRegistry.create('line-transformer', SR);
  const baseLt = universalProcessorRegistry.getDefaultParams('line-transformer');
  for (const dna of [0, 1]) {
    for (let osIdx = 0; osIdx < OVERSAMPLING_FACTORS.length; osIdx++) {
      lt.configure('line-transformer', { ...baseLt, model: 0, drive: 0.45, morph: 0.5, dna, oversampling: osIdx, mix: 1, outputTrimDb: 0 }, false, true);
      for (let w = 0; w < 150; w++) {
        for (let i = 0; i < 128; i++) lt.processStereo(inL128[i], inR128[i], pairScratch);
      }
      const iter = 500;
      for (let it = 0; it < iter; it++) {
        const t0 = performance.now();
        for (let i = 0; i < 128; i++) lt.processStereo(inL128[i], inR128[i], pairScratch);
        timesScratch[it] = performance.now() - t0;
      }
      const s = summarize(timesScratch, iter, 128);
      console.log(
        `line-transformer ${String(OVERSAMPLING_FACTORS[osIdx]).padStart(2)}x DNA=${dna} | lat=${String(lt.getLatencySamples()).padStart(3)}s | mean=${fmt(s.mean, 4)}ms (${fmt(s.meanPct, 2)}%) | p95=${fmt(s.p95, 4)}ms | max=${fmt(s.max, 4)}ms`
      );
    }
  }
}

for (const id of ['geloso-g257-tape', 'case-reel-tape', 'geloso-g257-tube-amp', 'line-transformer', 'mxr-micro-amp', 'proco-rat']) {
  const defParams = universalProcessorRegistry.getDefaultParams(id);
  const inst = universalProcessorRegistry.create(id, SR, defParams);
  inst.configure(id, defParams, false, true);
  for (let w = 0; w < 150; w++) {
    for (let i = 0; i < 128; i++) inst.processStereo(inL128[i], inR128[i], pairScratch);
  }
  const iter = 500;
  for (let it = 0; it < iter; it++) {
    const t0 = performance.now();
    for (let i = 0; i < 128; i++) inst.processStereo(inL128[i], inR128[i], pairScratch);
    timesScratch[it] = performance.now() - t0;
  }
  const stS = summarize(timesScratch, iter, 128);

  if (typeof inst.processMono !== 'function') {
    console.log(`processMono check ${id.padEnd(21)}: SIN processMono`);
    continue;
  }
  for (let w = 0; w < 150; w++) {
    for (let i = 0; i < 128; i++) inst.processMono(inL128[i]);
  }
  for (let it = 0; it < iter; it++) {
    const t0 = performance.now();
    for (let i = 0; i < 128; i++) inst.processMono(inL128[i]);
    timesScratch[it] = performance.now() - t0;
  }
  const moS = summarize(timesScratch, iter, 128);
  console.log(
    `processMono check ${id.padEnd(21)}: mono=${fmt(moS.mean, 4)}ms (${fmt(moS.meanPct, 2)}%) vs stereo=${fmt(stS.mean, 4)}ms (${fmt(stS.budgetPct ?? stS.meanPct, 2)}%)`
  );
}

// --------------------------------------------------------------------------
// BENCH E: Heap Allocations per 2000 blocks (if --expose-gc enabled)
// --------------------------------------------------------------------------
if (typeof (globalThis as any).gc === 'function') {
  const gc = (globalThis as any).gc as () => void;
  console.log('\n=== BENCH E: ASIGNACIONES DE HEAP EN PROCESSBLOCK (2000 bloques x 128 muestras, --expose-gc) ===');
  for (const machineId of MACHINE_IDS) {
    const { kernel, transport, hw, workspace } = buildKernelForMachine(machineId);
    configureMachineState(machineId, kernel, transport, hw, workspace, 'play');
    const chCount = hw.controls.channelCount;
    const ins = Array.from({ length: chCount }, () => new Float32Array(128));
    const outs: [Float32Array, Float32Array] = [new Float32Array(128), new Float32Array(128)];
    const lineOut: [Float32Array, Float32Array] = [new Float32Array(128), new Float32Array(128)];

    for (let w = 0; w < 300; w++) {
      if (transport.getPositionMeters() > 2.0) transport.seekToMeters(0.2);
      kernel.processBlock({ inputs: ins, outputs: outs, lineOut, blockSize: 128 });
    }
    gc();
    const m0 = process.memoryUsage().heapUsed;
    for (let it = 0; it < 2000; it++) {
      if (transport.getPositionMeters() > 2.0) transport.seekToMeters(0.2);
      kernel.processBlock({ inputs: ins, outputs: outs, lineOut, blockSize: 128 });
    }
    const m1 = process.memoryUsage().heapUsed;
    const deltaBytes = m1 - m0;
    console.log(
      `${machineId.padEnd(13)} | deltaHeap (2000 bloques) = ${deltaBytes.toLocaleString()} bytes (~${fmt(deltaBytes / 2000, 1)} bytes/bloque)`
    );
  }
} else {
  console.log('\n[WARN] --expose-gc no habilitado; Bench E omitido.');
}
