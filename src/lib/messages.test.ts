import { describe, expect, it } from "vitest";
import { messages, type Message } from "./messages";
import { fileKind } from "./file-kind";

const fields = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

describe("DocDrop translations", () => {
  it.each(["es", "fr", "de"] as const)("keeps every variable and label in %s", (locale) => {
    for (const key of Object.keys(messages.en) as Message[]) {
      const translated = messages[locale][key];
      expect(translated.trim(), key).not.toBe("");
      expect(fields(translated), key).toEqual(fields(messages.en[key]));
    }
  });
});

it("uses the local extension for encrypted previews with a neutral MIME type", () => {
  expect(fileKind("application/octet-stream", "Photo.JPG")).toBe("image");
  expect(fileKind("application/octet-stream", "Holiday.mp4")).toBe("video");
  expect(fileKind("application/octet-stream", "Music.mp3")).toBe("audio");
  expect(fileKind("application/octet-stream", "encrypted")).toBe("file");
});
