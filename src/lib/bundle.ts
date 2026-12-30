import {
  applyStateValues,
  parseStateValues,
  stateSnapshot,
  type DeviceState,
} from "./device";
import { addLog } from "./logs";
import { isWireFormat, settings, type AppSettings } from "./settings";
import { theme, type Theme } from "./theme";
import { getActiveWidgetToml, importWidgetToml, locked } from "./widgets";

export const BUNDLE_FORMAT = "bias-controller-bundle";
export const BUNDLE_VERSION = 1;

export interface BundleOptions {
  values: boolean;
  configs: boolean;
  widgets: boolean;
}

export interface BundleConfigs extends AppSettings {
  theme: Theme;
}

export interface Bundle {
  format: string;
  version: number;
  exportedAt: string;
  values: DeviceState | null;
  configs: BundleConfigs | null;
  widgets: { toml: string | null } | null;
}

export interface BundleResult {
  applied: string[];
  skipped: string[];
  errors: string[];
}

/** Build a combined backup of control values, app settings and widget layout. */
export async function createBundle(options: BundleOptions): Promise<Bundle> {
  let toml: string | null = null;
  if (options.widgets) {
    toml = await getActiveWidgetToml();
    if (toml === null) {
      addLog("warn", "Widget layout was not included in the export");
    }
  }

  return {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    exportedAt: new Date().toISOString(),
    values: options.values ? stateSnapshot() : null,
    configs: options.configs ? ({ ...settings, theme: theme.value } as BundleConfigs) : null,
    widgets: options.widgets ? { toml } : null,
  };
}

/** Parse and check the envelope of a bundle file. */
export function parseBundle(text: string): Bundle {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("File is not valid JSON.");
  }
  if (!raw || typeof raw !== "object") {
    throw new Error("Bundle is empty or malformed.");
  }
  const data = raw as Partial<Bundle>;
  if (data.format !== BUNDLE_FORMAT) {
    throw new Error("Not a Bias Controller bundle.");
  }
  if (data.version !== BUNDLE_VERSION) {
    throw new Error(`Unsupported bundle version: ${String(data.version)}`);
  }
  return {
    format: data.format,
    version: data.version,
    exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : "",
    values: (data.values ?? null) as DeviceState | null,
    configs: (data.configs ?? null) as BundleConfigs | null,
    widgets: (data.widgets ?? null) as { toml: string | null } | null,
  };
}

function parseConfigs(value: unknown): Partial<BundleConfigs> | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<BundleConfigs>;
  const parsed: Partial<BundleConfigs> = {};

  if (typeof raw.defaultBaud === "number" && Number.isFinite(raw.defaultBaud) && raw.defaultBaud > 0) {
    parsed.defaultBaud = Math.round(raw.defaultBaud);
  }
  if (typeof raw.selectedPort === "string") {
    parsed.selectedPort = raw.selectedPort;
  }
  if (raw.selectedBaud === null) {
    parsed.selectedBaud = null;
  } else if (
    typeof raw.selectedBaud === "number" &&
    Number.isFinite(raw.selectedBaud) &&
    raw.selectedBaud > 0
  ) {
    parsed.selectedBaud = Math.round(raw.selectedBaud);
  }
  if (!locked.value && isWireFormat(raw.wireFormat)) {
    parsed.wireFormat = raw.wireFormat;
  }
  if (typeof raw.waitForCalibrationAck === "boolean") {
    parsed.waitForCalibrationAck = raw.waitForCalibrationAck;
  }
  if (raw.theme === "light" || raw.theme === "dark") {
    parsed.theme = raw.theme;
  }
  return Object.keys(parsed).length > 0 ? parsed : null;
}

/** Apply the selected sections of a parsed bundle to the running app. */
export async function applyBundle(
  bundle: Bundle,
  options: BundleOptions,
): Promise<BundleResult> {
  const result: BundleResult = { applied: [], skipped: [], errors: [] };

  if (options.values) {
    if (bundle.values === null) {
      result.skipped.push("Control values (not in file)");
    } else {
      const values = parseStateValues(bundle.values);
      if (values) {
        applyStateValues(values);
        result.applied.push("Control values");
      } else {
        result.errors.push("Control values in the bundle are malformed.");
      }
    }
  }

  if (options.configs) {
    if (bundle.configs === null) {
      result.skipped.push("App settings (not in file)");
    } else {
      const configs = parseConfigs(bundle.configs);
      if (configs) {
        Object.assign(settings, configs);
        if (configs.theme) theme.value = configs.theme;
        result.applied.push("App settings");
      } else {
        result.errors.push("App settings in the bundle are malformed.");
      }
    }
  }

  if (options.widgets) {
    if (bundle.widgets === null || typeof bundle.widgets.toml !== "string") {
      result.skipped.push("Widget layout (not in file)");
    } else if (locked.value) {
      result.skipped.push("Widget layout (locked in customer build)");
    } else if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      if (await importWidgetToml(bundle.widgets.toml)) {
        result.applied.push("Widget layout");
      } else {
        result.errors.push("Widget layout was rejected; the last good layout is still active.");
      }
    } else {
      result.skipped.push("Widget layout (desktop app only)");
    }
  }

  addLog(
    "info",
    `Bundle imported: ${result.applied.join(", ") || "nothing"}${
      result.skipped.length ? `; skipped ${result.skipped.join(", ")}` : ""
    }`,
  );
  return result;
}
