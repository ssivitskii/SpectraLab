import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LibsScene } from "../components/LibsScene";

beforeEach(() => void vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null));
afterEach(() => vi.unstubAllGlobals());

const current = () => screen.getAllByRole("button").find((button) => button.hasAttribute("aria-current"))?.textContent;

it("goes to the chosen step and counts quick key presses", async () => {
  render(<LibsScene />);
  expect(current()).toContain("1. Импульс");
  await userEvent.click(screen.getByRole("button", { name: /Плазма/ }));
  await vi.waitFor(() => expect(current()).toContain("2. Плазма"));

  await userEvent.keyboard("{ArrowRight}{ArrowRight}");
  await vi.waitFor(() => expect(current()).toContain("4. Элементы"));
  await userEvent.keyboard("{ArrowRight}{ArrowLeft}");
  await vi.waitFor(() => expect(current()).toContain("3. Разложение света"));
});

it("leaves PageDown to the page outside full screen", async () => {
  render(<LibsScene />);
  await userEvent.click(screen.getByRole("button", { name: /Плазма/ }));
  await vi.waitFor(() => expect(current()).toContain("2. Плазма"));
  await userEvent.keyboard("{PageDown}");
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(current()).toContain("2. Плазма");
});

it("shows finished steps without motion when the system asks for it", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const frames = vi.spyOn(window, "requestAnimationFrame");
  render(<LibsScene />);
  expect(current()).toContain("4. Элементы");
  await userEvent.click(screen.getByRole("button", { name: /Импульс/ }));
  expect(current()).toContain("1. Импульс");
  expect(frames).not.toHaveBeenCalled();
});

it("does not restart a step chosen before the scene came into view", async () => {
  let show = () => {};
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) { show = () => callback([{ isIntersecting: true }]); }
    observe() {}
    disconnect() {}
  });
  render(<LibsScene />);
  await userEvent.click(screen.getByRole("button", { name: /Разложение света/ }));
  await vi.waitFor(() => expect(current()).toContain("3. Разложение света"));
  show();
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(current()).toContain("3. Разложение света");
});
