# Widget layout guide

The overview page is driven by a single TOML file. **Plots** are rolling trend
charts and **monitors** are read-only cards fed by inbound telemetry;
**controls** write fields of the device state that is mirrored to the MCU. The
file is presentation and limits only — it never changes the wire protocol.

- Bundled reference layout: [`src-tauri/widgets.toml`](../src-tauri/widgets.toml)
- Schema and validation: [`src-tauri/src/config.rs`](../src-tauri/src/config.rs)
- Wire format: [`src-tauri/src/protocol.rs`](../src-tauri/src/protocol.rs)

## Where the file lives

On first launch the app copies the bundled layout to its config directory:

| OS      | Path                                                              |
| ------- | ----------------------------------------------------------------- |
| Windows | `%APPDATA%\com.iman.tauri-biased\widgets.toml`                    |
| macOS   | `~/Library/Application Support/com.iman.tauri-biased/widgets.toml` |
| Linux   | `~/.config/com.iman.tauri-biased/widgets.toml`                    |

Upgrading the app does **not** overwrite an existing file, so keep your edits
in the config directory rather than in `src-tauri/widgets.toml`.

In **Settings → Layout**:

- **Reload** re-reads the active file.
- **Open file…** selects another `.toml` file and remembers it across restarts.
- **Use app default** returns to the bundled layout.
- **Save a copy…** writes the active layout somewhere else.

Parse and validation errors are listed in the UI; the last good layout stays
active until the file is fixed. A configuration-locked customer build always
uses its embedded layout and ignores any file on the machine (see the main
[README](../README.md#configuration-locked-customer-builds)).

## Minimal layout

```toml
title = "Bench setup"

[[plots]]
id = "bias"
source = "biasVoltage"
label = "Bias voltage"
unit = "V"
digits = 2
history = 90

[[monitors]]
id = "temp"
source = "temp"
label = "Temperature"
unit = "°C"
scale = 1.0
variant = "gauge"
range = { min = 0, max = 100 }
threshold = { low = 5, high = 75 }

[[controls]]
id = "dither_amp"
label = "Dither amplitude"
kind = "range"
target = "ditherAmp"
unit = "V"
range = { min = 0, max = 10, step = 0.01 }
presets = [0, 0.5, 1, 5]
```

Keys are **camelCase** (`biasVoltage`, `ditherAmp`, `inputPower`) and enum
values are **snake_case** (`sparkline`, `segmented`). Unknown keys are rejected,
so a typo fails the load instead of being silently ignored. Plot, monitor and
control ids share one namespace. Empty `[[plots]]` / `[[monitors]]` /
`[[controls]]` sections are allowed.

## Monitors

Monitors read the latest telemetry value. A monitor with no data shows `—` and
a `no data` badge. Monitors never write anything.

### Monitor fields

| Key           | Type    | Default  | Notes                                                        |
| ------------- | ------- | -------- | ------------------------------------------------------------ |
| `id`          | string  | required | Unique among monitors and controls; must not be empty.       |
| `source`      | string  | `id`     | Telemetry field, see the source table.                       |
| `label`       | string  | `id`     | Card title.                                                  |
| `variant`     | string  | `bar`    | `bar`, `gauge`, `sparkline`, `led`, `tile`, `meter`.          |
| `unit`        | string  | `""`     | Display suffix only.                                         |
| `digits`      | integer | `1`      | Decimal places, 0–8.                                         |
| `scale`       | number  | `1.0`    | First display multiplier; finite and non-zero.               |
| `multiply`    | number  | `1.0`    | Second display multiplier; finite and non-zero.              |
| `offset`      | number  | `0.0`    | Value added to the telemetry; must be finite.                |
| `offsetFirst` | boolean | `false`  | Add `offset` before both multipliers instead of after.       |
| `description` | string  | `""`     | Small caption under the value.                               |
| `history`     | integer | `60`     | Samples kept by `sparkline`, 8–600.                          |
| `segments`    | integer | `20`     | Cells drawn by `meter`, 5–40.                                |
| `range`       | table   | none     | `{ min = …, max = … }`, finite `min < max`. `step` is ignored. |
| `threshold`   | table   | none     | `{ low = …, high = … }`, both optional, finite, `low < high`. |

If `source` is omitted it defaults to the monitor `id`; this is handy when the
id is already a source name (`id = "temp"`).

### Telemetry sources

The MCU sends telemetry lines to the reader thread:

```text
TLM seq=12 theta0=12.3 temp=24.5 vbias=3.3 pin=1.2 pout=0.8 ibias=0.4 vsupply=12.1 phase=1.5 lock=1\n
```

| `source`        | Telemetry keys       | Unit | Meaning                         |
| --------------- | -------------------- | ---- | ------------------------------- |
| `theta0`        | `theta0`, `theta`    | °    | Measured Θ₀ angle               |
| `temp`          | `temp`, `temperature`| °C   | Board temperature               |
| `biasVoltage`   | `vbias`, `bias`      | V    | Bias voltage                    |
| `inputPower`    | `pin`, `input`       | W    | Input power                     |
| `outputPower`   | `pout`, `output`     | W    | Output power                    |
| `biasCurrent`   | `ibias`, `current`   | A    | Current through the bias stage  |
| `supplyVoltage` | `vsupply`, `supply`  | V    | Supply rail                     |
| `phaseError`    | `phase`, `perr`      | °    | Residual phase error            |
| `lockStatus`    | `lock`, `locked`     | 0/1  | Loop lock flag                  |

With the `rs` driver, the last four `u16` fields of a telemetry frame are
reserved slots whose meaning is device-specific. `[protocol.telemetrySlots]`
maps them to sources; the default layout uses `theta0 = "rsv0"`,
`biasCurrent = "rsv1"`, `supplyVoltage = "rsv2"` and `phaseError = "rsv3"`.
For example, if your firmware sends θ₀ in the last slot:

```toml
[protocol.telemetrySlots]
theta0 = "rsv3"
biasCurrent = "rsv0"
supplyVoltage = "rsv1"
phaseError = "rsv2"
```

Unknown telemetry keys are ignored. In an editor build, use **Packet Lab →
Inject** to feed a `TLM` line without hardware while designing a layout.

### Monitor variants

| `variant`   | Rendering                                                              |
| ----------- | ---------------------------------------------------------------------- |
| `bar`       | Value, horizontal fill bar, value dot and threshold ticks.             |
| `gauge`     | 270° radial gauge with threshold ticks.                                |
| `sparkline` | Rolling trend chart that keeps the last `history` samples.             |
| `led`       | Large ON/OFF lamp; ON when the value is ≥ 0.5.                         |
| `tile`      | Compact numeric readout with a status badge and limit text.            |
| `meter`     | Segmented level meter with `segments` cells and threshold marks.       |

`range` provides the display scale for `bar`, `gauge` and `meter`; without it
those variants still show the numeric value but draw no fill. `sparkline` uses
`range` as a fixed Y axis and otherwise auto-scales to the samples it has.
`tile`, `led` and the numeric readouts do not need a range.

Thresholds are strict comparisons: a value **below** `low` is `LOW`, a value
**above** `high` is `HIGH`, and a value exactly on a limit is nominal. Alerts
turn the card border amber; they do not change the transmitted data.

`scale`, `multiply` and `offset` form a linear display transform applied before
`digits`, `range` and `threshold`, so those are interpreted in display units.
By default the value is `raw * scale * multiply + offset`. With
`offsetFirst = true` it is `(raw + offset) * scale * multiply`, which is handy
when the offset is in wire units. `scale` and `multiply` must be finite and
non-zero; `offset` may be zero or negative. For example, a source already in
volts with `scale = 1000` displays millivolts; use
`range = { min = 0, max = 5000 }` to match. All three are presentation only:
wire decoding, packet templates and other widgets reading the same source are
unchanged. Keep the defaults for an `led` monitor unless you intend to move its
0.5 ON/OFF threshold.

### Quick calibration recipe

1. Find the raw value: the wire `u16` divided by `[protocol] telemetryScale`
   (100 by default). For frame bytes `22 a8` that is `8872 / 100 = 88.72`.
2. Change the **factor** (`scale` or `multiply`) to move the decimal point or
   change units. Leave the other at `1.0` unless you need two separate factors.
3. Change the **zero point** with `offset`, in display units. Use
   `offsetFirst = true` if your offset is in raw/wire units instead.
4. Set `range` and `threshold` in the final display units, then press
   **Reload** in Settings.

```toml
[[monitors]]
id = "theta0"
source = "theta0"
scale = 1.0
multiply = 1.0
offset = -90.0              # show deviation from 90°: 88.72 -> -1.28
offsetFirst = false
range = { min = -90, max = 90 }
threshold = { low = -80, high = 80 }

[[monitors]]
id = "bias_mv"
source = "biasVoltage"
multiply = 1000.0           # 6.74 V -> 6740 mV
range = { min = 0, max = 10000 }
```

If a calibration trim is specified in wire units, set it *before* scaling:

```toml
[[monitors]]
id = "bias_trimmed"
source = "biasVoltage"
# raw 674, offset -50 wire units, telemetryScale 100 -> 6.24 V
multiply = 1.0
offset = -50.0
offsetFirst = true
```

The `unit`, `digits`, `label` and `description` fields affect display only.
Values outside `range` are clamped for the bar/arc/meter fill but the numeric
readout always shows the real value.

## Plots

Plots are rolling trend charts rendered above the monitor cards. Each plot
samples one telemetry source on every update and keeps the last `history`
values. A plot with no data yet shows a waiting message. Multiple plots can read
the same source with different transforms or Y axes.

### Plot fields

| Key           | Type    | Default  | Notes                                                        |
| ------------- | ------- | -------- | ------------------------------------------------------------ |
| `id`          | string  | required | Unique among plots, monitors and controls; must not be empty. |
| `source`      | string  | `id`     | Telemetry field, see the source table above.                  |
| `label`       | string  | `id`     | Chart title.                                                 |
| `unit`        | string  | `""`     | Display suffix for the current value and axis labels.        |
| `digits`      | integer | `1`      | Decimal places for the current value and axis, 0–8.          |
| `description` | string  | `""`     | Caption under the title (defaults to "Rolling telemetry history" when empty). |
| `scale`       | number  | `1.0`    | First display multiplier; finite and non-zero.               |
| `multiply`    | number  | `1.0`    | Second display multiplier; finite and non-zero.              |
| `offset`      | number  | `0.0`    | Value added to the telemetry; must be finite.                |
| `offsetFirst` | boolean | `false`  | Add `offset` before both multipliers instead of after.       |
| `history`     | integer | `90`     | Samples kept in the trace, 8–600.                            |
| `range`       | table   | none     | `{ min = …, max = … }`, finite `min < max`. Omit to auto-scale. |
| `threshold`   | table   | none     | `{ low = …, high = … }`, dashed reference lines.              |
| `fill`        | boolean | `true`   | Shade the area under the trace.                              |
| `grid`        | boolean | `true`   | Draw horizontal grid lines.                                  |
| `marker`      | boolean | `true`   | Highlight the newest sample with a dot.                      |

Like monitors, a plot's source defaults to its `id`, so `id = "temp"` plots the
`temp` telemetry field without a separate `source`.

The same linear display transform applies to every plotted sample:
`raw * scale * multiply + offset`, or `(raw + offset) * scale * multiply` when
`offsetFirst = true`. `range` and `threshold` are interpreted in the final
display units. This is presentation only: wire decoding, packet templates and
other widgets reading the same source are unchanged.

Without `range`, the Y axis fits the visible samples with a small margin (and a
flat trace gets a ±1 band). With `range`, the axis is fixed, and samples outside
it are clipped to the top or bottom edge. Threshold lines are only drawn when
they fall inside the visible Y range.

```toml
[[plots]]
id = "bias_mv"
label = "Bias voltage (mV)"
source = "biasVoltage"
unit = "mV"
digits = 0
multiply = 1000.0           # volts -> millivolts
offset = -12.5              # remove a known sensor bias
history = 120
range = { min = -100, max = 100 }
threshold = { low = -80, high = 80 }
fill = true
grid = true
marker = true
```

If the trim is in wire units, set `offsetFirst = true` so it is applied before
`scale` and `multiply`.

## Controls

Controls edit the in-memory command snapshot. The app polls the MCU with a
`QUERY` frame every 300 ms, but it does not stream control changes
automatically. Click **Send command** to transmit the current snapshot as a
`STATE` command frame. `sendOnChange = true` makes a control transmit that same
frame automatically whenever its value changes. Numeric values are clamped to
the control range and snapped to `step`; `mode` is also rounded to an integer
and clamped to 0–255.

### Control fields

| Key           | Type    | Default  | Notes                                                         |
| ------------- | ------- | -------- | ------------------------------------------------------------- |
| `id`          | string  | required | Unique among monitors and controls.                            |
| `label`       | string  | `id`     | Widget title.                                                  |
| `kind`        | string  | required | `toggle`, `segmented`, `select`, `range`, `stepper`, `knob`.   |
| `target`      | string  | required | Device state field, see the target table.                      |
| `unit`        | string  | `""`     | Display suffix for numeric controls.                           |
| `description` | string  | `""`     | Small caption under the title.                                 |
| `options`     | array   | `[]`     | `select` only; at least one option.                            |
| `range`       | table   | none     | Required for `range`, `stepper`, `knob`: `{ min, max, step }`. |
| `presets`     | array   | `[]`     | Optional quick-set buttons for `range`, `stepper`, `knob`.     |
| `default`     | bool / string / number | none | Initial control value shipped with this layout.               |
| `sendOnChange`| boolean | `false`  | Send the command snapshot whenever this control changes.       |

A control target may appear **only once** in a layout, so two widgets cannot
fight over the same device field.

`sendOnChange` sends the **full** snapshot, not just the control that changed,
using the same code path as **Send command**. The pending edits are flushed to
the backend first so the frame always contains the new value. Rapid slider
drags and knob turns are coalesced into one frame, and a change that leaves the
value unchanged sends nothing.

### Targets

| `target`      | Type                          | Suitable kinds                    |
| ------------- | ----------------------------- | --------------------------------- |
| `biasEnabled` | boolean                       | `toggle`, `segmented`             |
| `biasPoint`   | `QUAD+`, `QUAD-`, `MAX`, `NULL` | `select`                        |
| `ditherAmp`   | number                        | `range`, `stepper`, `knob`        |
| `ditherFreq`  | number (Hz)                   | `range`, `stepper`, `knob`        |
| `mode`        | integer 0–255                 | `select`, `range`, `stepper`, `knob` |
| `gain`        | number                        | `range`, `stepper`, `knob`        |
| `offset`      | number                        | `range`, `stepper`, `knob`        |

### Control kinds

| `kind`      | UI                                                              |
| ----------- | --------------------------------------------------------------- |
| `toggle`    | Header switch.                                                  |
| `segmented` | Two large OFF / ON buttons.                                     |
| `select`    | Grid of option buttons.                                         |
| `range`     | Slider plus numeric input.                                      |
| `stepper`   | − / + buttons plus numeric input.                               |
| `knob`      | Rotary knob: drag ↕, arrow keys, Home/End; plus presets.        |

**Select options.** `biasPoint` is restricted to `QUAD+`, `QUAD-`, `MAX` and
`NULL`. `mode` options must be strings that parse as integers from 0 to 255,
for example `["0", "1", "2", "3"]`. Other targets cannot use `select`.

**Ranges.** `min` and `max` must be finite with `min < max`; `step` must be
greater than 0 and defaults to `1`. A range is required for numeric kinds and
ignored by the other kinds.

**Presets.** Presets are shown under numeric controls, at most 8 per control.
Every preset must lie inside the control range. For a `mode` control presets
must be integers from 0 to 255. Presets are available on `range`, `stepper` and
`knob` only.

**Defaults.** `default` sets the value a control starts with when the layout is
loaded, including in a configuration-locked customer build. It must be a boolean
for `toggle`/`segmented`, one of `options` for `select`, and a number inside
`range` for `range`/`stepper`/`knob` (an integer 0–255 for `mode`). When omitted,
the built-in fallback for that target is used. User edits are saved locally and
override the layout's defaults across restarts; **Restore widget defaults**
(Control panel ↺ or *Settings*) clears those overrides and reapplies the
embedded defaults.

## Complete example

A valid layout that uses all seven targets and every monitor variant. Copy it
over the file in the config directory, then press **Reload**.

```toml
title = "MCU-04 · Bias stage"

# --- Plots ------------------------------------------------------------------

[[plots]]
id = "bias_voltage"
label = "Bias voltage"
source = "biasVoltage"
unit = "V"
digits = 2
description = "Rolling telemetry history"
history = 90
range = { min = 0, max = 10 }
threshold = { low = 1, high = 9 }

# --- Monitors ---------------------------------------------------------------

[[monitors]]
id = "angle"
label = "Θ₀"
source = "theta0"
unit = "°"
digits = 1
variant = "bar"
description = "Measured angle"
range = { min = -180, max = 180 }
threshold = { low = -90, high = 90 }

[[monitors]]
id = "temp"
label = "Temperature"
source = "temp"
unit = "°C"
digits = 1
variant = "gauge"
description = "Board temperature"
range = { min = 0, max = 100 }
threshold = { low = 5, high = 75 }

[[monitors]]
id = "input_power"
label = "Input power"
source = "inputPower"
unit = "W"
digits = 2
variant = "meter"
description = "Measured at input"
segments = 24
range = { min = 0, max = 100 }
threshold = { high = 90 }

[[monitors]]
id = "output_power"
label = "Output power"
source = "outputPower"
unit = "W"
digits = 2
variant = "sparkline"
description = "Output trend"
history = 120
range = { min = 0, max = 100 }

[[monitors]]
id = "bias_current"
label = "Bias current"
source = "biasCurrent"
unit = "A"
digits = 3
variant = "tile"
description = "Current through the bias stage"
threshold = { high = 0.8 }

[[monitors]]
id = "supply_voltage"
label = "Supply voltage"
source = "supplyVoltage"
unit = "V"
digits = 2
variant = "tile"
description = "Rail feeding the output stage"
threshold = { low = 11, high = 13 }

[[monitors]]
id = "phase_error"
label = "Phase error"
source = "phaseError"
unit = "°"
digits = 2
variant = "gauge"
description = "Residual loop phase error"
range = { min = -10, max = 10 }
threshold = { low = -2, high = 2 }

[[monitors]]
id = "lock"
label = "Loop lock"
source = "lockStatus"
variant = "led"
description = "MCU reports a locked loop"

# --- Controls ---------------------------------------------------------------

[[controls]]
id = "bias_enabled"
label = "Bias output"
kind = "toggle"
target = "biasEnabled"
description = "Master enable for the bias stage"

[[controls]]
id = "bias_point"
label = "Bias point"
kind = "select"
target = "biasPoint"
options = ["QUAD+", "QUAD-", "MAX", "NULL"]
description = "Operating point of the bias loop"

[[controls]]
id = "dither_amp"
label = "Dither amplitude"
kind = "range"
target = "ditherAmp"
unit = "V"
range = { min = 0, max = 10, step = 0.01 }
presets = [0, 0.5, 1, 5]
description = "Peak-to-peak dither amplitude"

[[controls]]
id = "dither_freq"
label = "Dither frequency"
kind = "stepper"
target = "ditherFreq"
unit = "Hz"
range = { min = 1, max = 5000, step = 1 }
presets = [10, 100, 1000, 2500]
description = "Dither tone frequency"

[[controls]]
id = "mode"
label = "Operating mode"
kind = "select"
target = "mode"
options = ["0", "1", "2", "3"]
description = "Mode code passed through to the MCU"

[[controls]]
id = "gain"
label = "Loop gain"
kind = "knob"
target = "gain"
unit = "×"
range = { min = 0, max = 4, step = 0.05 }
presets = [0.5, 1, 2]
description = "Error amplifier gain"

[[controls]]
id = "offset"
label = "Loop offset"
kind = "stepper"
target = "offset"
unit = "V"
range = { min = -5, max = 5, step = 0.1 }
presets = [-1, 0, 1]
default = 0
description = "Fine trim added to the bias setpoint"
```

## Component gallery

The examples below are alternatives, not additions. Replace the corresponding
widget in the complete layout instead of adding a second control for the same
target.

Two ways to switch `biasEnabled` — pick one:

```toml
[[controls]]
id = "bias_switch"
label = "Bias output"
kind = "toggle"
target = "biasEnabled"
```

```toml
[[controls]]
id = "bias_buttons"
label = "Bias output"
kind = "segmented"
target = "biasEnabled"
```

Two ways to drive `mode` — pick one:

```toml
[[controls]]
id = "mode"
label = "Operating mode"
kind = "select"
target = "mode"
options = ["0", "1", "2", "3"]
```

```toml
[[controls]]
id = "mode"
label = "Operating mode"
kind = "stepper"
target = "mode"
range = { min = 0, max = 3, step = 1 }
presets = [0, 1, 2]
```

A rotary frequency control:

```toml
[[controls]]
id = "dither_freq"
label = "Dither frequency"
kind = "knob"
target = "ditherFreq"
unit = "Hz"
range = { min = 1, max = 5000, step = 1 }
presets = [100, 1000, 2500]
```

A threshold alarm monitor:

```toml
[[monitors]]
id = "rail"
label = "Supply rail"
source = "supplyVoltage"
unit = "V"
digits = 2
variant = "bar"
range = { min = 10, max = 14 }
threshold = { low = 11, high = 13 }
```

## Validation rules

Every problem found is reported; the layout is only applied when the list is
empty. A TOML syntax error is reported on its own. The most common rules:

- `id` must be non-empty and unique across plots, monitors and controls.
- Plot and monitor `source` must be one of the nine sources in the table above.
- Control `target` must be one of the seven targets and may be used only once.
- `toggle` and `segmented` only accept `biasEnabled`; `select` only accepts
  `biasPoint` or `mode`; numeric kinds only accept the five numeric targets.
- `select` needs at least one `option`. `biasPoint` options are restricted to
  `QUAD+`, `QUAD-`, `MAX`, `NULL`; `mode` options must be integer strings.
- Numeric kinds need a `range` with finite `min < max` and `step > 0`.
- At most 8 presets, all inside the range; `mode` presets must be integers
  from 0 to 255.
- `default` must match the control kind (boolean, one of `options`, or a number
  inside the range; `mode` defaults are integers 0–255).
- Plot and monitor `digits` 0–8; `history` 8–600 (default 90 for plots, 60 for
  monitors); monitor `segments` 5–40.
- Plot and monitor `scale` and `multiply` must be finite, non-zero numbers
  (default `1.0`); `offset` must be finite (default `0.0`).
- `protocol.telemetrySlots` values must be one of `rsv0`…`rsv3`.
- Plot and monitor ranges need finite `min < max`; thresholds need finite
  values and, when both are present, `low < high`.
- Unknown keys at any level are rejected.

## Troubleshooting

- **“Unknown field”** — check the spelling and case of a key. Keys are
  camelCase; `title` belongs at the top level, not inside a monitor.
- **“Target … is already controlled”** — remove the duplicate control. For
  example, a layout cannot have both a `toggle` and a `segmented` control for
  `biasEnabled`.
- **My edit does nothing** — the app uses the file in its config directory.
  Press **Reload** after editing, and check the Settings page shows the path
  you expect. Upgrades never replace an existing file.
- **Monitor shows `—`** — no telemetry has arrived for that source. In an
  editor build, inject a `TLM` line in Packet Lab or connect the MCU.
- **Sparkline or plot says “waiting for samples”** — samples arrive with
  telemetry; the chart fills as new values come in. For a plot, also check its
  `source` and that telemetry for that field is arriving.
- **Plot trace is flat at the top or bottom** — the fixed `range` may be too
  narrow for the transformed values; widen it or remove it to auto-scale.
- **Bar, gauge or meter has no fill** — add a `range`; the numeric value still
  displays without one.
- **Control changes do not reach the MCU** — by design: controls update the
  pending command snapshot, but the app only polls with `QUERY` frames in the
  background. Click **Send command** to transmit the current snapshot as a
  `STATE` command frame, or set `sendOnChange = true` on that control.
- **Values look wrong by a constant factor** — check the monitor `scale` and
  `multiply`, and the `[protocol] telemetryScale` wire factor; monitor fields
  change display only.
- **Values have the right factor but the wrong zero point** — set `offset`, and
  use `offsetFirst = true` if the offset is in wire units.
- **One `rs` telemetry source stays at zero** — check `[protocol.telemetrySlots]`;
  the firmware may put that value in a different reserved slot (θ₀ defaults to
  `rsv0`).
