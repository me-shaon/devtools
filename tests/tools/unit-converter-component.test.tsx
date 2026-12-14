import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { UnitConverter } from "@/components/tools/UnitConverter";

beforeAll(() => {
  // The Radix select uses pointer capture and scrollIntoView, which jsdom lacks.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

function openCoordinates() {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Category" }), { key: "Enter" });
  fireEvent.click(screen.getByRole("option", { name: "Coordinates" }));
}

describe("UnitConverter", () => {
  it("opens on length with meters to kilometers", () => {
    render(<UnitConverter />);
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveTextContent("Length");
    expect(screen.getByLabelText("Result")).toHaveValue("0.001");
  });

  it("converts coordinates to every format and a geohash", () => {
    render(<UnitConverter />);
    openCoordinates();
    expect(screen.getByText("Enter decimal degrees, DMS, DDM or a geohash.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Latitude and longitude"), { target: { value: "57.64911, 10.40744" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Geohash precision" }), { target: { value: "11" } });

    // https://en.wikipedia.org/wiki/Geohash example.
    expect(screen.getByTestId("coordinate-Geohash")).toHaveTextContent("u4pruydqqvj");
    expect(screen.getByTestId("coordinate-Decimal")).toHaveTextContent("57.64911, 10.40744");
    expect(screen.getByTestId("coordinate-DMS")).toHaveTextContent(`57°38'56.8"N 10°24'26.8"E`);
    expect(screen.getByTestId("coordinate-DDM")).toHaveTextContent(`57°38.947'N 10°24.446'E`);
    expect(screen.getByRole("button", { name: "Copy Geohash" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps a pasted geohash at its own length", () => {
    render(<UnitConverter />);
    openCoordinates();
    fireEvent.change(screen.getByLabelText("Latitude and longitude"), { target: { value: "ezs42" } });
    expect(screen.getByRole("combobox", { name: "Geohash precision" })).toHaveValue("5");
    expect(screen.getByTestId("coordinate-Geohash")).toHaveTextContent("ezs42");
    expect(screen.getByTestId("coordinate-Decimal")).toHaveTextContent("42.60498, -5.603027");
  });

  it("shows one alert and no rows for invalid input", () => {
    render(<UnitConverter />);
    openCoordinates();
    fireEvent.change(screen.getByLabelText("Latitude and longitude"), { target: { value: "91, 0" } });
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Latitude must be between -90 and 90.");
    expect(screen.queryByTestId("coordinate-Decimal")).not.toBeInTheDocument();
  });
});
