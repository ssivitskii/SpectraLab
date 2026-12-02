import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HoldToConfirmButton } from "../components/HoldToConfirmButton";

describe("HoldToConfirmButton", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("confirms only after the pointer is held for the full duration", () => {
    const onConfirm = vi.fn();
    render(<HoldToConfirmButton label="Удалить серию A" onConfirm={onConfirm}>Удалить</HoldToConfirmButton>);
    const button = screen.getByRole("button", { name: /Удалить серию A/ });

    fireEvent.pointerDown(button, { button: 0 });
    act(() => vi.advanceTimersByTime(600));
    fireEvent.pointerUp(button);
    act(() => vi.advanceTimersByTime(2000));
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.pointerDown(button, { button: 0 });
    act(() => vi.advanceTimersByTime(1200));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("a plain pointer click never confirms", () => {
    const onConfirm = vi.fn();
    render(<HoldToConfirmButton label="Удалить серию A" onConfirm={onConfirm}>Удалить</HoldToConfirmButton>);
    const button = screen.getByRole("button", { name: /Удалить серию A/ });
    fireEvent.pointerDown(button, { button: 0 });
    fireEvent.pointerUp(button);
    fireEvent.click(button, { detail: 1 });
    act(() => vi.advanceTimersByTime(3000));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("keyboard activation needs a second press while armed", () => {
    const onConfirm = vi.fn();
    render(<HoldToConfirmButton label="Удалить серию A" onConfirm={onConfirm}>Удалить</HoldToConfirmButton>);
    const button = screen.getByRole("button", { name: /Удалить серию A/ });

    fireEvent.click(button, { detail: 0 });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(button).toHaveAccessibleName(/нажмите ещё раз/);
    fireEvent.click(button, { detail: 0 });
    expect(onConfirm).toHaveBeenCalledOnce();

    fireEvent.click(button, { detail: 0 });
    act(() => vi.advanceTimersByTime(4100));
    fireEvent.click(button, { detail: 0 });
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});
