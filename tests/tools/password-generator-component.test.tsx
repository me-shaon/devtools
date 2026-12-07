import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PasswordGenerator } from "@/components/tools/PasswordGenerator";
import { preloadPasswordStrength } from "@/utils/password-strength";

const WAIT = { timeout: 10_000 };

describe("PasswordGenerator strength", () => {
  beforeAll(async () => {
    // The Radix slider measures itself with ResizeObserver, which jsdom lacks.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    // Load the zxcvbn word lists once for the whole file.
    await preloadPasswordStrength();
  }, 30_000);

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("rates a typed common password as very weak", async () => {
    render(<PasswordGenerator />);
    fireEvent.change(screen.getByLabelText("Password to check"), { target: { value: "password" } });
    const meter = await screen.findByRole("meter", { name: "Checked password strength" }, WAIT);
    expect(meter).toHaveAttribute("aria-valuenow", "0");
    expect(meter).toHaveAttribute("aria-valuetext", "Very weak");
    expect(meter).toHaveAttribute("aria-valuemin", "0");
    expect(meter).toHaveAttribute("aria-valuemax", "4");
    expect(screen.getAllByText("Very weak").length).toBeGreaterThan(0);
    expect(screen.getByText("This is a heavily used password.")).toBeInTheDocument();
    expect(screen.getByText("Online attack with rate limit")).toBeInTheDocument();
  });

  it("switches the input type with the show/hide toggle", () => {
    render(<PasswordGenerator />);
    const input = screen.getByLabelText("Password to check");
    expect(input).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(input).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(input).toHaveAttribute("type", "password");
  });

  it("shows a strength label for the generated password", async () => {
    render(<PasswordGenerator />);
    const meter = await screen.findByRole("meter", { name: "Generated password strength" }, WAIT);
    // The default 16-character password with all sets is very strong.
    expect(meter).toHaveAttribute("aria-valuetext", "Very strong");
    expect(screen.getByText(/Offline fast hash:/)).toBeInTheDocument();
  });

  it("shows no checked result while the input is empty", () => {
    render(<PasswordGenerator />);
    expect(screen.queryByRole("meter", { name: "Checked password strength" })).not.toBeInTheDocument();
    expect(screen.getByText("Checked on this device. The password is not saved or sent.")).toBeInTheDocument();
  });

  it("notes when only the first 256 characters are checked", async () => {
    render(<PasswordGenerator />);
    fireEvent.change(screen.getByLabelText("Password to check"), { target: { value: "x".repeat(300) } });
    expect(await screen.findByText("Only the first 256 characters were checked.", {}, WAIT)).toBeInTheDocument();
  });

  it("clears the checked result when the input is emptied", async () => {
    render(<PasswordGenerator />);
    const input = screen.getByLabelText("Password to check");
    fireEvent.change(input, { target: { value: "password" } });
    await screen.findByRole("meter", { name: "Checked password strength" }, WAIT);
    fireEvent.change(input, { target: { value: "" } });
    await waitFor(() =>
      expect(screen.queryByRole("meter", { name: "Checked password strength" })).not.toBeInTheDocument(),
    );
  });
});
