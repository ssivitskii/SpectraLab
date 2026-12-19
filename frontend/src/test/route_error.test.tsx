import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { App } from "../App";
import { capability } from "./fixtures";

// A section that crashes while rendering, like Compare did when the API lacked a field.
vi.mock("../pages/Compare", () => ({
  Compare: () => {
    throw new TypeError("Cannot read properties of undefined (reading 'length')");
  },
}));
vi.mock("../pages/Analysis", () => ({ Analysis: () => <h1>Анализ спектра работает</h1> }));
// These pages embed reports from outside the test server's allowed files.
vi.mock("../pages/Methods", () => ({ Methods: () => null }));
vi.mock("../pages/Stress", () => ({ Stress: () => null }));

vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });

describe("section render errors", () => {
  it("keep the shell usable and explain the failure instead of a blank page", async () => {
    vi.spyOn(api, "capabilities").mockResolvedValue(capability);
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/compare"]}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Раздел не удалось показать");
    expect(alert).toHaveTextContent("reading 'length'");
    await userEvent.click(screen.getByRole("link", { name: "Перейти к анализу спектра" }));
    expect(await screen.findByRole("heading", { name: "Анализ спектра работает" })).toBeInTheDocument();
  });
});
