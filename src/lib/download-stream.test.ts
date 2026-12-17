import { afterEach, expect, it, vi } from "vitest";
import { resilientBody, verifiedBlob } from "./download-stream";
afterEach(() => {vi.unstubAllGlobals(); vi.useRealTimers();});
function partial(){
  let first = true;
  return new Response(new ReadableStream({
    pull(c) {
      if (first) { first=false; c.enqueue(new Uint8Array([1,2])); }
      else c.error(new TypeError("network lost"));
    }
  }),{headers:{"Content-Length":"4","Accept-Ranges":"bytes"}});
}
it.each([true,false])("requires the exact continuation range (%s)",async valid=>{
  const request=vi.fn(async()=>new Response(new Uint8Array([3,4]),{
    status:206,headers:{"Content-Length":"2","Content-Range":valid?"bytes 2-3/4":"bytes 0-1/4"}
  }));
  vi.stubGlobal("fetch",request);
  const body=new Response(resilientBody(partial(),"/api/download/test")).arrayBuffer();
  if(valid) expect(new Uint8Array(await body)).toEqual(new Uint8Array([1,2,3,4]));
  else await expect(body).rejects.toThrow();
  expect(request).toHaveBeenCalledWith("/api/download/test",expect.objectContaining({headers:{Range:"bytes=2-"}}));
  expect(request).toHaveBeenCalledTimes(1);
});

it("recovers when the browser has not exposed any of the buffered bytes", async () => {
  const failed = new Response(new ReadableStream({start(c){c.error(new TypeError("connection lost"));}}),
    {headers:{"Content-Length":"2","Accept-Ranges":"bytes"}});
  const request = vi.fn(async () => new Response(new Uint8Array([1,2]), {
    status:206, headers:{"Content-Length":"2","Content-Range":"bytes 0-1/2"}
  }));
  vi.stubGlobal("fetch",request);
  const data = await new Response(resilientBody(failed,"/test")).arrayBuffer();
  expect(new Uint8Array(data)).toEqual(new Uint8Array([1,2]));
  expect(request).toHaveBeenCalledWith("/test",expect.objectContaining({headers:{Range:"bytes=0-"}}));
});

it("assembles verified chunks without flattening a Response in memory", async () => {
  const progress: number[] = [];
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new Uint8Array([0, 1, 2, 0]).subarray(1, 3));
      c.enqueue(new Uint8Array([3]));
      c.close();
    }
  });
  const result = await verifiedBlob(stream, "image/png", n => progress.push(n));
  expect(result.type).toBe("image/png");
  expect(new Uint8Array(await result.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  expect(progress).toEqual([2, 3]);
  expect(stream.locked).toBe(false);
});

it("does not offer a partial file when the final authentication fails", async () => {
  let first = true;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (first) {
        first = false;
        c.enqueue(new Uint8Array([1]));
      } else c.error(new Error("trailing bytes"));
    }
  });
  await expect(verifiedBlob(stream, "image/png", vi.fn())).rejects.toThrow("trailing bytes");
  expect(stream.locked).toBe(false);
});
