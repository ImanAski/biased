import { reactive, ref, watch } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { BIAS_POINTS, type BiasPoint } from "./metrics";
import { addLog } from "./logs";
import { settings, type WireFormat } from "./settings";

/** One state snapshot, mirrored 1:1 with `DeviceState` in `src-tauri/src/protocol.rs`. */
export interface DeviceState {
  biasEnabled: boolean;
  /** Selected bias operating point. */
  biasPoint: BiasPoint;
  /** Dither amplitude. */
  ditherAmp: number;
  /** Dither frequency, Hz. */
  ditherFreq: number;
  mode: number;
  /** Loop gain. */
  gain: number;
  /** Loop offset / trim. */
  offset: number;
}

export interface PortInfo {
  name: string;
  kind: string;
  manufacturer?: string | null;
  product?: string | null;
}

export interface SerialStatus {
  connected: boolean;
  portName: string | null;
  baud: number;
  /** Frames written since the last connect. */
  txs: number;
  /** Inbound chunks since the last connect. */
  rxs: number;
  /** Inbound bytes since the last connect. */
  rxBytes: number;
  lastError: string | null;
  /** Master clock period, reported by the backend. */
  tickMs: number;
}

export interface TxEvent {
  seq: number;
  txs: number;
}

/** Payload for the `serial://calibration` event emitted by the Rust reader. */
export interface CalibrationEvent {
  /** Backend request id, useful for debugging out-of-order replies. */
  id: number;
  /** Sequence number of the calibration write. */
  seq: number;
  /** True when the MCU acknowledged or reported calibration complete. */
  ok: boolean;
  /** What ended the loading state. */
  source: "ack" | "calibrationDone" | "timeout" | "disconnected";
}

/**
 * Values reported *by* the MCU. These are monitored only; the app never writes
 * them. `null` means "no sample yet".
 */
export interface Telemetry {
  /** Θ₀, degrees. */
  theta0: number | null;
  /** Temperature, degrees Celsius. */
  temp: number | null;
  /** Measured bias voltage (plotted, not settable). */
  biasVoltage: number | null;
  /** Input power. Unit is whatever the MCU reports (see `metrics.ts`). */
  inputPower: number | null;
  /** Output power. Unit is whatever the MCU reports (see `metrics.ts`). */
  outputPower: number | null;
  /** Bias current, amperes. */
  biasCurrent: number | null;
  /** Supply rail voltage, volts. */
  supplyVoltage: number | null;
  /** Phase error, degrees. */
  phaseError: number | null;
  /** Loop lock flag reported as 0 or 1. */
  lockStatus: number | null;
  /** Epoch ms of the most recent sample, or null before the first one. */
  updatedAt: number | null;
}

/** Payload shape for the `telemetry://state` event from Rust. */
export type TelemetrySample = Partial<
  Pick<
    Telemetry,
    | "theta0"
    | "temp"
    | "biasVoltage"
    | "inputPower"
    | "outputPower"
    | "biasCurrent"
    | "supplyVoltage"
    | "phaseError"
    | "lockStatus"
  >
>;

/** True when running inside a Tauri webview (not a plain browser tab). */
export const inTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const STATE_STORAGE_KEY = "bias-controller.device-state";

/** Built-in fallback when a layout does not specify control defaults. */
export const DEFAULT_STATE: DeviceState = {
  biasEnabled: false,
  biasPoint: "NULL",
  ditherAmp: 0,
  ditherFreq: 1000,
  mode: 0,
  gain: 1,
  offset: 0,
};

/** Parse and validate a saved or imported control snapshot. Returns null when unusable. */
export function parseStateValues(value: unknown): DeviceState | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<DeviceState>;
  const parsed: DeviceState = { ...DEFAULT_STATE };

  if (typeof raw.biasEnabled === "boolean") {
    parsed.biasEnabled = raw.biasEnabled;
  }
  if (BIAS_POINTS.includes(raw.biasPoint as BiasPoint)) {
    parsed.biasPoint = raw.biasPoint as BiasPoint;
  }
  for (const key of ["ditherAmp", "ditherFreq", "gain", "offset"] as const) {
    const field = raw[key];
    if (typeof field === "number" && Number.isFinite(field)) {
      parsed[key] = field;
    }
  }
  if (
    typeof raw.mode === "number" &&
    Number.isFinite(raw.mode) &&
    raw.mode >= 0 &&
    raw.mode <= 255
  ) {
    parsed.mode = Math.round(raw.mode);
  }
  return parsed;
}

function loadState(): { values: DeviceState; saved: boolean } {
  if (typeof localStorage === "undefined") {
    return { values: { ...DEFAULT_STATE }, saved: false };
  }

  try {
    const raw = localStorage.getItem(STATE_STORAGE_KEY);
    if (!raw) return { values: { ...DEFAULT_STATE }, saved: false };
    const parsed = parseStateValues(JSON.parse(raw));
    return parsed
      ? { values: parsed, saved: true }
      : { values: { ...DEFAULT_STATE }, saved: false };
  } catch {
    return { values: { ...DEFAULT_STATE }, saved: false };
  }
}

const initial = loadState();
let hasUserOverrides = initial.saved;

/** True when the user has saved control values that override the layout defaults. */
export function hasSavedState(): boolean {
  return hasUserOverrides;
}

export function stateSnapshot(): DeviceState {
  return {
    biasEnabled: state.biasEnabled,
    biasPoint: state.biasPoint,
    ditherAmp: state.ditherAmp,
    ditherFreq: state.ditherFreq,
    mode: state.mode,
    gain: state.gain,
    offset: state.offset,
  };
}

/** Save user-chosen control values so they survive a restart. */
export function persistState() {
  hasUserOverrides = true;
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(stateSnapshot()));
  } catch {
    // Storage can be unavailable; controls still work for this session.
  }
}

/** Apply values without marking them as user overrides (for defaults/reset). */
export function resetStateValues(values: DeviceState) {
  Object.assign(state, values);
  hasUserOverrides = false;
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(STATE_STORAGE_KEY);
  } catch {
    // Storage can be unavailable; controls still work for this session.
  }
}

/** Apply imported values and remember them as user overrides. */
export function applyStateValues(values: DeviceState) {
  Object.assign(state, values);
  persistState();
}

/** Editable state. User edits are saved; changes are pushed to the backend. */
export const state = reactive<DeviceState>(initial.values);

/** Monitored values received from the MCU (read-only in the UI). */
export const telemetry = reactive<Telemetry>({
  theta0: null,
  temp: null,
  biasVoltage: null,
  inputPower: null,
  outputPower: null,
  biasCurrent: null,
  supplyVoltage: null,
  phaseError: null,
  lockStatus: null,
  updatedAt: null,
});

/** Merge a telemetry sample and stamp it with the arrival time. */
export function applyTelemetry(patch: Partial<Telemetry>) {
  const firstSample = telemetry.updatedAt === null;
  Object.assign(telemetry, patch, { updatedAt: Date.now() });
  if (firstSample) addLog("info", "Telemetry stream started");
}

export function isStale(seconds = 2): boolean {
  return (
    telemetry.updatedAt === null ||
    Date.now() - telemetry.updatedAt > seconds * 1000
  );
}

/** Live link status, updated from backend events. */
export const status = reactive<SerialStatus>({
  connected: false,
  portName: null,
  baud: 115200,
  txs: 0,
  rxs: 0,
  rxBytes: 0,
  lastError: null,
  tickMs: 300,
});

export const ports = ref<PortInfo[]>([]);
export const uiError = ref<string | null>(null);
/** True while the Calibrate button waits for the MCU acknowledgement. */
export const calibrationPending = ref(false);
/** Sequence number of the most recent frame the MCU received. */
export const lastSeq = ref(0);

let initialized = false;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let lastPushError: string | null = null;

async function pushState(quiet = false): Promise<boolean> {
  if (!inTauri) return false;
  try {
    await invoke("set_state", { state: stateSnapshot() });
    uiError.value = null;
    lastPushError = null;
    return true;
  } catch (err) {
    const message = String(err);
    if (!quiet) uiError.value = message;
    if (lastPushError !== message) {
      lastPushError = message;
      if (!quiet) addLog("error", `State push failed: ${message}`);
    }
    return false;
  }
}

/** Coalesce rapid edits (slider drags) into a single backend update. */
function schedulePush() {
  if (pushTimer !== null) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void pushState();
  }, 30);
}

export async function initDevice() {
  if (initialized) return;
  initialized = true;

  addLog("info", "Application ready");
  watch(state, schedulePush, { deep: true });
  watch(
    () => settings.wireFormat,
    (format) => {
      void syncWireFormat(format);
    },
  );

  if (!inTauri) return;

  await listen<SerialStatus>("serial://status", (event) => {
    const wasConnected = status.connected;
    const previousError = status.lastError;
    Object.assign(status, event.payload);

    if (wasConnected !== status.connected) {
      if (status.connected) {
        addLog(
          "info",
          `Connected to ${status.portName} @ ${status.baud} baud`,
        );
      } else {
        addLog("warn", "Serial link closed");
      }
    }

    if (status.lastError && status.lastError !== previousError) {
      addLog("error", status.lastError);
    }
  });

  await listen<TxEvent>("serial://tx", (event) => {
    status.txs = event.payload.txs;
    lastSeq.value = event.payload.seq;
  });

  // Inbound `TLM` lines parsed by the backend reader thread.
  await listen<TelemetrySample>("telemetry://state", (event) => {
    applyTelemetry(event.payload);
  });

  // The backend emits this when the calibration ACK (or calibrationDone flag)
  // arrives, or when the wait times out / the link closes.
  await listen<CalibrationEvent>("serial://calibration", (event) => {
    calibrationPending.value = false;
    switch (event.payload.source) {
      case "ack":
        addLog("info", "Calibration acknowledged by MCU");
        break;
      case "calibrationDone":
        addLog("info", "Calibration complete");
        break;
      case "timeout":
        addLog("warn", "Calibration ACK timed out");
        break;
      case "disconnected":
        addLog("warn", "Calibration cancelled: serial link closed");
        break;
    }
  });

  // The backend starts from default values, so mirror any restored control
  // snapshot before the first command frame is built.
  await Promise.all([refreshStatus(), refreshPorts(), syncWireFormat()]);
  await pushState(true);
}

export async function refreshStatus() {
  if (!inTauri) return;
  try {
    Object.assign(status, await invoke<SerialStatus>("get_status"));
  } catch (err) {
    uiError.value = String(err);
  }
}

export async function refreshPorts() {
  if (!inTauri) return;
  try {
    ports.value = await invoke<PortInfo[]>("list_ports");
  } catch (err) {
    uiError.value = String(err);
    addLog("error", `Port scan failed: ${uiError.value}`);
  }
}

export async function connect(port: string, baud: number) {
  uiError.value = null;
  try {
    Object.assign(status, await invoke<SerialStatus>("connect", { port, baud }));
  } catch (err) {
    uiError.value = String(err);
    addLog("error", `Connect failed: ${uiError.value}`);
    throw err;
  }
}

export async function disconnect() {
  uiError.value = null;
  try {
    Object.assign(status, await invoke<SerialStatus>("disconnect"));
  } catch (err) {
    uiError.value = String(err);
    addLog("error", `Disconnect failed: ${uiError.value}`);
  }
}

/** Send the current command snapshot immediately, outside the periodic query tick. */
export async function sendNow() {
  if (!inTauri) return;
  try {
    Object.assign(status, await invoke<SerialStatus>("send_now"));
    addLog("info", "Command sent");
  } catch (err) {
    uiError.value = String(err);
    addLog("error", `Command send failed: ${uiError.value}`);
  }
}

/**
 * Flush the current UI state to the backend, then transmit it immediately.
 *
 * `set_state` is debounced, so sending straight from a control change handler
 * would transmit the previous snapshot. Cancel that timer, push the fresh
 * state and then send — the same action as clicking **Send command**.
 */
export async function sendStateNow() {
  if (!inTauri) return;
  if (pushTimer !== null) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
  if (await pushState()) {
    await sendNow();
  }
}

/** Trigger the MCU calibration routine (one-shot command frame). */
export async function calibrate() {
  if (!inTauri) return;
  uiError.value = null;
  const waitForAck = settings.waitForCalibrationAck;
  if (waitForAck) calibrationPending.value = true;

  try {
    Object.assign(status, await invoke<SerialStatus>("calibrate"));
    addLog("info", "Calibration requested");
    // With the toggle off, the button behaves like the old fire-and-forget
    // action: loading lasts only as long as the command call itself.
    if (!waitForAck) calibrationPending.value = false;
  } catch (err) {
    calibrationPending.value = false;
    uiError.value = String(err);
    addLog("error", `Calibration failed: ${uiError.value}`);
  }
}

export async function syncWireFormat(format: WireFormat = settings.wireFormat) {
  if (!inTauri) return;
  try {
    await invoke("set_wire_format", { format });
  } catch (err) {
    const message = String(err);
    if (!message.includes("customer build")) {
      uiError.value = message;
      addLog("error", `Wire format failed: ${message}`);
    }
  }
}
