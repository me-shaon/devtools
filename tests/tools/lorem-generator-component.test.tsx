import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LoremGenerator } from "@/components/tools/LoremGenerator";
import { saveFile } from "@/lib/desktop";
import { svgToPng } from "@/utils/mermaid-render";

vi.mock("@/lib/desktop", () => ({ saveFile: vi.fn(async () => true) }));
vi.mock("@/utils/mermaid-render", () => ({ svgToPng: vi.fn(async () => new Blob(["png"], { type: "image/png" })) }));

const output = () => screen.getByLabelText("Output") as HTMLTextAreaElement;

describe("LoremGenerator", () => {
  it("shows three paragraphs that start with Lorem ipsum on open", async () => {
    render(<LoremGenerator />);
    await waitFor(() => expect(output().value).toMatch(/^Lorem ipsum /));
    expect(output().value.split("\n\n")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /generate lorem/i })).not.toBeInTheDocument();
  });

  it("turns off the Lorem ipsum start", async () => {
    render(<LoremGenerator />);
    fireEvent.click(screen.getByRole("switch", { name: 'Start with "Lorem ipsum"' }));
    await waitFor(() => expect(output().value.startsWith("Lorem ipsum dolor")).toBe(false));
  });

  it("makes unique emails as a JSON array", async () => {
    render(<LoremGenerator />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Emails" }), { button: 0 });
    expect(screen.queryByRole("switch", { name: 'Start with "Lorem ipsum"' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Count"), { target: { value: "4" } });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "JSON array" }), { button: 0 });

    await waitFor(() => {
      const emails = JSON.parse(output().value) as string[];
      expect(emails).toHaveLength(4);
      expect(new Set(emails).size).toBe(4);
      for (const email of emails) expect(email).toMatch(/@example\.(com|org|net)$/);
    });
    expect(screen.getByText("4 emails")).toBeInTheDocument();
  });

  it("regenerates names one per line", async () => {
    render(<LoremGenerator />);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Names" }), { button: 0 });
    await waitFor(() => expect(output().value.split("\n")).toHaveLength(10));
    const first = output().value;
    fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    await waitFor(() => expect(output().value).not.toBe(first));
  });

  describe("Image mode", () => {
    beforeEach(() => {
      vi.mocked(saveFile).mockClear();
      vi.mocked(svgToPng).mockClear();
    });

    const openImage = () => {
      render(<LoremGenerator />);
      fireEvent.click(screen.getByRole("button", { name: "Image" }));
    };
    const svgCode = () => (screen.getByLabelText("SVG") as HTMLTextAreaElement).value;

    it("opens in Text mode", () => {
      render(<LoremGenerator />);
      expect(screen.getByRole("button", { name: "Text" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
    });

    it("shows a local SVG preview", () => {
      openImage();
      expect(screen.queryByRole("tab", { name: "Paragraphs" })).not.toBeInTheDocument();
      const preview = screen.getByRole("img");
      expect(preview.getAttribute("src")).toMatch(/^data:image\/svg\+xml,/);
      expect(svgCode()).toContain(">1200 × 630</text>");
      expect((screen.getByLabelText("Data URI") as HTMLTextAreaElement).value).toBe(preview.getAttribute("src"));
    });

    it("changes the size, the colors, and the text", () => {
      openImage();
      fireEvent.change(screen.getByLabelText("Width"), { target: { value: "400" } });
      fireEvent.change(screen.getByLabelText("Background"), { target: { value: "navy" } });
      fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Hero <img>" } });
      expect(svgCode()).toContain('width="400"');
      expect(svgCode()).toContain('fill="#000080"');
      expect(svgCode()).toContain("Hero &lt;img&gt;");
      fireEvent.click(screen.getByRole("button", { name: "150 × 150 Avatar" }));
      expect(svgCode()).toContain('viewBox="0 0 150 150"');
    });

    it("keeps both modes when you switch between them", () => {
      openImage();
      fireEvent.change(screen.getByLabelText("Width"), { target: { value: "320" } });
      fireEvent.click(screen.getByRole("button", { name: "Text" }));
      const text = output().value;
      fireEvent.click(screen.getByRole("button", { name: "Image" }));
      expect(svgCode()).toContain('width="320"');
      fireEvent.click(screen.getByRole("button", { name: "Text" }));
      expect(output().value).toBe(text);
    });

    it("shows one error and no stale image for an invalid color", () => {
      openImage();
      fireEvent.change(screen.getByLabelText("Text color"), { target: { value: "#12" } });
      expect(screen.getByRole("alert")).toHaveTextContent("The text color is not a valid color.");
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Download PNG" })).toBeDisabled();
    });

    it("rejects a width above 4000", () => {
      openImage();
      fireEvent.change(screen.getByLabelText("Width"), { target: { value: "5000" } });
      expect(screen.getByRole("alert")).toHaveTextContent("1 to 4000");
      fireEvent.blur(screen.getByLabelText("Width"));
      expect(svgCode()).toContain('width="4000"');
    });

    it("downloads SVG and PNG files", async () => {
      openImage();
      fireEvent.click(screen.getByRole("button", { name: "Download SVG" }));
      await waitFor(() => expect(saveFile).toHaveBeenCalledWith(expect.any(Blob), "placeholder-1200x630.svg"));
      fireEvent.click(screen.getByRole("button", { name: "Download PNG" }));
      await waitFor(() => expect(saveFile).toHaveBeenCalledWith(expect.any(Blob), "placeholder-1200x630.png"));
      expect(svgToPng).toHaveBeenCalledWith(expect.objectContaining({ width: 1200, height: 630 }), 1, "#e2e8f0");
    });

    it("shows an error when the PNG fails", async () => {
      vi.mocked(svgToPng).mockRejectedValueOnce(new Error("no canvas"));
      openImage();
      fireEvent.click(screen.getByRole("button", { name: "Download PNG" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not make the PNG file.");
    });
  });
});
