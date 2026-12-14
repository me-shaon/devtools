import { useState, useEffect, useMemo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { formatResult } from "@/utils/unit-converter";
import { encodeGeohash, formatDdm, formatDecimal, formatDms, parseCoordinates, type LatLon } from "@/utils/coordinates";
import { CopyButton } from "@/components/tools/CopyButton";

interface ConversionUnit {
  name: string;
  symbol: string;
  toBase: (value: number) => number;
  fromBase: (value: number) => number;
}

const conversions: Record<string, { category: string; units: Record<string, ConversionUnit> }> = {
  length: {
    category: "Length",
    units: {
      meter: { name: "Meter", symbol: "m", toBase: (v) => v, fromBase: (v) => v },
      kilometer: { name: "Kilometer", symbol: "km", toBase: (v) => v * 1000, fromBase: (v) => v / 1000 },
      centimeter: { name: "Centimeter", symbol: "cm", toBase: (v) => v / 100, fromBase: (v) => v * 100 },
      millimeter: { name: "Millimeter", symbol: "mm", toBase: (v) => v / 1000, fromBase: (v) => v * 1000 },
      mile: { name: "Mile", symbol: "mi", toBase: (v) => v * 1609.344, fromBase: (v) => v / 1609.344 },
      yard: { name: "Yard", symbol: "yd", toBase: (v) => v * 0.9144, fromBase: (v) => v / 0.9144 },
      foot: { name: "Foot", symbol: "ft", toBase: (v) => v * 0.3048, fromBase: (v) => v / 0.3048 },
      inch: { name: "Inch", symbol: "in", toBase: (v) => v * 0.0254, fromBase: (v) => v / 0.0254 },
    },
  },
  weight: {
    category: "Weight",
    units: {
      kilogram: { name: "Kilogram", symbol: "kg", toBase: (v) => v, fromBase: (v) => v },
      gram: { name: "Gram", symbol: "g", toBase: (v) => v / 1000, fromBase: (v) => v * 1000 },
      milligram: { name: "Milligram", symbol: "mg", toBase: (v) => v / 1000000, fromBase: (v) => v * 1000000 },
      pound: { name: "Pound", symbol: "lb", toBase: (v) => v * 0.453592, fromBase: (v) => v / 0.453592 },
      ounce: { name: "Ounce", symbol: "oz", toBase: (v) => v * 0.0283495, fromBase: (v) => v / 0.0283495 },
    },
  },
  temperature: {
    category: "Temperature",
    units: {
      celsius: { name: "Celsius", symbol: "°C", toBase: (v) => v, fromBase: (v) => v },
      fahrenheit: {
        name: "Fahrenheit",
        symbol: "°F",
        toBase: (v) => (v - 32) * 5 / 9,
        fromBase: (v) => v * 9 / 5 + 32,
      },
      kelvin: { name: "Kelvin", symbol: "K", toBase: (v) => v - 273.15, fromBase: (v) => v + 273.15 },
    },
  },
  data: {
    category: "Data",
    units: {
      byte: { name: "Byte", symbol: "B", toBase: (v) => v, fromBase: (v) => v },
      kilobyte: { name: "Kilobyte", symbol: "KB", toBase: (v) => v * 1024, fromBase: (v) => v / 1024 },
      megabyte: { name: "Megabyte", symbol: "MB", toBase: (v) => v * 1024 * 1024, fromBase: (v) => v / (1024 * 1024) },
      gigabyte: { name: "Gigabyte", symbol: "GB", toBase: (v) => v * 1024 * 1024 * 1024, fromBase: (v) => v / (1024 * 1024 * 1024) },
    },
  },
};

const COORDINATES = "coordinates";
const GEOHASH_PRECISIONS = [5, 6, 7, 8, 9, 10, 11, 12];
const SELECT_CLASS = "h-9 shrink-0 rounded-md border border-input bg-background px-2 pr-7 text-sm text-foreground";
const GEOHASH_INPUT = /^[0-9b-hjkmnp-z]*[b-hjkmnp-z][0-9b-hjkmnp-z]*$/i;

function CoordinateRow({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded bg-muted p-2 font-mono text-sm" data-testid={`coordinate-${label}`}>
          {value}
        </code>
        {children}
        <CopyButton value={value} ariaLabel={`Copy ${label}`} iconOnly />
      </div>
    </div>
  );
}

function CoordinatesPanel() {
  const [input, setInput] = useState("");
  const [precision, setPrecision] = useState(9);

  const parsed = useMemo((): { point: LatLon } | { error: string } | null => {
    if (!input.trim()) return null;
    try {
      return { point: parseCoordinates(input) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, [input]);

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label htmlFor="coordinates-input">Latitude and longitude</Label>
        <Input
          id="coordinates-input"
          value={input}
          onChange={(e) => {
            const next = e.target.value;
            setInput(next);
            // Keep a pasted geohash at its own length, so the output does not add digits.
            const hash = next.trim();
            if (GEOHASH_INPUT.test(hash) && GEOHASH_PRECISIONS.includes(hash.length)) setPrecision(hash.length);
          }}
          placeholder="51.5007, -0.1246"
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
        />
      </div>

      {parsed === null && (
        <div className="p-4 bg-muted rounded-lg text-center">
          <p className="text-sm text-muted-foreground">Enter decimal degrees, DMS, DDM or a geohash.</p>
        </div>
      )}

      {parsed && "error" in parsed && (
        <div className="workspace-notice rounded-md" data-tone="error" role="alert">
          {parsed.error}
        </div>
      )}

      {parsed && "point" in parsed && (
        <div className="space-y-4">
          <CoordinateRow label="Decimal" value={formatDecimal(parsed.point)} />
          <CoordinateRow label="DMS" value={formatDms(parsed.point)} />
          <CoordinateRow label="DDM" value={formatDdm(parsed.point)} />
          <CoordinateRow label="Geohash" value={encodeGeohash(parsed.point, precision)}>
            <select
              className={SELECT_CLASS}
              aria-label="Geohash precision"
              value={precision}
              onChange={(e) => setPrecision(Number(e.target.value))}
            >
              {GEOHASH_PRECISIONS.map((n) => (
                <option key={n} value={n}>
                  {n} characters
                </option>
              ))}
            </select>
          </CoordinateRow>
        </div>
      )}
    </div>
  );
}

export function UnitConverter() {
  const [category, setCategory] = useState<string>("length");
  const [fromUnit, setFromUnit] = useState<string>("meter");
  const [toUnit, setToUnit] = useState<string>("kilometer");
  const [fromValue, setFromValue] = useState<string>("1");
  const [toValue, setToValue] = useState<string>("");

  const currentConversion = conversions[category];

  useEffect(() => {
    if (category === COORDINATES) return;
    const unitKeys = Object.keys(conversions[category].units);
    if (unitKeys.length > 0) {
      const newFrom = unitKeys[0];
      const newTo = unitKeys.length > 1 ? unitKeys[1] : unitKeys[0];

      setFromUnit(newFrom);
      setToUnit(newTo);
    }
  }, [category]);

  useEffect(() => {
    if (category === COORDINATES || !fromValue || isNaN(Number(fromValue))) {
      setToValue("");
      return;
    }

    try {
      const value = parseFloat(fromValue);
      const { units } = conversions[category];
      const from = units[fromUnit];
      const to = units[toUnit];

      if (!from || !to) {
        setToValue("");
        return;
      }

      const baseValue = from.toBase(value);
      const result = to.fromBase(baseValue);

      setToValue(formatResult(result));   
    } catch (err) {
      console.error("Conversion error:", err);
      setToValue("");
    }
  }, [fromValue, fromUnit, toUnit, category]);

  const swapUnits = () => {
    const temp = fromUnit;
    setFromUnit(toUnit);
    setToUnit(temp);
    if (toValue) {
      setFromValue(toValue);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="pt-6 space-y-6">
          <div className="space-y-2">
            <Label htmlFor="unit-category">Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger id="unit-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.values(conversions).map((conv) => (
                  <SelectItem key={conv.category.toLowerCase()} value={conv.category.toLowerCase()}>
                    {conv.category}
                  </SelectItem>
                ))}
                <SelectItem value={COORDINATES}>Coordinates</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {category === COORDINATES ? (
            <CoordinatesPanel />
          ) : (
            <>
              <div className="grid grid-cols-[1fr,auto,1fr] gap-4 items-end">
                <div className="space-y-2">
                  <Label>From</Label>
                  <Select value={fromUnit} onValueChange={setFromUnit}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(currentConversion.units).map(([key, unit]) => (
                        <SelectItem key={key} value={key}>
                          {unit.name} ({unit.symbol})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <Button onClick={swapUnits} variant="outline" size="icon">
                  <ArrowRight className="h-4 w-4" />
                </Button>

                <div className="space-y-2">
                  <Label>To</Label>
                  <Select value={toUnit} onValueChange={setToUnit}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(currentConversion.units).map(([key, unit]) => (
                        <SelectItem key={key} value={key}>
                          {unit.name} ({unit.symbol})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="from-value">Value</Label>
                  <Input
                    id="from-value"
                    type="number"
                    value={fromValue}
                    onChange={(e) => setFromValue(e.target.value)}
                    placeholder="Enter value"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="to-value">Result</Label>
                  <Input
                    id="to-value"
                    value={toValue}
                    readOnly
                    placeholder="Result"
                    className="font-semibold"
                  />
                </div>
              </div>

              <div className="p-4 bg-muted rounded-lg text-center">
                <p className="text-sm text-muted-foreground">
                  {fromValue}
                  {currentConversion.units[fromUnit]?.name && ` ${currentConversion.units[fromUnit].name}`} ={" "}
                  {toValue}
                  {currentConversion.units[toUnit]?.name && ` ${currentConversion.units[toUnit].name}`}
                </p>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}