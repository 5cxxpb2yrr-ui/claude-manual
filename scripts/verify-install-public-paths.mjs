// Read-only acceptance probe for an explicitly approved exact public install-asset exception.
// This script does not create or modify an Access app. Never send credentials.
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
export const DEDICATED="https://motornote-guided-preview-claude-manual.phillipstg.workers.dev";
export const PUBLIC_INSTALL_PATHS=Object.freeze(["/apple-touch-icon.png","/garage-icon-192.png","/garage-icon-512.png","/garage.webmanifest"]);
export const PRIVATE_PROBE_PATHS=Object.freeze(["/","/garage","/garage.html","/garage-icon-180.png","/apple-touch-icon.png/not-an-icon","/garage.webmanifest/private","/api/factory-corpus/build","/api/garage-backup/status","/api/garage-backup/sync/revisions","/m/scion-service-manual/2006%20Scion%20xB%20Standard/pages/3364.html"]);
export const exactOverrides=()=>PUBLIC_INSTALL_PATHS.map(path_pattern=>({behavior:"public",path_pattern}));
export async function verifyInstallPublicPaths(fetcher=fetch,{base=DEDICATED,read=path=>readFileSync(new URL("../public"+path,import.meta.url))}={}){
 if(base!==DEDICATED)throw Error("Only reviewed dedicated preview is allowed");
 const opts={method:"GET",redirect:"manual",credentials:"omit",headers:{"Cache-Control":"no-cache","Accept":"*/*"}};
 for(const path of PRIVATE_PROBE_PATHS){const r=await fetcher(base+path,opts);if(![302,303,307,308,401,403].includes(r.status))throw Error("Protected path not denied: "+path);}
 for(const path of PUBLIC_INSTALL_PATHS){const r=await fetcher(base+path,opts);if(r.status!==200||r.redirected||r.headers.has("location"))throw Error("Public install asset unavailable: "+path);
 const type=r.headers.get("content-type")?.split(";")[0].trim().toLowerCase();if(type!==(path.endsWith(".png")?"image/png":"application/manifest+json"))throw Error("Unexpected install asset MIME: "+path);
 const bytes=Buffer.from(await r.arrayBuffer()),expected=Buffer.from(read(path));if(!bytes.equals(expected))throw Error("Install asset bytes do not match approved release: "+path);}
 return {publicAssets:PUBLIC_INSTALL_PATHS.length,protectedPaths:PRIVATE_PROBE_PATHS.length};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)console.log(await verifyInstallPublicPaths());
