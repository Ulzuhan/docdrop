import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetLegacy, legacyMarker, forgetMarker, hasPending, markerFor, readMarker, scopeFor, writeMarker } from "./resume";

const file = new File(["sample"],"demo.txt",{lastModified:2500, type:"text/plain"});
const record = {id:"123456789abc",fragment:"A".repeat(43),confirmed:4,created:Date.now()};
beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem(k: string) {return localStorage[k] ?? null;},
    setItem(k: string, v: string) {localStorage[k]=v;},
    removeItem(k: string) {delete localStorage[k];}
  });
});
afterEach(() => {vi.unstubAllGlobals();});

it("separates account, invitation, encryption and link constraints",async () => {
  const one = await scopeFor("user:alex");
  const two = await scopeFor("guest:example");
  const key = markerFor(one,file,true,24,0);
  writeMarker(key,record);
  expect(key).not.toContain("alex");
  expect(readMarker(key,true)).toEqual(record);
  expect(await hasPending("user:alex")).toBe(true);
  expect(await hasPending("guest:example")).toBe(false);
  for (const other of [markerFor(two,file,true,24,0),markerFor(one,file,false,24,0),
    markerFor(one,file,true,6,0),markerFor(one,file,true,24,1)]) expect(readMarker(other)).toBeUndefined();
});
it("never uses another upload's key or drops a newer pointer",() => {
  writeMarker("entry",record);
  expect(readMarker("entry",false)).toBeUndefined();
  forgetMarker("entry","abc123456789");
  expect(readMarker("entry",true)).toEqual(record);
  writeMarker("entry",{...record,fragment:undefined});
  expect(readMarker("entry",true)).toBeUndefined();
  forgetMarker("entry",record.id);
  expect(readMarker("entry")).toBeUndefined();
});
it("handles corrupted, expired and unavailable storage",() => {
  localStorage.setItem("entry","{");
  expect(readMarker("entry")).toBeUndefined();
  writeMarker("entry",{...record,created:Date.now()-86401000});
  expect(readMarker("entry")).toBeUndefined();
  expect(localStorage.getItem("entry")).toBeNull();
  vi.stubGlobal("localStorage",undefined);
  expect(() => writeMarker("entry",record)).not.toThrow();
  expect(readMarker("entry")).toBeUndefined();
});

it("keeps v3.3.2 entries until the matching file and encryption key finish", () => {
  const upload = "docdrop:upload:demo.txt:6:2500";
  const key = "docdrop:e2ee:pendiente:demo.txt:6:2500";
  localStorage.setItem(upload, record.id);
  expect(legacyMarker(file,true)).toBeUndefined();
  expect(legacyMarker(file,false)?.id).toBe(record.id);
  localStorage.setItem(key,record.fragment);
  expect(legacyMarker(file,false)).toBeUndefined();
  expect(legacyMarker(file,true)?.fragment).toBe(record.fragment);
  forgetLegacy(file,"010203040506",record.fragment);
  expect(localStorage.getItem(upload)).toBe(record.id);
  forgetLegacy(file,record.id,record.fragment);
  expect(localStorage.getItem(upload)).toBeNull();
  expect(localStorage.getItem(key)).toBeNull();
});
