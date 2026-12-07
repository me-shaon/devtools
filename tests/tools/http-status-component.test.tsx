import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HttpStatus } from "@/components/tools/HttpStatus";

const search = (value: string) => fireEvent.change(screen.getByLabelText("Search status codes"), { target: { value } });
const list = () => screen.getByRole("list", { name: "Status codes" });
const rowCodes = () => within(list()).getAllByRole("button").map((row) => Number(row.textContent?.slice(0, 3)));
const heading = () => screen.getByRole("heading", { level: 2 });

describe("HttpStatus", () => {
  it("lists all codes and shows the first one on open", () => {
    render(<HttpStatus />);
    expect(screen.getByLabelText("Search status codes")).toHaveFocus();
    expect(rowCodes()[0]).toBe(100);
    expect(heading()).toHaveTextContent("100 Continue");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("filters by a typed code and shows its details", () => {
    render(<HttpStatus />);
    search("404");
    expect(rowCodes()).toEqual([404]);
    expect(heading()).toHaveTextContent("404 Not Found");
    expect(screen.getByText("RFC 9110 §15.5.5")).toBeInTheDocument();
    expect(screen.getByText("Cacheable by default")).toBeInTheDocument();
  });

  it("shows only server errors when the 5xx chip is on", () => {
    render(<HttpStatus />);
    const chip = screen.getByRole("button", { name: "5xx" });
    fireEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    const shown = rowCodes();
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((code) => code >= 500)).toBe(true);
  });

  it("moves the selection with the arrow keys", () => {
    render(<HttpStatus />);
    search("40");
    const first = within(list()).getByRole("button", { name: /^400/ });
    fireEvent.click(first);
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(heading()).toHaveTextContent("401 Unauthorized");
    expect(within(list()).getByRole("button", { name: /^401/ })).toHaveFocus();
    fireEvent.keyDown(within(list()).getByRole("button", { name: /^401/ }), { key: "ArrowUp" });
    expect(heading()).toHaveTextContent("400 Bad Request");
  });

  it("hides unofficial codes and shows the vendor for them", () => {
    render(<HttpStatus />);
    search("cloudflare");
    expect(rowCodes()).toContain(520);
    expect(within(screen.getByRole("article")).getByText("Cloudflare")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Show unofficial codes"));
    expect(screen.getByText("No matching codes")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Status codes" })).not.toBeInTheDocument();
  });
});
