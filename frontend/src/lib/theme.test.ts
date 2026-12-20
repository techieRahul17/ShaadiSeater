import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { setTheme, startTheme, useTheme } from "./theme";

it("starts light, switches, and remembers the choice", () => {
  startTheme();
  expect(document.documentElement.dataset.theme).toBe("light");
  const { result } = renderHook(useTheme);
  act(() => setTheme("dark"));
  expect(result.current).toBe("dark");
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(localStorage.getItem("shaadi-seating.theme")).toBe("dark");
  act(() => setTheme("light"));
  expect(result.current).toBe("light");
});
