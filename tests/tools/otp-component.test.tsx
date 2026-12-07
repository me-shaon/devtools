import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OtpGenerator } from "@/components/tools/OtpGenerator";

// ASCII "12345678901234567890", the RFC test key.
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const currentCode = () => screen.getByRole("status", { name: "Current code" });

describe("OtpGenerator", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(59_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the RFC 6238 code and moves to the next step when the clock ticks", async () => {
    render(<OtpGenerator />);
    change("Secret", RFC_SECRET);
    change("Digits", "8");
    await waitFor(() => expect(currentCode()).toHaveTextContent("94287082"));
    expect(screen.getByRole("progressbar", { name: "Seconds left" })).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByText("TOTP · SHA1 · 30 s")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    // The previous "next" code shows at once, so the code never blanks at a rollover.
    expect(currentCode()).toHaveTextContent("37359152");
    await waitFor(() => expect(screen.getByText(/s left/)).toHaveTextContent(/Next \d{8}$/));
  });

  it("fills the fields from a pasted otpauth URI", async () => {
    render(<OtpGenerator />);
    change("Secret", "otpauth://totp/ACME:alice@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME&digits=8&algorithm=SHA256&period=60");
    expect(screen.getByLabelText<HTMLSelectElement>("Digits").value).toBe("8");
    expect(screen.getByLabelText<HTMLSelectElement>("Algorithm").value).toBe("SHA256");
    expect(screen.getByLabelText<HTMLInputElement>("Period").value).toBe("60");
    expect(screen.getByLabelText<HTMLInputElement>("Issuer").value).toBe("ACME");
    expect(screen.getByLabelText<HTMLInputElement>("Account").value).toBe("alice@example.com");
    await waitFor(() => expect(currentCode()).toHaveTextContent(/^\d{8}$/));
    expect(screen.getByRole("img", { name: "QR code for the otpauth URI" })).toBeInTheDocument();
  });

  it("shows one alert and no code for an invalid secret", async () => {
    render(<OtpGenerator />);
    change("Secret", "1!");
    expect(await screen.findAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByRole("status", { name: "Current code" })).not.toBeInTheDocument();
  });

  it("checks a code against the current step", async () => {
    render(<OtpGenerator />);
    change("Secret", RFC_SECRET);
    change("Digits", "8");
    await waitFor(() => expect(currentCode()).toHaveTextContent("94287082"));
    change("Check a code", "94287082");
    expect(await screen.findByText("Matches the current code")).toBeInTheDocument();
    change("Check a code", "84755224");
    expect(await screen.findByText("Matches 1 step earlier")).toBeInTheDocument();
    change("Check a code", "00000000");
    expect(await screen.findByText("No match in ±1 step")).toBeInTheDocument();
  });

  it("switches to HOTP and uses the counter", async () => {
    render(<OtpGenerator />);
    change("Secret", RFC_SECRET);
    change("Type", "hotp");
    expect(screen.queryByLabelText("Period")).not.toBeInTheDocument();
    await waitFor(() => expect(currentCode()).toHaveTextContent("755224"));
    change("Counter", "9");
    await waitFor(() => expect(currentCode()).toHaveTextContent("520489"));
  });

  it("makes a new secret", async () => {
    render(<OtpGenerator />);
    fireEvent.click(screen.getByRole("button", { name: "New secret" }));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Secret").value).toMatch(/^[A-Z2-7]{32}$/);
    await waitFor(() => expect(currentCode()).toHaveTextContent(/^\d{6}$/));
  });

  it("clears the clock interval on unmount", () => {
    const clear = vi.spyOn(globalThis, "clearInterval");
    const { unmount } = render(<OtpGenerator />);
    unmount();
    expect(clear).toHaveBeenCalled();
  });
});
