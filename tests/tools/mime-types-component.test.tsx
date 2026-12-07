import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MimeTypes } from "@/components/tools/MimeTypes";

const search = (value: string) => fireEvent.change(screen.getByLabelText("Search MIME types"), { target: { value } });
const list = () => screen.getByRole("list", { name: "MIME types" });
const heading = () => screen.getByRole("heading", { level: 2 });
const openFile = (file: File) => fireEvent.change(screen.getByLabelText("File to check"), { target: { files: [file] } });

describe("MimeTypes", () => {
  it("lists types and shows the first one on open", () => {
    render(<MimeTypes />);
    expect(screen.getByLabelText("Search MIME types")).toHaveFocus();
    // Role queries over hundreds of rows are slow in jsdom, so read the DOM directly.
    const rows = list().querySelectorAll("button");
    expect(rows.length).toBeGreaterThan(10);
    expect(rows[0]).toHaveTextContent(/^text\/html/);
    const headings = Array.from(list().querySelectorAll("h3, h4, [role=heading]"), (h) => h.textContent);
    expect(headings).toEqual(expect.arrayContaining(["Common", "All types"]));
    expect(heading()).toHaveTextContent("text/html");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the type for a typed extension", () => {
    render(<MimeTypes />);
    search("svg");
    expect(heading()).toHaveTextContent("image/svg+xml");
    expect(screen.getByText("Content-Type: image/svg+xml")).toBeInTheDocument();
    expect(within(screen.getByRole("article")).getByText("svg, svgz")).toBeInTheDocument();
  });

  it("selects another row on click", () => {
    render(<MimeTypes />);
    search("js");
    const row = Array.from(list().querySelectorAll("button")).find((b) => b.textContent?.startsWith("application/javascript"));
    fireEvent.click(row!);
    expect(heading()).toHaveTextContent("application/javascript");
  });

  it("shows an empty state when nothing matches", () => {
    render(<MimeTypes />);
    search("zzzz-nothing");
    expect(screen.getByText("No matching types")).toBeInTheDocument();
  });

  it("warns when the content of a file does not fit its extension", async () => {
    render(<MimeTypes />);
    openFile(new File(["%PDF-1.7\n%âãÏÓ\n"], "a.png", { type: "image/png" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The extension says image/png but the content looks like application/pdf");
    const file = screen.getByRole("region", { name: "File" });
    expect(within(file).getByText("a.png")).toBeInTheDocument();
    expect(within(file).getByText("application/pdf")).toBeInTheDocument();
  });

  it("shows no warning when a file fits its extension", async () => {
    render(<MimeTypes />);
    openFile(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "b.png"));
    await waitFor(() => expect(screen.getByRole("region", { name: "File" })).toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear file" }));
    expect(screen.queryByRole("region", { name: "File" })).not.toBeInTheDocument();
  });
});
