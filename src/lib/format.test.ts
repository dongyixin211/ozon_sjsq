import { describe, expect, it } from "vitest";
import { jobKindText } from "./format";
describe("jobKindText", () => { it("labels multi-variant jobs", () => expect(jobKindText("multi_variant_batch_upload")).toBe("多变体批量上架")); });
