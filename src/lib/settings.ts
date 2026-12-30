import { reactive, watch } from "vue";

export type WireFormat = "text" | "binary";

/**
 * Persisted app preferences.
 *
 * Widget ranges and thresholds live in `widgets.toml` (see `lib/widgets.ts`),
 * and control values live in `lib/device.ts`; this holds link-level defaults
 * and the Control panel's own selections.
 */
export interface AppSettings {
  /** Baud rate pre-filled in the connect panel. */
  defaultBaud: number;
  /** Last serial port selected in the Control panel. */
  selectedPort: string;
  /** Baud explicitly chosen in the Control panel; null follows `defaultBaud`. */
  selectedBaud: number | null;
  /** Outbound wire format for master-generated query/command frames (editor builds). */
  wireFormat: WireFormat;
  /** Keep the Calibrate button loading until the MCU acknowledges the request. */
  waitForCalibrationAck: boolean;
}

const STORAGE_KEY = "bias-controller.settings";

const DEFAULTS: AppSettings = {
  defaultBaud: 115200,
  selectedPort: "",
  selectedBaud: null,
  wireFormat: "text",
  waitForCalibrationAck: true,
};

function defaults(): AppSettings {
  return { ...DEFAULTS };
}

export function isWireFormat(value: unknown): value is WireFormat {
  return value === "text" || value === "binary";
}

function load(): AppSettings {
  const base = defaults();
  if (typeof localStorage === "undefined") return base;

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;

    const parsed = JSON.parse(raw) as {
      defaultBaud?: unknown;
      selectedPort?: unknown;
      selectedBaud?: unknown;
      wireFormat?: unknown;
      waitForCalibrationAck?: unknown;
    };
    if (typeof parsed.defaultBaud === "number") {
      base.defaultBaud = parsed.defaultBaud;
    }
    if (typeof parsed.selectedPort === "string") {
      base.selectedPort = parsed.selectedPort;
    }
    if (
      typeof parsed.selectedBaud === "number" &&
      Number.isFinite(parsed.selectedBaud) &&
      parsed.selectedBaud > 0
    ) {
      base.selectedBaud = Math.round(parsed.selectedBaud);
    }
    if (isWireFormat(parsed.wireFormat)) {
      base.wireFormat = parsed.wireFormat;
    }
    if (typeof parsed.waitForCalibrationAck === "boolean") {
      base.waitForCalibrationAck = parsed.waitForCalibrationAck;
    }

    return base;
  } catch {
    return base;
  }
}

/** Persisted user preferences. */
export const settings = reactive<AppSettings>(load());

export function resetSettings() {
  Object.assign(settings, defaults());
}

watch(
  settings,
  (value) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    } catch {
      // Storage can be unavailable (private mode, quota); ignore.
    }
  },
  { deep: true },
);
