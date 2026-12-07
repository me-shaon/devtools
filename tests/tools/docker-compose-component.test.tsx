import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/desktop", () => ({ saveFile: vi.fn(() => Promise.resolve(true)) }));

import { DockerCompose } from "@/components/tools/DockerCompose";
import { saveFile } from "@/lib/desktop";

const BASIC = "docker run -d --name web -p 8080:80 -v data:/usr/share/nginx/html --restart unless-stopped nginx:1.27";

const input = () => screen.getByRole("textbox", { name: "docker run" });
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const output = () => document.getElementById("docker-compose-output") as HTMLTextAreaElement | null;

describe("DockerCompose", () => {
  it("shows an empty state on open", () => {
    render(<DockerCompose />);
    expect(screen.getByText("No command yet")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download compose.yaml" })).not.toBeInTheDocument();
  });

  it("converts a docker run command", () => {
    render(<DockerCompose />);
    type(BASIC);
    expect(output()?.value).toContain("services:");
    expect(output()?.value).toContain("  web:");
    expect(screen.queryByRole("list", { name: "Warnings" })).not.toBeInTheDocument();
    expect(screen.getByText("1 service")).toBeInTheDocument();
  });

  it("lists warnings for --rm and unknown flags", () => {
    render(<DockerCompose />);
    type("docker run --rm --foo nginx");
    const warnings = screen.getByRole("list", { name: "Warnings" });
    expect(warnings).toHaveTextContent("--rm");
    expect(warnings).toHaveTextContent("Not converted: --foo");
    expect(output()?.value).toContain("nginx:");
  });

  it("shows one alert and no stale output for input that is not docker run", () => {
    render(<DockerCompose />);
    type(BASIC);
    type("ls -la");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a docker run command.");
    expect(output()).toBeNull();
  });

  it("downloads compose.yaml", async () => {
    render(<DockerCompose />);
    type(BASIC);
    fireEvent.click(screen.getByRole("button", { name: "Download compose.yaml" }));
    await waitFor(() => expect(saveFile).toHaveBeenCalledWith(expect.any(Blob), "compose.yaml"));
  });
});
