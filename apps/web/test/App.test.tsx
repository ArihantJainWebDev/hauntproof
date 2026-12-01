import { act } from "react";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";

afterEach(() => {
  window.location.hash = "";
});

describe("Hauntproof landing", () => {
  it("renders the investigation identity and local-only promise", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: /find the ghosts that live between your automations/i })).toBeTruthy();
    expect(screen.getByText("Runs entirely in your browser.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /séance/i })).toBeTruthy();
  });

  it("switches to daylight without changing the route", () => {
    render(<App />);
    act(() => screen.getByRole("button", { name: "Daylight theme" }).click());
    expect(document.documentElement.dataset.theme).toBe("daylight");
    expect(window.location.hash).toBe("");
  });
});
