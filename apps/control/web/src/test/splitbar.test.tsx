import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SplitBar } from "../components/SplitBar";

describe("SplitBar — renders exactly the current weights", () => {
  it("0% candidate renders no candidate segment at all", () => {
    const { container } = render(<SplitBar controlWeight={100} candidateWeight={0} showLegend />);
    expect(container.querySelector(".seg-candidate")).toBeNull();
    const control = container.querySelector(".seg-control") as HTMLElement;
    expect(control.style.width).toBe("100%");
    expect(container.textContent).toContain("candidate 0%");
  });

  it("0% control renders no control segment", () => {
    const { container } = render(<SplitBar controlWeight={0} candidateWeight={100} />);
    expect(container.querySelector(".seg-control")).toBeNull();
    expect((container.querySelector(".seg-candidate") as HTMLElement).style.width).toBe("100%");
  });

  it("partial weights render both segments at exact percentages", () => {
    const { container } = render(<SplitBar controlWeight={95} candidateWeight={5} />);
    expect((container.querySelector(".seg-control") as HTMLElement).style.width).toBe("95%");
    expect((container.querySelector(".seg-candidate") as HTMLElement).style.width).toBe("5%");
  });

  it("clamps out-of-range weights", () => {
    const { container } = render(<SplitBar controlWeight={0} candidateWeight={140} />);
    expect(container.querySelector(".seg-control")).toBeNull();
    expect((container.querySelector(".seg-candidate") as HTMLElement).style.width).toBe("100%");
  });

  it("exposes the split in the accessible label", () => {
    const { container } = render(<SplitBar controlWeight={75} candidateWeight={25} />);
    expect(container.querySelector(".splitbar")?.getAttribute("aria-label")).toBe(
      "traffic split: control 75%, candidate 25%",
    );
  });
});
