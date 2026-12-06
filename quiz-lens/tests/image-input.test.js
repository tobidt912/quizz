import test from "node:test";
import assert from "node:assert/strict";
import { imageInput } from "../providers/image-input.js";

const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==";
test("image input keeps the capture bytes and bounds dimensions before any upload",async()=>{
  const actual=await imageInput(png,{imageDimensions:{width:1,height:1}});
  assert.equal(actual.filename,"question.png");
  assert.equal(actual.mimeType,"image/png");
  assert.equal(actual.blob.size,actual.size);
  assert.equal(new Uint8Array(await actual.blob.arrayBuffer())[0],137);
  for(const input of ["data:text/plain;base64,YWJj","data:image/png;base64,YWJj","invalid",png+"!"]) {
    await assert.rejects(imageInput(input,{imageDimensions:{width:1,height:1}}),error=>error.code==="request");
  }
  await assert.rejects(imageInput(png,{imageDimensions:{width:20000,height:20000}}),error=>error.code==="request");
});
