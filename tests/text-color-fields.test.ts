// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { TextColorPicker } from "../src/renderer/editor/panels/TextColorPicker";

let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ""; });

function mount(color = "#ff0000", opacity = 80) {
  const onColorChange = vi.fn();
  const onOpacityChange = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(TextColorPicker, { color, opacity, onColorChange, onOpacityChange })));
  const field = (label: string) => host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  return { onColorChange, onOpacityChange, field };
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => { setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}

function key(input: HTMLInputElement, keyName: string, shiftKey = false) {
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: keyName, shiftKey, bubbles: true })); });
}

it("applies a typed hue on Enter, clamped to its range", () => {
  const { field, onColorChange } = mount();
  type(field("Hue"), "120");
  key(field("Hue"), "Enter");
  expect(onColorChange).toHaveBeenLastCalledWith("#00ff00");
  type(field("Brightness"), "400");
  key(field("Brightness"), "Enter");
  expect(onColorChange).toHaveBeenCalledTimes(1);
});

it("steps opacity with the arrow keys, by 10 with Shift", () => {
  const { field, onOpacityChange } = mount();
  key(field("Opacity"), "ArrowUp");
  expect(onOpacityChange).toHaveBeenLastCalledWith(81);
  key(field("Opacity"), "ArrowDown", true);
  expect(onOpacityChange).toHaveBeenLastCalledWith(70);
});
