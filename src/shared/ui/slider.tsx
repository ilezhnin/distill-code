import * as React from "react";

import { cn } from "@/shared/lib/cn";
import { getDesignSystemMetadata } from "@/shared/ui/design-system/metadata";

/** How a numeric slider readout is formatted for display and screen readers. */
export type SliderDisplayFormat =
  | "number"
  | "percent"
  | "multiplier"
  | "signed";

const KEYBOARD_COMMIT_DEBOUNCE_MS = 250;
const STEP_MULTIPLIER = 10;

const NAVIGATION_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
]);

function decimalPlaces(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const text = String(value).toLowerCase();
  if (text.includes("e-")) {
    const [, exp] = text.split("e-");
    const parsed = Number.parseInt(exp ?? "0", 10);
    return Number.isFinite(parsed) ? Math.min(parsed, 10) : 0;
  }
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : Math.min(text.length - dot - 1, 10);
}

function normalizeZero(value: number): number {
  return Object.is(value, -0) || value === 0 ? 0 : value;
}

function clampAndRound(
  raw: number,
  min: number,
  max: number,
  step: number,
): number {
  if (!Number.isFinite(raw)) return min;
  const clamped = Math.min(max, Math.max(min, raw));
  const precision = Math.max(decimalPlaces(step), decimalPlaces(min));
  const factor = 10 ** precision;
  return normalizeZero(Math.round(clamped * factor) / factor);
}

function stepValue(
  current: number,
  delta: number,
  min: number,
  max: number,
  step: number,
): number {
  const target = current + delta;
  if (target <= min) return normalizeZero(min);
  if (target >= max) return normalizeZero(max);
  const steps = Math.round((target - min) / step);
  return clampAndRound(min + steps * step, min, max, step);
}

/**
 * Formats a bounded slider value for live mono readouts and `aria-valuetext`.
 */
export function formatSliderValue(
  value: number,
  options: {
    displayFormat?: SliderDisplayFormat;
    unit?: string;
    step?: number;
    locale?: string;
  } = {},
): string {
  const { displayFormat = "number", unit, step, locale } = options;
  const safe = Number.isFinite(value) ? normalizeZero(value) : 0;
  const trimmedUnit = unit?.trim();
  const suffix = trimmedUnit ? ` ${trimmedUnit}` : "";

  if (displayFormat === "percent") {
    const pct = normalizeZero(Math.round(safe * 100));
    return `${pct}%`;
  }

  if (displayFormat === "multiplier") {
    return `${normalizeZero(safe).toFixed(1)}×`;
  }

  const maxFractionDigits =
    step !== undefined && Number.isFinite(step) && step > 0
      ? Math.max(decimalPlaces(step), 0)
      : 4;
  const formatter = new Intl.NumberFormat(locale, {
    maximumFractionDigits: Math.min(maxFractionDigits, 6),
  });

  if (displayFormat === "signed") {
    if (safe === 0) return `0${suffix}`;
    const magnitude = formatter.format(Math.abs(safe));
    const sign = safe > 0 ? "+" : "-";
    return `${sign}${magnitude}${suffix}`;
  }

  return `${formatter.format(safe)}${suffix}`;
}

export interface SliderProps
  extends Omit<
    React.ComponentPropsWithoutRef<"input">,
    "type" | "value" | "defaultValue" | "min" | "max" | "step" | "onChange"
  > {
  value: number;
  min: number;
  max: number;
  step?: number;
  onValueChange?: (value: number) => void;
  onValueCommit?: (value: number) => void;
  /** Optional formatter used to populate `aria-valuetext` when not passed directly. */
  formatValue?: (value: number) => string;
}

/**
 * Tokenized native range slider built on `<input type="range">` with zero
 * external dependencies, exact `10 × step` keyboard stepping (`Shift+Arrow`,
 * `PageUp`/`PageDown`), live `onValueChange`, and deduplicated `onValueCommit`.
 */
const Slider = React.forwardRef<HTMLInputElement, SliderProps>(function Slider(
  {
    className,
    style,
    value,
    min,
    max,
    step = 1,
    disabled = false,
    onValueChange,
    onValueCommit,
    formatValue,
    onKeyDown,
    onKeyUp,
    onPointerDown,
    onPointerUp,
    onPointerCancel,
    onBlur,
    "aria-valuetext": ariaValueText,
    ...props
  },
  ref,
) {
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  const clamped = clampAndRound(value, min, max, safeStep);
  const span = max - min;
  const ratio = span > 0 ? Math.min(1, Math.max(0, (clamped - min) / span)) : 0;
  const percent = `${ratio * 100}%`;

  const dirtyRef = React.useRef(false);
  const latestRef = React.useRef(clamped);
  const pointerActiveRef = React.useRef(false);
  const commitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const onValueCommitRef = React.useRef(onValueCommit);
  onValueCommitRef.current = onValueCommit;

  React.useEffect(() => {
    if (!dirtyRef.current) {
      latestRef.current = clamped;
    }
  }, [clamped]);

  const clearCommitTimer = React.useCallback(() => {
    if (commitTimerRef.current !== null) {
      clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
  }, []);

  React.useEffect(() => clearCommitTimer, [clearCommitTimer]);

  const flushCommit = React.useCallback(() => {
    clearCommitTimer();
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    onValueCommitRef.current?.(latestRef.current);
  }, [clearCommitTimer]);

  const scheduleKeyboardCommit = React.useCallback(() => {
    clearCommitTimer();
    commitTimerRef.current = setTimeout(() => {
      commitTimerRef.current = null;
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      onValueCommitRef.current?.(latestRef.current);
    }, KEYBOARD_COMMIT_DEBOUNCE_MS);
  }, [clearCommitTimer]);

  const applyChange = (next: number) => {
    const resolved = clampAndRound(next, min, max, safeStep);
    if (resolved === latestRef.current && resolved === clamped) return false;
    latestRef.current = resolved;
    dirtyRef.current = true;
    onValueChange?.(resolved);
    return true;
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (disabled) return;
    const parsed = Number(event.target.value);
    if (!Number.isFinite(parsed)) return;
    applyChange(parsed);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || disabled) return;
    if (!NAVIGATION_KEYS.has(event.key)) return;

    const current = dirtyRef.current ? latestRef.current : clamped;
    const largeDelta = safeStep * STEP_MULTIPLIER;
    let next = current;

    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        next = stepValue(
          current,
          event.shiftKey ? largeDelta : safeStep,
          min,
          max,
          safeStep,
        );
        break;
      case "ArrowLeft":
      case "ArrowDown":
        next = stepValue(
          current,
          event.shiftKey ? -largeDelta : -safeStep,
          min,
          max,
          safeStep,
        );
        break;
      case "PageUp":
        next = stepValue(current, largeDelta, min, max, safeStep);
        break;
      case "PageDown":
        next = stepValue(current, -largeDelta, min, max, safeStep);
        break;
      case "Home":
        next = normalizeZero(min);
        break;
      case "End":
        next = normalizeZero(max);
        break;
    }

    event.preventDefault();
    if (applyChange(next)) {
      scheduleKeyboardCommit();
    }
  };

  const handleKeyUp = (event: React.KeyboardEvent<HTMLInputElement>) => {
    onKeyUp?.(event);
    if (NAVIGATION_KEYS.has(event.key) || event.key === "Shift") {
      flushCommit();
    }
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLInputElement>) => {
    onPointerDown?.(event);
    if (disabled) return;
    pointerActiveRef.current = true;
    clearCommitTimer();
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLInputElement>) => {
    if (event.type === "pointerup") {
      onPointerUp?.(event);
    } else {
      onPointerCancel?.(event);
    }
    pointerActiveRef.current = false;
    flushCommit();
  };

  const handleBlur = (event: React.FocusEvent<HTMLInputElement>) => {
    onBlur?.(event);
    pointerActiveRef.current = false;
    flushCommit();
  };

  const computedValueText =
    ariaValueText ?? (formatValue ? formatValue(clamped) : String(clamped));

  return (
    <input
      ref={ref}
      {...getDesignSystemMetadata({
        component: "Slider",
        slot: "slider",
        source: "src/shared/ui/slider.tsx",
        props: { disabled },
        customClassName: typeof className === "string" ? className : undefined,
      })}
      data-slot="slider"
      type="range"
      min={min}
      max={max}
      step={safeStep}
      value={clamped}
      disabled={disabled}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={clamped}
      aria-valuetext={computedValueText}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onBlur={handleBlur}
      style={{
        background: `linear-gradient(to right, var(--primary) 0%, var(--primary) ${percent}, var(--muted) ${percent}, var(--muted) 100%)`,
        ...style,
      }}
      className={cn(
        "h-1.5 w-full cursor-pointer appearance-none rounded-full bg-muted outline-none transition-opacity",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        "aria-invalid:ring-2 aria-invalid:ring-destructive/40",
        "[&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-input [&::-webkit-slider-thumb]:bg-background [&::-webkit-slider-thumb]:shadow-[var(--shadow-mini)] [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-105",
        "[&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:appearance-none [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-input [&::-moz-range-thumb]:bg-background [&::-moz-range-thumb]:shadow-[var(--shadow-mini)] [&::-moz-range-thumb]:transition-transform [&::-moz-range-thumb]:hover:scale-105",
        className,
      )}
      {...props}
    />
  );
});

export interface SliderFieldProps extends Omit<SliderProps, "formatValue"> {
  displayFormat?: SliderDisplayFormat;
  unit?: string;
  locale?: string;
  sliderClassName?: string;
  valueClassName?: string;
}

/**
 * Inline slider paired with a fixed-width `font-mono tabular-nums` live readout
 * for compact settings rows and command form fields.
 */
function SliderField({
  className,
  sliderClassName,
  valueClassName,
  displayFormat = "number",
  unit,
  locale,
  value,
  step,
  disabled,
  "aria-valuetext": ariaValueText,
  ...props
}: SliderFieldProps) {
  const formatted = formatSliderValue(value, {
    displayFormat,
    unit,
    step,
    locale,
  });

  return (
    <div
      data-slot="slider-field"
      className={cn("flex w-52 items-center gap-3", className)}
    >
      <Slider
        className={cn("min-w-32 flex-1", sliderClassName)}
        value={value}
        step={step}
        disabled={disabled}
        aria-valuetext={ariaValueText ?? formatted}
        {...props}
      />
      <span
        data-slot="slider-value"
        aria-hidden="true"
        className={cn(
          "w-14 shrink-0 text-right font-mono text-xs tabular-nums text-foreground",
          disabled && "opacity-50",
          valueClassName,
        )}
      >
        {formatted}
      </span>
    </div>
  );
}

export { Slider, SliderField };
