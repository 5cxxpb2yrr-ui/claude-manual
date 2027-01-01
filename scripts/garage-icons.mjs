// Rasterize the existing MotorNote amber "MN" startup mark into opaque PNGs.
// No external graphics, fonts, runtime dependency or network access.
import {deflateSync} from "node:zlib";
import {writeFileSync} from "node:fs";
const crc=bytes=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
function chunk(name,data){const tag=Buffer.from(name,"ascii"),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc(Buffer.concat([tag,data])));return Buffer.concat([head,tag,data,tail]);}
const ink=[251,191,36],border=[180,83,9],tile=[44,33,15],background=[15,23,42];
const paths=[[[.25,.64],[.25,.36],[.36,.50],[.47,.36],[.47,.64]],[[.55,.64],[.55,.36],[.75,.64],[.75,.36]]];
function dist(x,y,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)));return Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);}
function rounded(x,y,r){const dx=Math.max(.12+r-x,0,x-(.88-r)),dy=Math.max(.12+r-y,0,y-(.88-r));return Math.hypot(dx,dy)<=r;}
function sample(x,y){if(!rounded(x,y,.17))return background;
 if(!rounded(x,y,.17)||x<.127||x>.873||y<.127||y>.873)return border;
 for(const p of paths)for(let i=1;i<p.length;i++)if(dist(x,y,p[i-1],p[i])<.035)return ink;
 return tile;}
export function garageIcon(size){if(![180,192,512].includes(size))throw Error("Unsupported icon size");const stride=1+3*size,raw=Buffer.alloc(stride*size);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){const rgb=[0,0,0];for(const oy of [.25,.75])for(const ox of [.25,.75]){const v=sample((x+ox)/size,(y+oy)/size);for(let i=0;i<3;i++)rgb[i]+=v[i];}for(let i=0;i<3;i++)raw[y*stride+1+x*3+i]=Math.round(rgb[i]/4);}
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(size,0);ihdr.writeUInt32BE(size,4);ihdr[8]=8;ihdr[9]=2;// opaque RGB
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",deflateSync(raw,{level:9})),chunk("IEND",Buffer.alloc(0))]);}
export function writeGarageIcons(){for(const n of [180,192,512])writeFileSync(new URL("../public/garage-icon-"+n+".png",import.meta.url),garageIcon(n));}
