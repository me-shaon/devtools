import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HashGenerator } from "@/components/tools/HashGenerator";

describe("HashGenerator", () => {
  it("generates hashes after the input changes", async () => {
    render(<HashGenerator />);

    fireEvent.change(screen.getByPlaceholderText("Enter text to generate hashes..."), {
      target: { value: "hello" },
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText("SHA-256 hash will appear here...")).toHaveValue(
        "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
      );
    });

    expect(screen.getByPlaceholderText("SHA-1 hash will appear here...")).toHaveValue(
      "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d"
    );
    expect(screen.getByPlaceholderText("SHA-3-256 hash will appear here...")).toHaveValue(
      "3338be694f50c5f338814986cdf0686453a888b84f424d792af4b9202398f392"
    );
    expect(screen.getByPlaceholderText("Keccak-256 hash will appear here...")).toHaveValue(
      "1c8aff950685c2ed4bc3174f3472287b56d9517b9c948127319a09a7a36deac8"
    );
    expect(screen.getByPlaceholderText("SHA-384 hash will appear here...")).toHaveValue(
      "59e1748777448c69de6b800d7a33bbfb9ff1b463e44354c3553bcdb9c666fa90125a3c79f90397bdf5f6a13de828684f"
    );
  });

  it("shows HMAC output when a key is set", async () => {
    render(<HashGenerator />);

    fireEvent.change(screen.getByPlaceholderText("Enter text to generate hashes..."), {
      target: { value: "what do ya want for nothing?" },
    });
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.change(screen.getByPlaceholderText("Enter secret key..."), {
      target: { value: "Jefe" },
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText("HMAC-SHA256 will appear here...")).toHaveValue(
        "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
      );
    });
  });

  it("hashes a selected file and shows its name and size", async () => {
    render(<HashGenerator />);

    fireEvent.mouseDown(screen.getByRole("tab", { name: "File" }));
    const file = new File(["hello"], "greeting.txt", { type: "text/plain" });
    await waitFor(() => expect(document.querySelector('input[type="file"]')).not.toBeNull());
    fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(screen.getByPlaceholderText("SHA-256 hash will appear here...")).toHaveValue(
        "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
      );
    });
    expect(screen.getByTestId("hash-file-name")).toHaveTextContent("greeting.txt");
    expect(screen.getByText("5 B")).toBeInTheDocument();
  });

  it("identifies a pasted MD5 hash", async () => {
    render(<HashGenerator />);

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Identify" }));
    expect(await screen.findByText("Paste a hash")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();

    fireEvent.change(screen.getByLabelText("Hash"), { target: { value: "5f4dcc3b5aa765d61d8327deb882cf99" } });

    const table = await screen.findByRole("table", { name: "Possible algorithms" });
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("MD5");
    expect(rows[1]).toHaveTextContent("Raw-MD5");
    expect(rows[2]).toHaveTextContent("NTLM");
    expect(within(rows[1]).getByText("Medium")).toBeInTheDocument();
    expect(within(rows[3]).getByText("Low")).toBeInTheDocument();
    expect(screen.getByText("4 matches")).toBeInTheDocument();
  });

  it("hides the confidence pill when all matches have the same confidence", async () => {
    render(<HashGenerator />);

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Identify" }));
    fireEvent.change(await screen.findByLabelText("Hash"), {
      target: { value: "$2b$10$hd0lmWE5ZIAxxAPqFmax3OkT3fnLr5VJxSjXWmRkRMCdNcylTILsK" },
    });

    const table = await screen.findByRole("table", { name: "Possible algorithms" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent(/^bcrypt3200bcrypt$/);
    expect(within(table).queryByText("High")).toBeNull();
  });

  it("shows a plain message when nothing matches", async () => {
    render(<HashGenerator />);

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Identify" }));
    fireEvent.change(await screen.findByLabelText("Hash"), { target: { value: "hello" } });

    expect(await screen.findByText("No known format")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
