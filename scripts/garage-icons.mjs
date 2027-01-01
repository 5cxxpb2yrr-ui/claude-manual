// Approved GarageNote artwork, lossless opaque RGB PNG variants resampled offline.
// The static images are tracked release assets; build verifies rather than redraws.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
export const GARAGE_ICON_SHA256=Object.freeze({"180":"93340fe52b79d4166a6ba25171de8753c349479c80800afb753180f66a58d30e","192":"7937a23cb44633d4287e5bee6024449937e9c412a2f8b31c38fb809cc53d94a3","512":"f56d2fa948d999478c88ed1bf7674b615b29f7c0960fc5e21daa386d7848dee4"});
export function verifyGarageIcon(size,bytes=readFileSync(new URL("../public/garage-icon-"+size+".png",import.meta.url))){
 if(!Object.hasOwn(GARAGE_ICON_SHA256,size)||bytes.length<33||bytes.subarray(0,8).toString("hex")!=="89504e470d0a1a0a"||bytes.readUInt32BE(16)!==size||bytes.readUInt32BE(20)!==size||bytes[24]!==8||bytes[25]!==2||createHash("sha256").update(bytes).digest("hex")!==GARAGE_ICON_SHA256[size])throw Error("Approved GarageNote icon mismatch: "+size);
 // Only ordinary image chunks, no personal metadata.
 let offset=8;while(offset<bytes.length){const length=bytes.readUInt32BE(offset),type=bytes.toString("ascii",offset+4,offset+8);if(!["IHDR","IDAT","IEND"].includes(type)||offset+length+12>bytes.length)throw Error("Unexpected icon metadata or chunk: "+type);offset+=length+12;}
 if(offset!==bytes.length)throw Error("Incomplete icon");
 return bytes;
}
export function verifyGarageIcons(){for(const size of [180,192,512])verifyGarageIcon(size);const alias=readFileSync(new URL("../public/apple-touch-icon.png",import.meta.url));verifyGarageIcon(180,alias);}
