// Rasterize the MotorNote open-garage/car mark into opaque PNGs.
// No external graphics, fonts, runtime dependency or network access.
import {deflateSync} from "node:zlib";
import {writeFileSync} from "node:fs";
const crc=bytes=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
function chunk(name,data){const tag=Buffer.from(name,"ascii"),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc(Buffer.concat([tag,data])));return Buffer.concat([head,tag,data,tail]);}
const ink=[251,191,36],background=[20,25,32];
function inside(x,y,p){let odd=false;for(let i=0,j=p.length-1;i<p.length;j=i++){const [xi,yi]=p[i],[xj,yj]=p[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)odd=!odd;}return odd;}
const garage=[[.12,.39],[.12,.29],[.5,.12],[.88,.29],[.88,.84],[.8,.84],[.8,.35],[.2,.35],[.2,.84],[.12,.84]];
const car=[[.26,.64],[.32,.60],[.37,.48],[.63,.48],[.68,.60],[.74,.64],[.75,.77],[.25,.77]];
const windshield=[[.37,.59],[.41,.51],[.59,.51],[.63,.59]];
function sample(x,y){
 if(inside(x,y,garage))return ink;
 // The raised sectional garage door remains above the open bay.
 if(x>.22&&x<.78&&y>.375&&y<.40)return ink;
 // Front view of the car: wide roof/windshield, two headlamps and tires.
 if(inside(x,y,car)){
  if(inside(x,y,windshield))return background;
  if(y>.657&&y<.69&&((x>.29&&x<.38)||(x>.62&&x<.71)))return background;
  if(y>.724&&y<.745&&x>.43&&x<.57)return background;
  return ink;
 }
 if(y>.76&&y<.83&&((x>.27&&x<.36)||(x>.64&&x<.73)))return ink;
 return background;
}
export function garageIcon(size){if(![180,192,512].includes(size))throw Error("Unsupported icon size");const stride=1+3*size,raw=Buffer.alloc(stride*size);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){const rgb=[0,0,0];for(const oy of [.25,.75])for(const ox of [.25,.75]){const v=sample((x+ox)/size,(y+oy)/size);for(let i=0;i<3;i++)rgb[i]+=v[i];}for(let i=0;i<3;i++)raw[y*stride+1+x*3+i]=Math.round(rgb[i]/4);}
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(size,0);ihdr.writeUInt32BE(size,4);ihdr[8]=8;ihdr[9]=2;// opaque RGB
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",deflateSync(raw,{level:9})),chunk("IEND",Buffer.alloc(0))]);}
export function writeGarageIcons(){for(const n of [180,192,512])writeFileSync(new URL("../public/garage-icon-"+n+".png",import.meta.url),garageIcon(n));}
