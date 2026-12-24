import { act, cleanup, render } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster } from "./sonner";

vi.mock("@/shared/theme/ThemeProvider", () => ({
  useTheme: () => ({ isDark: false }),
}));

let composerTop: number;
let resize: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("innerHeight", 900);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(150);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      return this.matches("[data-composer]")
        ? new DOMRect(0, composerTop, 700, 110)
        : new DOMRect(0, 64, 356, 150);
    },
  );
});

afterEach(() => {
  act(() => {
    toast.dismiss();
    vi.runAllTimers();
  });
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("shows only the newest toasts that fit above the composer", () => {
  composerTop = 703;
  const { container } = render(
    <>
      <div data-composer>
        <div className="chat-composer-shell" />
      </div>
      <Toaster />
    </>,
  );
  act(() => {
    for (const title of ["First", "Second", "Third"]) toast(title);
    vi.advanceTimersByTime(100);
  });
  const visible = () => {
    act(() => resize());
    return [
      ...container.querySelectorAll(
        '[data-sonner-toast][data-visible="true"] [data-title]',
      ),
    ].map((title) => title.textContent);
  };

  expect(visible()).toEqual(["Third", "Second", "First"]);
  composerTop = 443;
  expect(visible()).toEqual(["Third", "Second"]);
  // One toast stays up however little room there is.
  composerTop = 120;
  expect(visible()).toEqual(["Third"]);
  composerTop = 703;
  expect(visible()).toEqual(["Third", "Second", "First"]);
});
