export async function imageInput(value, deps = {}) {
  if(value===null||value===undefined||value==="") return null;
  const fail=()=>Object.assign(new Error("Ảnh phải là JPEG, PNG, WebP hoặc GIF hợp lệ, tối đa 3 MB và 24 triệu điểm ảnh."),{code:"request"});
  if(typeof value!=="string"||value.length>4*1024*1024+100) throw fail();
  const match=/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/u.exec(value);
  if(!match||match[2].length%4!==0) throw fail();
  let bytes;
  try {bytes=Uint8Array.from(atob(match[2]),character=>character.charCodeAt(0));} catch {throw fail();}
  if(!bytes.length||bytes.byteLength>3*1024*1024) throw fail();
  const mimeType=match[1];
  const ascii=(from,length)=>String.fromCharCode(...bytes.slice(from,from+length));
  const signature=mimeType==="image/jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:
    mimeType==="image/png"?bytes[0]===137&&ascii(1,7)==="PNG\r\n\u001a\n":
    mimeType==="image/webp"?ascii(0,4)==="RIFF"&&ascii(8,4)==="WEBP":/^GIF8[79]a$/u.test(ascii(0,6));
  if(!signature) throw fail();
  const blob=new Blob([bytes],{type:mimeType});
  let width,height;
  if(deps.imageDimensions) ({width,height}=deps.imageDimensions);
  else {
    let bitmap;
    try {bitmap=await createImageBitmap(blob);({width,height}=bitmap);}
    catch {throw fail();}
    finally {bitmap?.close();}
  }
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>20000||height>20000||width*height>24_000_000) throw fail();
  const suffix={ "image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif" }[mimeType];
  return {blob,mimeType,width,height,size:bytes.byteLength,filename:"question."+suffix};
}
