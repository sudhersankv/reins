import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Landing from "./Landing";

describe("Landing", () => {
  it("renders the headline and the real answer pair", () => {
    render(<Landing />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("roll itself back");
    expect(screen.getByText("$99 a month")).toBeTruthy();
    expect(screen.getAllByText(/\$24 per seat per month/).length).toBeGreaterThan(0);
  });

  it("shows the measured rollback numbers", () => {
    render(<Landing />);
    for (const v of ["1.00", "0.14", "$0.0031", "$0.00032", "2.04 s", "1.37 s"]) {
      expect(screen.getAllByText(v).length).toBeGreaterThan(0);
    }
    expect(screen.getByText(/99 control · 48 candidate/)).toBeTruthy();
  });

  it("switches to the experiment tab", () => {
    render(<Landing />);
    fireEvent.click(screen.getByRole("tab", { name: "Experiment" }));
    expect(screen.getByText("300")).toBeTruthy();
    expect(screen.getByText("−40%")).toBeTruthy();
    expect(screen.getByText(/Consider rolling out concise/)).toBeTruthy();
  });

  it("links the console in demo mode", () => {
    render(<Landing />);
    const links = screen.getAllByRole("link", { name: /live console/i });
    expect(links.every((a) => a.getAttribute("href") === "#/console?demo=1")).toBe(true);
  });
});
