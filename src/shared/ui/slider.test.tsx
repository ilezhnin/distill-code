// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatSliderValue,
  Slider,
  SliderField,
  type SliderDisplayFormat,
} from "./slider";

function ControlledSlider({
  initial = 0.5,
  min = 0,
  max = 1,
  step = 0.05,
  disabled = false,
  displayFormat,
  unit,
  onChange,
  onCommit,
}: {
  initial?: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  displayFormat?: SliderDisplayFormat;
  unit?: string;
  onChange?: (value: number) => void;
  onCommit?: (value: number) => void;
}) {
  const [value, setValue] = useState(initial);
  const handleChange = (next: number) => {
    setValue(next);
    onChange?.(next);
  };
  if (displayFormat) {
    return (
      <SliderField
        aria-label="Level"
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        displayFormat={displayFormat}
        unit={unit}
        onValueChange={handleChange}
        onValueCommit={onCommit}
      />
    );
  }
  return (
    <Slider
      aria-label="Level"
      value={value}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      formatValue={(v) => `${v} units`}
      onValueChange={handleChange}
      onValueCommit={onCommit}
    />
  );
}

describe("formatSliderValue", () => {
  it("formats number, percent, multiplier, and signed values with optional unit", () => {
    expect(formatSliderValue(0.5, { displayFormat: "percent" })).toBe("50%");
    expect(
      formatSliderValue(0.336, { displayFormat: "percent", unit: "dB" }),
    ).toBe("34%");
    expect(formatSliderValue(1, { displayFormat: "multiplier" })).toBe("1.0×");
    expect(
      formatSliderValue(1.25, { displayFormat: "multiplier", unit: "ms" }),
    ).toBe("1.3×");
    expect(
      formatSliderValue(2.5, {
        displayFormat: "signed",
        unit: "dB",
        step: 0.5,
      }),
    ).toBe("+2.5 dB");
    expect(
      formatSliderValue(0, { displayFormat: "signed", unit: "dB", step: 0.5 }),
    ).toBe("0 dB");
    expect(
      formatSliderValue(-0, { displayFormat: "signed", unit: "dB", step: 0.5 }),
    ).toBe("0 dB");
    expect(
      formatSliderValue(-6, { displayFormat: "signed", unit: "dB", step: 0.5 }),
    ).toBe("-6 dB");
    expect(
      formatSliderValue(42, { displayFormat: "number", unit: "ms", step: 1 }),
    ).toBe("42 ms");
    expect(formatSliderValue(42, { displayFormat: "number", step: 1 })).toBe(
      "42",
    );
  });
});

describe("Slider", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("steps by 1x on arrows, 10x on Shift+Arrow and PageUp/PageDown, and clamps at bounds", () => {
    const onChange = vi.fn();
    render(
      <ControlledSlider
        initial={0.5}
        min={0}
        max={1}
        step={0.05}
        onChange={onChange}
      />,
    );
    const slider = screen.getByRole("slider", { name: "Level" });
    expect(slider).toHaveAttribute("aria-valuetext", "0.5 units");

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider).toHaveValue("0.55");
    expect(slider).toHaveAttribute("aria-valuetext", "0.55 units");

    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider).toHaveValue("0.5");

    // 10 * 0.05 = 0.5 -> clamped to max (1)
    fireEvent.keyDown(slider, { key: "ArrowUp", shiftKey: true });
    expect(slider).toHaveValue("1");

    // PageDown by 10 * 0.05 = 0.5 -> 0.5
    fireEvent.keyDown(slider, { key: "PageDown" });
    expect(slider).toHaveValue("0.5");

    // Shift+ArrowDown by 0.5 -> 0
    fireEvent.keyDown(slider, { key: "ArrowDown", shiftKey: true });
    expect(slider).toHaveValue("0");

    // Already at min -> no extra change when stepping down further
    onChange.mockClear();
    fireEvent.keyDown(slider, { key: "PageDown" });
    expect(slider).toHaveValue("0");
    expect(onChange).not.toHaveBeenCalled();

    // End / Home jump to max / min
    fireEvent.keyDown(slider, { key: "End" });
    expect(slider).toHaveValue("1");
    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider).toHaveValue("0");

    // PageUp from 0 -> 0.5
    fireEvent.keyDown(slider, { key: "PageUp" });
    expect(slider).toHaveValue("0.5");
  });

  it("commits once per pointer drag even when pointerUp is followed by blur", () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(
      <ControlledSlider
        initial={0.2}
        min={0}
        max={1}
        step={0.1}
        onChange={onChange}
        onCommit={onCommit}
      />,
    );
    const slider = screen.getByRole("slider", { name: "Level" });

    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: "0.4" } });
    fireEvent.change(slider, { target: { value: "0.7" } });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.pointerUp(slider);
    fireEvent.blur(slider);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(0.7);
  });

  it("deduplicates keyboard commits across debounce and keyUp/blur", () => {
    vi.useFakeTimers();
    const onCommit = vi.fn();
    render(
      <ControlledSlider
        initial={0}
        min={-12}
        max={12}
        step={0.5}
        onCommit={onCommit}
      />,
    );
    const slider = screen.getByRole("slider", { name: "Level" });

    // Rapid repeated keydowns settle after debounce once
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(onCommit).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(1);

    // Subsequent keyUp and blur do not double-commit
    fireEvent.keyUp(slider, { key: "ArrowRight" });
    fireEvent.blur(slider);
    expect(onCommit).toHaveBeenCalledTimes(1);

    // New gesture commits immediately on keyUp without waiting for debounce
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    fireEvent.keyUp(slider, { key: "ArrowLeft" });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit).toHaveBeenLastCalledWith(0.5);
  });

  it("does not commit on blur when unchanged and ignores input while disabled", () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    const { rerender } = render(
      <ControlledSlider
        initial={0.5}
        min={0}
        max={1}
        step={0.1}
        onChange={onChange}
        onCommit={onCommit}
      />,
    );
    const slider = screen.getByRole("slider", { name: "Level" });
    fireEvent.focus(slider);
    fireEvent.blur(slider);
    expect(onCommit).not.toHaveBeenCalled();

    rerender(
      <ControlledSlider
        initial={0.5}
        min={0}
        max={1}
        step={0.1}
        disabled
        onChange={onChange}
        onCommit={onCommit}
      />,
    );
    expect(slider).toBeDisabled();
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    fireEvent.change(slider, { target: { value: "0.8" } });
    fireEvent.pointerUp(slider);
    expect(onChange).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("renders SliderField with mono tabular readout and matching aria-valuetext", () => {
    render(
      <ControlledSlider
        initial={2.5}
        min={-12}
        max={12}
        step={0.5}
        displayFormat="signed"
        unit="dB"
      />,
    );
    const slider = screen.getByRole("slider", { name: "Level" });
    expect(slider).toHaveAttribute("aria-valuetext", "+2.5 dB");
    expect(screen.getByText("+2.5 dB")).toHaveClass(
      "font-mono",
      "tabular-nums",
    );

    fireEvent.keyDown(slider, { key: "PageDown" });
    expect(slider).toHaveAttribute("aria-valuetext", "-2.5 dB");
    expect(screen.getByText("-2.5 dB")).toBeInTheDocument();
  });
});
