// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SharedSource } from "../shared-source";

describe("read-only shared source", () => {
  afterEach(cleanup);
  it("lets visitors select files but never executes source HTML", () => {
    const view = render(<SharedSource files={{
      "a.ts": "<script>window.pwned=true</script>", "b.ts": "second file",
    }} />);
    expect(view.container.querySelector("script")).toBeNull();
    expect(screen.getByLabelText("a.ts")).toHaveTextContent("<script>");
    fireEvent.change(screen.getByLabelText("File"), { target: { value: "b.ts" } });
    expect(screen.getByLabelText("b.ts")).toHaveTextContent("second file");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
