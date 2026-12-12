import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NewProjectButton } from "../src/renderer/home/NewProjectButton";

describe("NewProjectButton", () => {
  it("renders a flat red primary action with an accessible name", () => {
    const html = renderToStaticMarkup(createElement(NewProjectButton, {
      disabled: false,
      onClick: () => undefined
    }));

    expect(html).toContain('aria-label="New Project"');
    expect(html).toContain("data-new-project-button");
    expect(html).toContain("primary-action-button");
    expect(html).not.toContain("new-project-bubble");
    expect(html).not.toContain("shadow-");
    expect(html).not.toContain("border-pink");
    expect(html).toContain("New Project");
  });

  it("preserves the disabled state", () => {
    const html = renderToStaticMarkup(createElement(NewProjectButton, {
      disabled: true,
      onClick: () => undefined
    }));
    expect(html).toContain('disabled=""');
  });
});
